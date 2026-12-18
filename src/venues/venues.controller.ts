import { Controller, Get, Param, Query } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger";
import { ApiErrorResponse } from "../common/docs/api-responses";
import { uuidParamPipe } from "../common/uuid-param.pipe";
import { AvailabilityQueryDto } from "./dto/availability-query.dto";
import { AvailabilityResponseDto, VenueResponseDto } from "./dto/venue-response.dto";
import { VenuesService } from "./venues.service";

@ApiTags("venues")
@Controller()
export class VenuesController {
  constructor(private readonly venues: VenuesService) {}

  @Get("venues")
  @ApiOperation({ summary: "List venues", description: "Lists venues with their units, by name." })
  @ApiOkResponse({ description: "All venues", type: [VenueResponseDto] })
  listVenues() {
    return this.venues.listVenues();
  }

  @Get("venues/:venueId")
  @ApiOperation({ summary: "Get a venue", description: "Returns one venue with its units." })
  @ApiParam({ name: "venueId", format: "uuid", description: "Venue id" })
  @ApiOkResponse({ description: "The venue", type: VenueResponseDto })
  @ApiErrorResponse(400, "The venue id is not a UUID", "venueId must be a UUID")
  @ApiErrorResponse(404, "Unknown venue", "Venue 5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f not found")
  getVenue(@Param("venueId", uuidParamPipe("venueId")) venueId: string) {
    return this.venues.getVenue(venueId);
  }

  // Per-date capacity, held, booked, and available. `from` inclusive, `to` exclusive.
  @Get("units/:unitId/availability")
  @ApiOperation({
    summary: "Get availability of a unit",
    description:
      "Returns per-date capacity, held, booked, and available for dates in [from, to). Only dates that have an allotment are returned.",
  })
  @ApiParam({ name: "unitId", format: "uuid", description: "Unit id" })
  @ApiOkResponse({ description: "Availability per date", type: AvailabilityResponseDto })
  @ApiErrorResponse(400, "The unit id is not a UUID, or from and to are invalid", "unitId must be a UUID")
  @ApiErrorResponse(404, "Unknown unit", "Unit 2b7d9f10-3c4e-4a5b-8d6e-7f8a9b0c1d2e not found")
  getAvailability(
    @Param("unitId", uuidParamPipe("unitId")) unitId: string,
    @Query() query: AvailabilityQueryDto,
  ) {
    return this.venues.getAvailability(unitId, query.from, query.to);
  }
}
