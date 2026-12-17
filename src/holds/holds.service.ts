import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource, EntityManager, In } from "typeorm";
import { daysBetween, listDates, parseIsoDate } from "../common/dates";
import { Allotment } from "../venues/entities/allotment.entity";
import { Unit } from "../venues/entities/unit.entity";
import { ConfirmHoldDto } from "./dto/confirm-hold.dto";
import { CreateHoldDto } from "./dto/create-hold.dto";
import { HoldKeysService } from "./hold-keys.service";
import { ReservationDate } from "./entities/reservation-date.entity";
import { Reservation } from "./entities/reservation.entity";
import { moveHeldToBooked, returnBookedCapacity, returnHeldCapacity } from "./reservation-ledger";

export interface ReservationView {
  id: string;
  unitId: string;
  startDate: string;
  endDate: string;
  quantity: number;
  status: string;
  expiresAt: Date | null;
  customerRef: string | null;
  createdAt: Date;
  dates: { date: string; quantity: number }[];
}

@Injectable()
export class HoldsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly holdKeys: HoldKeysService,
  ) {}

  async createHold(dto: CreateHoldDto): Promise<ReservationView> {
    const dates = this.validateRange(dto);
    const maxQuantity = this.config.get<number>("MAX_HOLD_QUANTITY") ?? 10;
    if (dto.quantity > maxQuantity) {
      throw new BadRequestException(`quantity can be at most ${maxQuantity}`);
    }
    const ttlSeconds = this.config.get<number>("HOLD_TTL_SECONDS") ?? 900;

    const reservationId = await this.dataSource.transaction(async (manager) => {
      const unit = await manager.findOne(Unit, { where: { id: dto.unitId } });
      if (!unit) {
        throw new NotFoundException(`Unit ${dto.unitId} not found`);
      }

      // Lock every allotment row in the range, always in date order. Two holds
      // that overlap lock their shared dates in the same order, so they wait for
      // each other instead of deadlocking.
      const rows = await manager
        .createQueryBuilder(Allotment, "a")
        .setLock("pessimistic_write")
        .where("a.unit_id = :unitId", { unitId: dto.unitId })
        .andWhere("a.date >= :from AND a.date < :to", { from: dto.startDate, to: dto.endDate })
        .orderBy("a.date", "ASC")
        .getMany();

      const found = new Set(rows.map((row) => row.date));
      const missing = dates.filter((date) => !found.has(date));
      if (missing.length > 0) {
        throw new ConflictException(`No allotment exists on ${missing.join(", ")}`);
      }
      const short = rows.filter((row) => row.capacity - row.held - row.booked < dto.quantity);
      if (short.length > 0) {
        const failing = short.map((row) => row.date).join(", ");
        throw new ConflictException(
          `Not enough capacity for ${dto.quantity} on ${failing}. Nothing was held.`,
        );
      }

      await manager
        .createQueryBuilder()
        .update(Allotment)
        .set({ held: () => "held + :quantity", updatedAt: () => "now()" })
        .where({ id: In(rows.map((row) => row.id)) })
        .setParameter("quantity", dto.quantity)
        .execute();

      // The expiry time comes from the database clock, the same one the sweeper uses.
      const [created] = await manager.query<{ id: string }[]>(
        `INSERT INTO reservations
           (unit_id, start_date, end_date, quantity, status, expires_at, customer_ref)
         VALUES ($1, $2, $3, $4, 'held', now() + make_interval(secs => $5), $6)
         RETURNING id`,
        [dto.unitId, dto.startDate, dto.endDate, dto.quantity, ttlSeconds, dto.customerRef ?? null],
      );
      await manager.insert(
        ReservationDate,
        rows.map((row) => ({
          reservationId: created.id,
          allotmentId: row.id,
          quantity: dto.quantity,
        })),
      );
      return created.id;
    });

    // After the commit, so a hold that rolled back never gets a key.
    await this.holdKeys.set(reservationId, ttlSeconds);
    return this.getReservation(reservationId);
  }

  // Turns a live hold into a confirmed reservation. A hold that is already past
  // expires_at is expired on the spot, so capacity is not stuck until the next sweep.
  async confirmHold(id: string, dto: ConfirmHoldDto): Promise<ReservationView> {
    const outcome = await this.dataSource.transaction(async (manager) => {
      const reservation = await this.lockReservation(manager, id);
      if (reservation.status !== "held") {
        return { kind: "not-held" as const, status: reservation.status };
      }
      if (reservation.pastDue) {
        await returnHeldCapacity(manager, id);
        await this.closeReservation(manager, id, "expired");
        return { kind: "expired" as const, status: "expired" };
      }
      await moveHeldToBooked(manager, id);
      await manager.query(
        `UPDATE reservations
            SET status = 'confirmed', expires_at = NULL,
                customer_ref = COALESCE($2, customer_ref), updated_at = now()
          WHERE id = $1`,
        [id, dto.customerRef ?? null],
      );
      return { kind: "confirmed" as const, status: "confirmed" };
    });

    if (outcome.kind !== "not-held") {
      await this.holdKeys.remove(id);
    }
    if (outcome.kind === "expired") {
      throw new ConflictException("The hold expired before it was confirmed. Its capacity was returned.");
    }
    if (outcome.kind === "not-held") {
      throw new ConflictException(
        `Reservation is ${outcome.status}, only a held reservation can be confirmed`,
      );
    }
    return this.getReservation(id);
  }

  // Gives a hold's capacity back. Releasing a hold that is already released is
  // harmless and returns the current state. Confirmed and expired holds cannot be released.
  async releaseHold(id: string): Promise<ReservationView> {
    const status = await this.dataSource.transaction(async (manager) => {
      const reservation = await this.lockReservation(manager, id);
      if (reservation.status === "held") {
        await returnHeldCapacity(manager, id);
        await this.closeReservation(manager, id, "released");
        return "released";
      }
      return reservation.status;
    });

    if (status === "released") {
      await this.holdKeys.remove(id);
      return this.getReservation(id);
    }
    throw new ConflictException(`Reservation is ${status}, only a held reservation can be released`);
  }

  // Cancels a confirmed reservation and gives its booked capacity back. Cancelling a
  // reservation that is already cancelled is harmless and returns the current state,
  // like releasing a hold twice. Holds are not cancelled here; they use release.
  async cancelReservation(id: string): Promise<ReservationView> {
    const status = await this.dataSource.transaction(async (manager) => {
      const reservation = await this.lockReservation(manager, id);
      if (reservation.status === "confirmed") {
        await returnBookedCapacity(manager, id);
        await manager.query(
          "UPDATE reservations SET status = 'cancelled', expires_at = NULL, updated_at = now() WHERE id = $1",
          [id],
        );
        return "cancelled";
      }
      return reservation.status;
    });

    if (status === "cancelled") {
      return this.getReservation(id);
    }
    throw new ConflictException(
      `Reservation is ${status}, only a confirmed reservation can be cancelled`,
    );
  }

  // Locks the reservation row, or throws 404. `pastDue` uses the database clock.
  private async lockReservation(
    manager: EntityManager,
    id: string,
  ): Promise<{ status: string; pastDue: boolean }> {
    const [row] = await manager.query<{ status: string; past_due: boolean | null }[]>(
      `SELECT status, expires_at <= now() AS past_due
         FROM reservations
        WHERE id = $1
          FOR UPDATE`,
      [id],
    );
    if (!row) {
      throw new NotFoundException(`Reservation ${id} not found`);
    }
    return { status: row.status, pastDue: row.past_due === true };
  }

  private async closeReservation(
    manager: EntityManager,
    id: string,
    status: "released" | "expired",
  ): Promise<void> {
    await manager.query(
      "UPDATE reservations SET status = $2, expires_at = NULL, updated_at = now() WHERE id = $1",
      [id, status],
    );
  }

  async getReservation(id: string, manager: EntityManager = this.dataSource.manager): Promise<ReservationView> {
    const reservation = await manager.findOne(Reservation, { where: { id } });
    if (!reservation) {
      throw new NotFoundException(`Reservation ${id} not found`);
    }
    const days: { date: string; quantity: number }[] = await manager
      .createQueryBuilder(ReservationDate, "rd")
      .innerJoin(Allotment, "a", "a.id = rd.allotment_id")
      .select("a.date::text", "date")
      .addSelect("rd.quantity", "quantity")
      .where("rd.reservation_id = :id", { id })
      .orderBy("a.date", "ASC")
      .getRawMany();

    return {
      id: reservation.id,
      unitId: reservation.unitId,
      startDate: reservation.startDate,
      endDate: reservation.endDate,
      quantity: reservation.quantity,
      status: reservation.status,
      expiresAt: reservation.expiresAt,
      customerRef: reservation.customerRef,
      createdAt: reservation.createdAt,
      dates: days,
    };
  }

  // Returns every date in [startDate, endDate), or throws 400.
  private validateRange(dto: CreateHoldDto): string[] {
    const start = parseIsoDate(dto.startDate);
    const end = parseIsoDate(dto.endDate);
    if (start === null || end === null) {
      throw new BadRequestException(
        "startDate and endDate must be real calendar dates in YYYY-MM-DD format",
      );
    }
    const length = daysBetween(start, end);
    if (length < 1) {
      throw new BadRequestException("endDate must be after startDate");
    }
    const maxDays = this.config.get<number>("MAX_RANGE_DAYS") ?? 30;
    if (length > maxDays) {
      throw new BadRequestException(`The range can cover at most ${maxDays} dates`);
    }
    return listDates(start, end);
  }
}
