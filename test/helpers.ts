import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { setupApp } from "../src/setup-app";

export interface TestContext {
  app: INestApplication;
  dataSource: DataSource;
}

// Boots the app against the test database and applies all migrations.
// Tests truncate tables, so TEST_DATABASE_URL should point at a throwaway database.
export async function createTestContext(): Promise<TestContext> {
  process.env.NODE_ENV = "test";
  // Tests call the sweeper directly so a background sweep never changes a result.
  process.env.SWEEPER_INTERVAL_SECONDS = "0";
  // Tests call the Redis expiry listener handler directly, so no subscription runs.
  process.env.REDIS_EXPIRY_LISTENER_ENABLED = "false";
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  setupApp(app);
  await app.init();
  const dataSource = app.get(DataSource);
  await dataSource.runMigrations();
  return { app, dataSource };
}

// Empties every table so each test starts from a known state.
export async function truncateAll(dataSource: DataSource): Promise<void> {
  await dataSource.query("TRUNCATE TABLE idempotency_keys, reservation_dates, reservations, allotments, units, venues RESTART IDENTITY CASCADE");
}

export interface Fixture {
  venueId: string;
  unitId: string;
}

// Inserts one venue and one unit and returns their ids.
export async function insertUnit(
  dataSource: DataSource,
  names: { venue?: string; city?: string; unit?: string } = {},
): Promise<Fixture> {
  const [venue] = await dataSource.query(
    "INSERT INTO venues (name, city) VALUES ($1, $2) RETURNING id",
    [names.venue ?? "Test Venue", names.city ?? "Test City"],
  );
  const [unit] = await dataSource.query(
    "INSERT INTO units (venue_id, name) VALUES ($1, $2) RETURNING id",
    [venue.id, names.unit ?? "Test Unit"],
  );
  return { venueId: venue.id, unitId: unit.id };
}

export async function insertAllotment(
  dataSource: DataSource,
  unitId: string,
  date: string,
  capacity: number,
  held = 0,
  booked = 0,
): Promise<void> {
  await dataSource.query(
    "INSERT INTO allotments (unit_id, date, capacity, held, booked) VALUES ($1, $2, $3, $4, $5)",
    [unitId, date, capacity, held, booked],
  );
}
