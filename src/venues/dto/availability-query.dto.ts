import { ApiProperty } from "@nestjs/swagger";
import { IsString, Matches } from "class-validator";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// `from` is inclusive and `to` is exclusive, like a check-in and check-out date.
export class AvailabilityQueryDto {
  @ApiProperty({ format: "date", example: "2027-03-01", description: "Start of the range, inclusive" })
  @IsString({ message: "from must be a date in YYYY-MM-DD format" })
  @Matches(DATE_PATTERN, { message: "from must be a date in YYYY-MM-DD format" })
  from!: string;

  @ApiProperty({ format: "date", example: "2027-03-04", description: "End of the range, exclusive. Must be after from" })
  @IsString({ message: "to must be a date in YYYY-MM-DD format" })
  @Matches(DATE_PATTERN, { message: "to must be a date in YYYY-MM-DD format" })
  to!: string;
}
