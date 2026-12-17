import { Module } from "@nestjs/common";
import { HoldsModule } from "../holds/holds.module";
import { IdempotencyModule } from "../idempotency/idempotency.module";
import { ExpiryService } from "./expiry.service";

@Module({
  imports: [HoldsModule, IdempotencyModule],
  providers: [ExpiryService],
  exports: [ExpiryService],
})
export class ExpiryModule {}
