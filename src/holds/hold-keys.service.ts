import { Inject, Injectable, Logger } from "@nestjs/common";
import Redis from "ioredis";
import { REDIS_CLIENT } from "../common/redis/redis.constants";

// Redis holds a TTL key per live hold. It is a fast signal only: PostgreSQL
// `expires_at` is the source of truth, so every failure here is logged and ignored.
@Injectable()
export class HoldKeysService {
  private readonly logger = new Logger(HoldKeysService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  static keyFor(reservationId: string): string {
    return `hold:${reservationId}`;
  }

  async set(reservationId: string, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(HoldKeysService.keyFor(reservationId), "held", "EX", ttlSeconds);
    } catch (error) {
      this.logger.warn(`Could not set the Redis key for hold ${reservationId}: ${errorText(error)}`);
    }
  }

  async remove(reservationId: string): Promise<void> {
    try {
      await this.redis.del(HoldKeysService.keyFor(reservationId));
    } catch (error) {
      this.logger.warn(
        `Could not delete the Redis key for hold ${reservationId}: ${errorText(error)}`,
      );
    }
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
