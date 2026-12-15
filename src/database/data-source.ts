import "reflect-metadata";
import { join } from "path";
import { DataSource, DataSourceOptions } from "typeorm";

export const DEFAULT_DATABASE_URL =
  "postgres://allotment:allotment@localhost:5432/allotment";

// Shared by the Nest module and the TypeORM CLI so both read the same settings.
export function buildDataSourceOptions(url: string): DataSourceOptions {
  return {
    type: "postgres",
    url,
    entities: [join(__dirname, "..", "**", "*.entity.{ts,js}")],
    migrations: [join(__dirname, "migrations", "*.{ts,js}")],
    // The schema only changes through migrations.
    synchronize: false,
    migrationsRun: false,
  };
}

export default new DataSource(
  buildDataSourceOptions(process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL),
);
