import { ApiProperty } from "@nestjs/swagger";
import { RESERVATION_STATUSES } from "./list-reservations-query.dto";

const EXAMPLE_ID = "8a4b2c1d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const EXAMPLE_UNIT = "2b7d9f10-3c4e-4a5b-8d6e-7f8a9b0c1d2e";

export class ReservationDateDto {
  @ApiProperty({ format: "date", example: "2027-03-01" })
  date!: string;

  @ApiProperty({ example: 2 })
  quantity!: number;
}

export class ReservationResponseDto {
  @ApiProperty({ format: "uuid", example: EXAMPLE_ID })
  id!: string;

  @ApiProperty({ format: "uuid", example: EXAMPLE_UNIT })
  unitId!: string;

  @ApiProperty({ format: "date", example: "2027-03-01", description: "First held date, inclusive" })
  startDate!: string;

  @ApiProperty({ format: "date", example: "2027-03-03", description: "End of the range, exclusive" })
  endDate!: string;

  @ApiProperty({ example: 2 })
  quantity!: number;

  @ApiProperty({ enum: RESERVATION_STATUSES, example: "held" })
  status!: string;

  @ApiProperty({
    format: "date-time",
    nullable: true,
    example: "2027-02-20T10:15:00.000Z",
    description: "When the hold expires. Null once the reservation is no longer held",
  })
  expiresAt!: string | null;

  @ApiProperty({ nullable: true, example: "guest-1042" })
  customerRef!: string | null;

  @ApiProperty({ format: "date-time", example: "2027-02-20T10:00:00.000Z" })
  createdAt!: string;

  @ApiProperty({ type: [ReservationDateDto], description: "The dates the reservation touches, in date order" })
  dates!: ReservationDateDto[];
}

export class ReservationListItemDto {
  @ApiProperty({ format: "uuid", example: EXAMPLE_ID })
  id!: string;

  @ApiProperty({ format: "uuid", example: EXAMPLE_UNIT })
  unitId!: string;

  @ApiProperty({ example: "Garden Room" })
  unitName!: string;

  @ApiProperty({ format: "date", example: "2027-03-01" })
  startDate!: string;

  @ApiProperty({ format: "date", example: "2027-03-03" })
  endDate!: string;

  @ApiProperty({ example: 2 })
  quantity!: number;

  @ApiProperty({ enum: RESERVATION_STATUSES, example: "confirmed" })
  status!: string;

  @ApiProperty({ format: "date-time", nullable: true, example: null })
  expiresAt!: string | null;

  @ApiProperty({ nullable: true, example: "guest-1042" })
  customerRef!: string | null;

  @ApiProperty({ format: "date-time", example: "2027-02-20T10:00:00.000Z" })
  createdAt!: string;
}
