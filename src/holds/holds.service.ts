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
import { CreateHoldDto } from "./dto/create-hold.dto";
import { HoldKeysService } from "./hold-keys.service";
import { ReservationDate } from "./entities/reservation-date.entity";
import { Reservation } from "./entities/reservation.entity";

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
