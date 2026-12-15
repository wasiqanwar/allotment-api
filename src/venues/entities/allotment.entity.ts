import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { Unit } from "./unit.entity";

// One row per unit per date. `date` is a plain "YYYY-MM-DD" string.
@Entity({ name: "allotments" })
export class Allotment {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "unit_id", type: "uuid" })
  unitId!: string;

  @Column({ type: "date" })
  date!: string;

  @Column({ type: "integer" })
  capacity!: number;

  @Column({ type: "integer", default: 0 })
  held!: number;

  @Column({ type: "integer", default: 0 })
  booked!: number;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;

  @ManyToOne(() => Unit, { onDelete: "CASCADE" })
  @JoinColumn({ name: "unit_id" })
  unit!: Unit;
}
