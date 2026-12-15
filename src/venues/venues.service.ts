import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import { daysBetween, parseIsoDate } from "../common/dates";
import { Allotment } from "./entities/allotment.entity";
import { Unit } from "./entities/unit.entity";
import { Venue } from "./entities/venue.entity";

export interface VenueView {
  id: string;
  name: string;
  city: string;
  units: { id: string; name: string }[];
}

export interface AvailabilityDay {
  date: string;
  capacity: number;
  held: number;
  booked: number;
  available: number;
}

export interface AvailabilityView {
  unitId: string;
  unitName: string;
  venueId: string;
  from: string;
  to: string;
  days: AvailabilityDay[];
}

@Injectable()
export class VenuesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  async listVenues(): Promise<VenueView[]> {
    const venues = await this.dataSource.getRepository(Venue).find({
      relations: { units: true },
      order: { name: "ASC", units: { name: "ASC" } },
    });
    return venues.map(toVenueView);
  }

  async getVenue(venueId: string): Promise<VenueView> {
    const venue = await this.dataSource.getRepository(Venue).findOne({
      where: { id: venueId },
      relations: { units: true },
      order: { units: { name: "ASC" } },
    });
    if (!venue) {
      throw new NotFoundException(`Venue ${venueId} not found`);
    }
    return toVenueView(venue);
  }

  async getAvailability(unitId: string, from: string, to: string): Promise<AvailabilityView> {
    const fromTime = parseIsoDate(from);
    const toTime = parseIsoDate(to);
    if (fromTime === null || toTime === null) {
      throw new BadRequestException("from and to must be real calendar dates in YYYY-MM-DD format");
    }
    const length = daysBetween(fromTime, toTime);
    if (length < 1) {
      throw new BadRequestException("to must be after from");
    }
    const maxDays = this.config.get<number>("MAX_RANGE_DAYS") ?? 30;
    if (length > maxDays) {
      throw new BadRequestException(`The range can cover at most ${maxDays} dates`);
    }

    const unit = await this.dataSource.getRepository(Unit).findOne({ where: { id: unitId } });
    if (!unit) {
      throw new NotFoundException(`Unit ${unitId} not found`);
    }

    // Cast the date to text so the driver does not convert it to a JS Date.
    const rows: { date: string; capacity: number; held: number; booked: number }[] =
      await this.dataSource
        .getRepository(Allotment)
        .createQueryBuilder("a")
        .select("a.date::text", "date")
        .addSelect("a.capacity", "capacity")
        .addSelect("a.held", "held")
        .addSelect("a.booked", "booked")
        .where("a.unit_id = :unitId", { unitId })
        .andWhere("a.date >= :from AND a.date < :to", { from, to })
        .orderBy("a.date", "ASC")
        .getRawMany();

    return {
      unitId: unit.id,
      unitName: unit.name,
      venueId: unit.venueId,
      from,
      to,
      days: rows.map((row) => ({
        date: row.date,
        capacity: row.capacity,
        held: row.held,
        booked: row.booked,
        available: row.capacity - row.held - row.booked,
      })),
    };
  }
}

function toVenueView(venue: Venue): VenueView {
  return {
    id: venue.id,
    name: venue.name,
    city: venue.city,
    units: venue.units.map((unit) => ({ id: unit.id, name: unit.name })),
  };
}
