import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { CreateHoldDto } from "./dto/create-hold.dto";
import { HoldsService } from "./holds.service";

@Controller()
export class HoldsController {
  constructor(private readonly holds: HoldsService) {}

  // Holds `quantity` of a unit on every date in [startDate, endDate), or on none of them.
  @Post("holds")
  createHold(@Body() dto: CreateHoldDto) {
    return this.holds.createHold(dto);
  }

  @Get("reservations/:id")
  getReservation(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.holds.getReservation(id);
  }
}
