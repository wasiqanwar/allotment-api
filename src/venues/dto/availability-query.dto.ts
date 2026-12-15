import { IsString, Matches } from "class-validator";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// `from` is inclusive and `to` is exclusive, like a check-in and check-out date.
export class AvailabilityQueryDto {
  @IsString()
  @Matches(DATE_PATTERN, { message: "from must be a date in YYYY-MM-DD format" })
  from!: string;

  @IsString()
  @Matches(DATE_PATTERN, { message: "to must be a date in YYYY-MM-DD format" })
  to!: string;
}
