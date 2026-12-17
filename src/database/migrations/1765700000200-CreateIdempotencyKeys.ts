import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateIdempotencyKeys1765700000200 implements MigrationInterface {
  name = "CreateIdempotencyKeys1765700000200";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // One row per (operation, Idempotency-Key). The unique constraint is what makes
    // two concurrent requests with the same key race safely: only one insert wins.
    await queryRunner.query(`
      CREATE TABLE idempotency_keys (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        scope text NOT NULL,
        key text NOT NULL,
        request_hash text NOT NULL,
        status text NOT NULL,
        response_status integer,
        response_body jsonb,
        reservation_id uuid REFERENCES reservations (id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        CONSTRAINT idempotency_keys_scope_key_key UNIQUE (scope, key),
        CONSTRAINT idempotency_keys_status_known CHECK (status IN ('in_progress', 'completed'))
      )
    `);
    await queryRunner.query(
      "CREATE INDEX idempotency_keys_expires_at_idx ON idempotency_keys (expires_at)",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE idempotency_keys");
  }
}
