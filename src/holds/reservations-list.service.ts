import { Injectable, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { Venue } from "../venues/entities/venue.entity";
import { ReservationStatus } from "./entities/reservation.entity";
import { ReservationView } from "./holds.service";

export interface ReservationListItem extends Omit<ReservationView, "dates"> {
  unitName: string;
}

// Newest first. The list is meant for a small demo or admin view, so it is capped.
const LIST_LIMIT = 200;

@Injectable()
export class ReservationsListService {
  constructor(private readonly dataSource: DataSource) {}

  async listForVenue(
    venueId: string,
    status?: ReservationStatus,
  ): Promise<ReservationListItem[]> {
    const venue = await this.dataSource.getRepository(Venue).findOne({ where: { id: venueId } });
    if (!venue) {
      throw new NotFoundException(`Venue ${venueId} not found`);
    }

    const rows: {
      id: string;
      unit_id: string;
      unit_name: string;
      start_date: string;
      end_date: string;
      quantity: number;
      status: string;
      expires_at: Date | null;
      customer_ref: string | null;
      created_at: Date;
    }[] = await this.dataSource.query(
      `SELECT r.id, r.unit_id, u.name AS unit_name,
              r.start_date::text AS start_date, r.end_date::text AS end_date,
              r.quantity, r.status, r.expires_at, r.customer_ref, r.created_at
         FROM reservations r
         JOIN units u ON u.id = r.unit_id
        WHERE u.venue_id = $1
          AND ($2::text IS NULL OR r.status = $2)
        ORDER BY r.created_at DESC, r.id
        LIMIT $3`,
      [venueId, status ?? null, LIST_LIMIT],
    );

    return rows.map((row) => ({
      id: row.id,
      unitId: row.unit_id,
      unitName: row.unit_name,
      startDate: row.start_date,
      endDate: row.end_date,
      quantity: row.quantity,
      status: row.status,
      expiresAt: row.expires_at,
      customerRef: row.customer_ref,
      createdAt: row.created_at,
    }));
  }
}
