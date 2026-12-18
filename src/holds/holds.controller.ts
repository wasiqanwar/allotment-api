import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import { Request, Response } from "express";
import {
  ApiErrorResponse,
  ApiIdempotencyErrors,
  ApiIdempotencyKeyHeader,
  replayHeader,
} from "../common/docs/api-responses";
import { uuidParamPipe } from "../common/uuid-param.pipe";
import {
  IDEMPOTENCY_HEADER,
  IdempotencyService,
  REPLAY_HEADER,
} from "../idempotency/idempotency.service";
import { ConfirmHoldDto } from "./dto/confirm-hold.dto";
import { CreateHoldDto } from "./dto/create-hold.dto";
import { ListReservationsQueryDto } from "./dto/list-reservations-query.dto";
import { ReservationListItemDto, ReservationResponseDto } from "./dto/reservation-response.dto";
import { HoldsService, ReservationView } from "./holds.service";
import { ReservationsListService } from "./reservations-list.service";

const ID_PARAM = { name: "id", format: "uuid", description: "Reservation id" };

@ApiTags("holds")
@Controller()
export class HoldsController {
  constructor(
    private readonly holds: HoldsService,
    private readonly idempotency: IdempotencyService,
    private readonly reservationsList: ReservationsListService,
  ) {}

  // Holds `quantity` of a unit on every date in [startDate, endDate), or on none of them.
  // The Idempotency-Key is optional here. When it is sent, a retry returns the same
  // hold instead of holding the capacity again.
  @Post("holds")
  @ApiOperation({
    summary: "Create a hold",
    description:
      "Holds quantity of a unit on every date in [startDate, endDate), or on none of them. The hold expires after HOLD_TTL_SECONDS unless it is confirmed or released. The Idempotency-Key header is optional; when it is sent, a retry returns the same hold.",
  })
  @ApiIdempotencyKeyHeader(false)
  @ApiCreatedResponse({
    description: "The hold was created, or replayed for a repeated Idempotency-Key",
    type: ReservationResponseDto,
    headers: replayHeader(),
  })
  @ApiIdempotencyErrors(false)
  @ApiErrorResponse(404, "Unknown unit", "Unit 2b7d9f10-3c4e-4a5b-8d6e-7f8a9b0c1d2e not found")
  @ApiErrorResponse(
    409,
    "Not enough capacity on at least one date, or no allotment exists on a date (the response lists the dates and nothing is held), or a request with the same Idempotency-Key is still in progress",
    "Not enough capacity for 2 on 2027-03-02. Nothing was held.",
  )
  async createHold(
    @Body() dto: CreateHoldDto,
    @Headers(IDEMPOTENCY_HEADER) key: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (key === undefined) {
      return this.holds.createHold(dto);
    }
    return this.runIdempotent("holds.create", key, req, dto, res, 201, () =>
      this.holds.createHold(dto),
    );
  }

  @Get("reservations/:id")
  @ApiOperation({
    summary: "Get a reservation",
    description: "Returns the status, dates, quantity, and expiresAt of a reservation.",
  })
  @ApiParam(ID_PARAM)
  @ApiOkResponse({ description: "The reservation", type: ReservationResponseDto })
  @ApiErrorResponse(400, "The id is not a UUID", "id must be a UUID")
  @ApiErrorResponse(404, "Unknown reservation", "Reservation 8a4b2c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d not found")
  getReservation(@Param("id", uuidParamPipe("id")) id: string) {
    return this.holds.getReservation(id);
  }

  @Get("venues/:venueId/reservations")
  @ApiOperation({
    summary: "List reservations of a venue",
    description:
      "Lists reservations for the units of a venue, newest first, at most 200. Optionally filtered by status.",
  })
  @ApiParam({ name: "venueId", format: "uuid", description: "Venue id" })
  @ApiOkResponse({ description: "Reservations of the venue", type: [ReservationListItemDto] })
  @ApiErrorResponse(400, "The venue id is not a UUID, or status is not a known status", "venueId must be a UUID")
  @ApiErrorResponse(404, "Unknown venue", "Venue 5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f not found")
  listVenueReservations(
    @Param("venueId", uuidParamPipe("venueId")) venueId: string,
    @Query() query: ListReservationsQueryDto,
  ) {
    return this.reservationsList.listForVenue(venueId, query.status);
  }

  @Post("holds/:id/confirm")
  @HttpCode(200)
  @ApiOperation({
    summary: "Confirm a hold",
    description:
      "Turns a live hold into a confirmed reservation, moving its quantity from held to booked on every date. If the hold is already past expiresAt, it is expired instead and the request returns 409. Requires an Idempotency-Key.",
  })
  @ApiParam(ID_PARAM)
  @ApiIdempotencyKeyHeader(true)
  @ApiBody({ type: ConfirmHoldDto, required: false })
  @ApiOkResponse({
    description: "The confirmed reservation, or a replay of the stored response",
    type: ReservationResponseDto,
    headers: replayHeader(),
  })
  @ApiIdempotencyErrors(true)
  @ApiErrorResponse(404, "Unknown reservation", "Reservation 8a4b2c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d not found")
  @ApiErrorResponse(
    409,
    "The hold expired before it was confirmed, the reservation is not held, or a request with the same Idempotency-Key is still in progress",
    "The hold expired before it was confirmed. Its capacity was returned.",
  )
  confirmHold(
    @Param("id", uuidParamPipe("id")) id: string,
    @Body() dto: ConfirmHoldDto,
    @Headers(IDEMPOTENCY_HEADER) key: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.runIdempotent("holds.confirm", key, req, dto, res, 200, () =>
      this.holds.confirmHold(id, dto),
    );
  }

  @Post("holds/:id/release")
  @HttpCode(200)
  @ApiOperation({
    summary: "Release a hold",
    description:
      "Gives back the capacity of a hold. Releasing a hold that is already released returns 200 with its current state. Requires an Idempotency-Key. Send no body.",
  })
  @ApiParam(ID_PARAM)
  @ApiIdempotencyKeyHeader(true)
  @ApiOkResponse({
    description: "The released reservation, or a replay of the stored response",
    type: ReservationResponseDto,
    headers: replayHeader(),
  })
  @ApiIdempotencyErrors(true)
  @ApiErrorResponse(404, "Unknown reservation", "Reservation 8a4b2c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d not found")
  @ApiErrorResponse(
    409,
    "The reservation is confirmed or expired, so it cannot be released, or a request with the same Idempotency-Key is still in progress",
    "Reservation is confirmed, only a held reservation can be released",
  )
  releaseHold(
    @Param("id", uuidParamPipe("id")) id: string,
    @Headers(IDEMPOTENCY_HEADER) key: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.runIdempotent("holds.release", key, req, {}, res, 200, () =>
      this.holds.releaseHold(id),
    );
  }

  @Post("reservations/:id/cancel")
  @HttpCode(200)
  @ApiOperation({
    summary: "Cancel a confirmed reservation",
    description:
      "Cancels a confirmed reservation and gives back its booked capacity on every date. Cancelling a reservation that is already cancelled returns 200 with its current state. Requires an Idempotency-Key. Send no body.",
  })
  @ApiParam(ID_PARAM)
  @ApiIdempotencyKeyHeader(true)
  @ApiOkResponse({
    description: "The cancelled reservation, or a replay of the stored response",
    type: ReservationResponseDto,
    headers: replayHeader(),
  })
  @ApiIdempotencyErrors(true)
  @ApiErrorResponse(404, "Unknown reservation", "Reservation 8a4b2c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d not found")
  @ApiErrorResponse(
    409,
    "The reservation is not confirmed, so it cannot be cancelled, or a request with the same Idempotency-Key is still in progress",
    "Reservation is held, only a confirmed reservation can be cancelled",
  )
  cancelReservation(
    @Param("id", uuidParamPipe("id")) id: string,
    @Headers(IDEMPOTENCY_HEADER) key: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.runIdempotent("reservations.cancel", key, req, {}, res, 200, () =>
      this.holds.cancelReservation(id),
    );
  }

  private async runIdempotent(
    scope: string,
    key: string | undefined,
    req: Request,
    body: unknown,
    res: Response,
    successStatus: number,
    action: () => Promise<ReservationView>,
  ): Promise<unknown> {
    const result = await this.idempotency.execute(
      { scope, key, method: req.method, path: req.path, body },
      async () => {
        const view = await action();
        return { status: successStatus, body: view, reservationId: view.id };
      },
    );
    if (result.replayed) {
      res.setHeader(REPLAY_HEADER, "true");
    }
    if (result.status >= 400) {
      // A stored rejection goes through the normal error filter again.
      throw new HttpException(result.body as object, result.status);
    }
    res.status(result.status);
    return result.body;
  }
}
