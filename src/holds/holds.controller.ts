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
import { HoldsService, ReservationView } from "./holds.service";

@Controller()
export class HoldsController {
  constructor(
    private readonly holds: HoldsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  // Holds `quantity` of a unit on every date in [startDate, endDate), or on none of them.
  @Post("holds")
  createHold(@Body() dto: CreateHoldDto) {
    return this.holds.createHold(dto);
  }

  @Get("reservations/:id")
  getReservation(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.holds.getReservation(id);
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
    return this.runIdempotent("holds.confirm", key, req, dto, res, () =>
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
    return this.runIdempotent("holds.release", key, req, {}, res, () =>
      this.holds.releaseHold(id),
    );
  }

  private async runIdempotent(
    scope: string,
    key: string | undefined,
    req: Request,
    body: unknown,
    res: Response,
    action: () => Promise<ReservationView>,
  ): Promise<unknown> {
    const result = await this.idempotency.execute(
      { scope, key, method: req.method, path: req.path, body },
      async () => {
        const view = await action();
        return { status: 200, body: view, reservationId: view.id };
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
