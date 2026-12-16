import { Column, Entity, PrimaryColumn } from "typeorm";

// One row per allotment date a reservation holds capacity on.
@Entity({ name: "reservation_dates" })
export class ReservationDate {
  @PrimaryColumn({ name: "reservation_id", type: "uuid" })
  reservationId!: string;

  @PrimaryColumn({ name: "allotment_id", type: "uuid" })
  allotmentId!: string;

  @Column({ type: "integer" })
  quantity!: number;
}
