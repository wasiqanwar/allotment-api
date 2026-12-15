import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { Venue } from "./venue.entity";

@Entity({ name: "units" })
export class Unit {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "venue_id", type: "uuid" })
  venueId!: string;

  @Column({ type: "text" })
  name!: string;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @ManyToOne(() => Venue, (venue) => venue.units, { onDelete: "CASCADE" })
  @JoinColumn({ name: "venue_id" })
  venue!: Venue;
}
