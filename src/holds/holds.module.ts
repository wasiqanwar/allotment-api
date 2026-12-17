import { Module } from "@nestjs/common";
import { HoldsController } from "./holds.controller";
import { IdempotencyModule } from "../idempotency/idempotency.module";
import { HoldKeysService } from "./hold-keys.service";
import { HoldsService } from "./holds.service";

@Module({
  imports: [IdempotencyModule],
  controllers: [HoldsController],
  providers: [HoldsService, HoldKeysService],
  exports: [HoldsService, HoldKeysService],
})
export class HoldsModule {}
