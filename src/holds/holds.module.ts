import { Module } from "@nestjs/common";
import { HoldsController } from "./holds.controller";
import { HoldKeysService } from "./hold-keys.service";
import { HoldsService } from "./holds.service";

@Module({
  controllers: [HoldsController],
  providers: [HoldsService, HoldKeysService],
  exports: [HoldsService, HoldKeysService],
})
export class HoldsModule {}
