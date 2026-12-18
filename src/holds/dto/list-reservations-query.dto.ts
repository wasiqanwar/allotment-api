import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional } from "class-validator";
import { ReservationStatus } from "../entities/reservation.entity";

export const RESERVATION_STATUSES: ReservationStatus[] = [
  "held",
  "confirmed",
  "released",
  "expired",
  "cancelled",
];

export class ListReservationsQueryDto {
  @ApiPropertyOptional({
    enum: RESERVATION_STATUSES,
    description: "Only return reservations with this status",
  })
  @IsOptional()
  @IsIn(RESERVATION_STATUSES, {
    message: `status must be one of ${RESERVATION_STATUSES.join(", ")}`,
  })
  status?: ReservationStatus;
}
