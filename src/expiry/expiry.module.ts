import { Module } from "@nestjs/common";
import { HoldsModule } from "../holds/holds.module";
import { ExpiryService } from "./expiry.service";

@Module({
  imports: [HoldsModule],
  providers: [ExpiryService],
  exports: [ExpiryService],
})
export class ExpiryModule {}
