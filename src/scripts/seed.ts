import "reflect-metadata";
import { existsSync } from "fs";
import { DataSource } from "typeorm";
import { parseIsoDate } from "../common/dates";
import { buildDataSourceOptions, DEFAULT_DATABASE_URL } from "../database/data-source";

// All venue, unit, and city names below are invented for this demo.
const SEED_VENUES = [
  {
    name: "Harborview Pavilion",
    city: "Marlowe Bay",
    units: [
      { name: "Garden Room", capacity: 8 },
      { name: "Harbor Suite", capacity: 4 },
    ],
  },
  {
    name: "Cedar Ridge Lodge",
    city: "Fernhollow",
    units: [
      { name: "Pine Cabin", capacity: 6 },
      { name: "Lakeview Room", capacity: 10 },
      { name: "Family Loft", capacity: 3 },
    ],
  },
  {
    name: "Northgate Arena",
    city: "Stonebridge",
    units: [
      { name: "Lower Tier Seat", capacity: 50 },
      { name: "Upper Tier Seat", capacity: 120 },
      { name: "Studio A", capacity: 5 },
    ],
  },
];

export const DEFAULT_SEED_DAYS = 60;

export interface SeedOptions {
  // First date to create allotments for, as YYYY-MM-DD. Defaults to today (UTC).
  startDate?: string;
  // Number of consecutive dates per unit. Defaults to 60.
  days?: number;
}

export interface SeedResult {
  venues: number;
  units: number;
  allotments: number;
}

// Safe to run any number of times: existing rows are kept as they are, so
// held and booked counts on existing dates are never reset.
export async function seed(dataSource: DataSource, options: SeedOptions = {}): Promise<SeedResult> {
  const days = options.days ?? DEFAULT_SEED_DAYS;
  const startDate = options.startDate ?? new Date().toISOString().slice(0, 10);
  if (!Number.isInteger(days) || days < 1 || days > 366) {
    throw new Error("Seed days must be a whole number from 1 to 366");
  }
  if (parseIsoDate(startDate) === null) {
    throw new Error("Seed start date must be a real date in YYYY-MM-DD format");
  }

  await dataSource.transaction(async (manager) => {
    // One seeder at a time, so two parallel runs cannot create duplicate venues.
    await manager.query("SELECT pg_advisory_xact_lock(hashtext('allotment-api-seed'))");

    for (const venue of SEED_VENUES) {
      let venueId: string;
      const existing = await manager.query(
        "SELECT id FROM venues WHERE name = $1 AND city = $2 ORDER BY created_at LIMIT 1",
        [venue.name, venue.city],
      );
      if (existing.length > 0) {
        venueId = existing[0].id;
      } else {
        const [created] = await manager.query(
          "INSERT INTO venues (name, city) VALUES ($1, $2) RETURNING id",
          [venue.name, venue.city],
        );
        venueId = created.id;
      }

      for (const unit of venue.units) {
        const [row] = await manager.query(
          `INSERT INTO units (venue_id, name) VALUES ($1, $2)
           ON CONFLICT (venue_id, name) DO UPDATE SET name = EXCLUDED.name
           RETURNING id`,
          [venueId, unit.name],
        );
        await manager.query(
          `INSERT INTO allotments (unit_id, date, capacity)
           SELECT $1, ($2::date + d), $3 FROM generate_series(0, $4::int - 1) AS d
           ON CONFLICT (unit_id, date) DO NOTHING`,
          [row.id, startDate, unit.capacity, days],
        );
      }
    }
  });

  const [counts] = await dataSource.query(`
    SELECT
      (SELECT count(*)::int FROM venues) AS venues,
      (SELECT count(*)::int FROM units) AS units,
      (SELECT count(*)::int FROM allotments) AS allotments
  `);
  return counts as SeedResult;
}

export function expectedSeedCounts(days: number = DEFAULT_SEED_DAYS): SeedResult {
  const units = SEED_VENUES.reduce((total, venue) => total + venue.units.length, 0);
  return { venues: SEED_VENUES.length, units, allotments: units * days };
}

async function main(): Promise<void> {
  if (existsSync(".env")) {
    process.loadEnvFile(".env");
  }
  const days = process.env.SEED_DAYS ? Number(process.env.SEED_DAYS) : undefined;
  const startDate = process.env.SEED_START_DATE || undefined;
  if (startDate !== undefined && parseIsoDate(startDate) === null) {
    throw new Error("SEED_START_DATE must be a real date in YYYY-MM-DD format");
  }

  const dataSource = new DataSource(
    buildDataSourceOptions(process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL),
  );
  await dataSource.initialize();
  try {
    await dataSource.runMigrations();
    const result = await seed(dataSource, { days, startDate });
    console.log(
      `Seed complete: ${result.venues} venues, ${result.units} units, ${result.allotments} allotments`,
    );
  } finally {
    await dataSource.destroy();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
