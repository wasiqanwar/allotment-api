import { Module } from "@nestjs/common";
import { HoldsModule } from "../holds/holds.module";
import { IdempotencyModule } from "../idempotency/idempotency.module";
import { ExpiryService } from "./expiry.service";
import { RedisExpiryListener } from "./redis-expiry.listener";

@Module({
  imports: [HoldsModule, IdempotencyModule],
  providers: [ExpiryService, RedisExpiryListener],
  exports: [ExpiryService, RedisExpiryListener],
})
export class ExpiryModule {}
