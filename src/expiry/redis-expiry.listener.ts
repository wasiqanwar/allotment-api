import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import { REDIS_CLIENT } from "../common/redis/redis.constants";
import { ExpiryService } from "./expiry.service";

const HOLD_KEY_PATTERN = /^hold:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

// Listens for Redis key expiry events on hold:* keys and expires the matching hold
// in PostgreSQL right away, instead of waiting for the next sweeper run.
//
// This is only a faster signal. Redis does not guarantee that every expiry event
// is delivered (events are fire and forget, and none are sent while the app is
// disconnected), and Redis may expire its key slightly before or after the
// PostgreSQL expires_at. The handler runs the same expireHold as the sweeper,
// which re-checks status and expires_at in PostgreSQL, and the sweeper still
// catches anything the listener misses.
@Injectable()
export class RedisExpiryListener
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RedisExpiryListener.name);
  private subscriber?: Redis;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: ConfigService,
    private readonly expiry: ExpiryService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get<string>("REDIS_EXPIRY_LISTENER_ENABLED") === "false") {
      this.logger.log("Redis expiry listener is disabled (REDIS_EXPIRY_LISTENER_ENABLED=false)");
      return;
    }
    if (typeof this.redis.duplicate !== "function") {
      this.logger.warn("Redis client cannot open a subscriber connection, the sweeper still expires holds");
      return;
    }
    // A subscribed connection cannot run normal commands, so use a separate one.
    let subscriber: Redis;
    try {
      subscriber = this.redis.duplicate({ enableOfflineQueue: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        "Could not open the Redis expiry listener connection, the sweeper still expires holds: " + message,
      );
      return;
    }
    subscriber.on("error", (error) =>
      this.logger.warn("Redis expiry listener connection error: " + error.message),
    );
    subscriber.on("message", (_channel: string, key: string) => {
      this.handleExpiredKey(key).catch((error: Error) =>
        this.logger.error("Handling Redis expiry of " + key + " failed: " + error.message),
      );
    });
    this.subscriber = subscriber;

    const channel = "__keyevent@" + (this.redis.options.db ?? 0) + "__:expired";
    try {
      await subscriber.subscribe(channel);
      await this.warnIfNotificationsOff();
      this.logger.log("Listening for Redis key expiry events on " + channel);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        "Could not subscribe to Redis expiry events, the sweeper still expires holds: " + message,
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.subscriber) {
      this.subscriber.disconnect();
      this.subscriber = undefined;
    }
  }

  // Handles one expired key. Returns true if this call expired the hold.
  async handleExpiredKey(key: string): Promise<boolean> {
    const match = HOLD_KEY_PATTERN.exec(key);
    if (!match) {
      return false;
    }
    return this.expiry.expireHold(match[1]);
  }

  private async warnIfNotificationsOff(): Promise<void> {
    try {
      const [, flags] = (await this.redis.config("GET", "notify-keyspace-events")) as string[];
      const value = flags ?? "";
      if (!value.includes("E") || !value.toLowerCase().includes("x")) {
        this.logger.warn(
          "Redis notify-keyspace-events is '" + value + "', expiry events need 'E' and 'x'. " +
            "The listener will get no events; the sweeper still expires holds.",
        );
      }
    } catch {
      // CONFIG GET may be disabled on managed Redis. Not knowing is harmless.
    }
  }
}
