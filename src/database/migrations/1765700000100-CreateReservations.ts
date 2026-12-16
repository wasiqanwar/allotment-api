import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateReservations1765700000100 implements MigrationInterface {
  name = "CreateReservations1765700000100";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE reservations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        unit_id uuid NOT NULL REFERENCES units (id) ON DELETE CASCADE,
        start_date date NOT NULL,
        end_date date NOT NULL,
        quantity integer NOT NULL,
        status text NOT NULL,
        expires_at timestamptz,
        customer_ref text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT reservations_quantity_positive CHECK (quantity >= 1),
        CONSTRAINT reservations_dates_ordered CHECK (end_date > start_date),
        CONSTRAINT reservations_status_known CHECK (
          status IN ('held', 'confirmed', 'released', 'expired', 'cancelled')
        )
      )
    `);
    // Used by the expiry sweeper to find holds that are past due.
    await queryRunner.query(
      "CREATE INDEX reservations_status_expires_at_idx ON reservations (status, expires_at)",
    );
    // Records exactly which allotment rows a reservation touched, so confirm,
    // release, and expiry change the right counters.
    await queryRunner.query(`
      CREATE TABLE reservation_dates (
        reservation_id uuid NOT NULL REFERENCES reservations (id) ON DELETE CASCADE,
        allotment_id uuid NOT NULL REFERENCES allotments (id) ON DELETE CASCADE,
        quantity integer NOT NULL,
        PRIMARY KEY (reservation_id, allotment_id)
      )
    `);
    await queryRunner.query(
      "CREATE INDEX reservation_dates_allotment_id_idx ON reservation_dates (allotment_id)",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE reservation_dates");
    await queryRunner.query("DROP TABLE reservations");
  }
}
