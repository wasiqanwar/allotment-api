import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import { AvailabilityQueryDto } from "./dto/availability-query.dto";
import { VenuesService } from "./venues.service";

@Controller()
export class VenuesController {
  constructor(private readonly venues: VenuesService) {}

  @Get("venues")
  listVenues() {
    return this.venues.listVenues();
  }

  @Get("venues/:venueId")
  getVenue(@Param("venueId", new ParseUUIDPipe()) venueId: string) {
    return this.venues.getVenue(venueId);
  }

  // Per-date capacity, held, booked, and available. `from` inclusive, `to` exclusive.
  @Get("units/:unitId/availability")
  getAvailability(
    @Param("unitId", new ParseUUIDPipe()) unitId: string,
    @Query() query: AvailabilityQueryDto,
  ) {
    return this.venues.getAvailability(unitId, query.from, query.to);
  }
}
