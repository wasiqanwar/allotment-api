import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";

export type ReservationStatus = "held" | "confirmed" | "released" | "expired" | "cancelled";

// `startDate` is inclusive and `endDate` is exclusive, like a check-out date.
@Entity({ name: "reservations" })
export class Reservation {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "unit_id", type: "uuid" })
  unitId!: string;

  @Column({ name: "start_date", type: "date" })
  startDate!: string;

  @Column({ name: "end_date", type: "date" })
  endDate!: string;

  @Column({ type: "integer" })
  quantity!: number;

  @Column({ type: "text" })
  status!: ReservationStatus;

  // Set while the reservation is held, null once it is confirmed or closed.
  @Column({ name: "expires_at", type: "timestamptz", nullable: true })
  expiresAt!: Date | null;

  @Column({ name: "customer_ref", type: "text", nullable: true })
  customerRef!: string | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
