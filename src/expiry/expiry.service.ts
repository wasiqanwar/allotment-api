import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import { HoldKeysService } from "../holds/hold-keys.service";
import { returnHeldCapacity } from "../holds/reservation-ledger";
import { IdempotencyService } from "../idempotency/idempotency.service";

const BATCH_SIZE = 100;

// Expires holds whose `expires_at` has passed and returns their capacity.
// PostgreSQL decides what is expired. Redis keys are only a faster signal.
@Injectable()
export class ExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ExpiryService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly holdKeys: HoldKeysService,
    private readonly idempotency: IdempotencyService,
  ) {}

  onModuleInit(): void {
    const seconds = this.config.get<number>("SWEEPER_INTERVAL_SECONDS") ?? 5;
    if (seconds <= 0) {
      this.logger.log("Expiry sweeper is disabled (SWEEPER_INTERVAL_SECONDS=0)");
      return;
    }
    this.timer = setInterval(() => {
      this.sweepOnce().catch((error: Error) =>
        this.logger.error(`Expiry sweep failed: ${error.message}`),
      );
    }, seconds * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  // Expires every hold that is past due and returns how many were expired.
  // Safe to run twice, and safe to run in several instances at once.
  async sweepOnce(): Promise<number> {
    if (this.running) {
      return 0;
    }
    this.running = true;
    try {
      await this.deleteExpiredIdempotencyKeys();
      let total = 0;
      for (;;) {
        const due = await this.findDue();
        let expired = 0;
        for (const id of due) {
          if (await this.expireOne(id)) {
            expired += 1;
            await this.holdKeys.remove(id);
          }
        }
        total += expired;
        if (due.length < BATCH_SIZE || expired === 0) {
          return total;
        }
      }
    } finally {
      this.running = false;
    }
  }

  // Removes stored Idempotency-Key responses that are past their expiry. Until now
  // they were only removed when the same key was used again.
  private async deleteExpiredIdempotencyKeys(): Promise<void> {
    const deleted = await this.idempotency.deleteExpired();
    if (deleted > 0) {
      this.logger.debug(`Deleted ${deleted} expired idempotency keys`);
    }
  }

  private async findDue(): Promise<string[]> {
    const rows = await this.dataSource.query<{ id: string }[]>(
      `SELECT id
         FROM reservations
        WHERE status = 'held' AND expires_at <= now()
        ORDER BY expires_at
        LIMIT $1`,
      [BATCH_SIZE],
    );
    return rows.map((row) => row.id);
  }

  // One transaction per hold, so a failure on one hold never blocks the others and
  // a transaction never holds locks on many unrelated dates. SKIP LOCKED means a
  // hold that a confirm, a release, or another sweeper is working on is left alone.
  private async expireOne(reservationId: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const rows = await manager.query<{ id: string }[]>(
        `SELECT id
           FROM reservations
          WHERE id = $1 AND status = 'held' AND expires_at <= now()
            FOR UPDATE SKIP LOCKED`,
        [reservationId],
      );
      if (rows.length === 0) {
        return false;
      }
      await returnHeldCapacity(manager, reservationId);
      await manager.query(
        `UPDATE reservations
            SET status = 'expired', expires_at = NULL, updated_at = now()
          WHERE id = $1`,
        [reservationId],
      );
      return true;
    });
  }
}
