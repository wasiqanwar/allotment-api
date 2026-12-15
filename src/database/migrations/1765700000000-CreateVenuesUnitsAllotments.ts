import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateVenuesUnitsAllotments1765700000000 implements MigrationInterface {
  name = "CreateVenuesUnitsAllotments1765700000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE venues (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL,
        city text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE units (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        venue_id uuid NOT NULL REFERENCES venues (id) ON DELETE CASCADE,
        name text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT units_venue_id_name_key UNIQUE (venue_id, name)
      )
    `);
    // One row per unit per date. The two CHECK constraints are the safety net:
    // even a bug in the application code cannot oversell a date.
    await queryRunner.query(`
      CREATE TABLE allotments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        unit_id uuid NOT NULL REFERENCES units (id) ON DELETE CASCADE,
        date date NOT NULL,
        capacity integer NOT NULL,
        held integer NOT NULL DEFAULT 0,
        booked integer NOT NULL DEFAULT 0,
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT allotments_unit_id_date_key UNIQUE (unit_id, date),
        CONSTRAINT allotments_counts_not_negative CHECK (held >= 0 AND booked >= 0),
        CONSTRAINT allotments_within_capacity CHECK (held + booked <= capacity)
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE allotments");
    await queryRunner.query("DROP TABLE units");
    await queryRunner.query("DROP TABLE venues");
  }
}
