import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { Request, Response } from "express";
import {
  IDEMPOTENCY_HEADER,
  IdempotencyService,
  REPLAY_HEADER,
} from "../idempotency/idempotency.service";
import { ConfirmHoldDto } from "./dto/confirm-hold.dto";
import { CreateHoldDto } from "./dto/create-hold.dto";
import { ListReservationsQueryDto } from "./dto/list-reservations-query.dto";
import { HoldsService, ReservationView } from "./holds.service";
import { ReservationsListService } from "./reservations-list.service";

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
  getReservation(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.holds.getReservation(id);
  }

  @Get("venues/:venueId/reservations")
  listVenueReservations(
    @Param("venueId", new ParseUUIDPipe()) venueId: string,
    @Query() query: ListReservationsQueryDto,
  ) {
    return this.reservationsList.listForVenue(venueId, query.status);
  }

  @Post("holds/:id/confirm")
  @HttpCode(200)
  confirmHold(
    @Param("id", new ParseUUIDPipe()) id: string,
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
  releaseHold(
    @Param("id", new ParseUUIDPipe()) id: string,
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
  cancelReservation(
    @Param("id", new ParseUUIDPipe()) id: string,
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
