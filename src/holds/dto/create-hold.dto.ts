import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from "class-validator";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// `startDate` is inclusive and `endDate` is exclusive, like a check-in and check-out date.
export class CreateHoldDto {
  @ApiProperty({
    format: "uuid",
    example: "2b7d9f10-3c4e-4a5b-8d6e-7f8a9b0c1d2e",
    description: "Unit to hold",
  })
  @IsUUID(undefined, { message: "unitId must be a UUID" })
  unitId!: string;

  @ApiProperty({
    format: "date",
    example: "2027-03-01",
    description: "First date to hold, inclusive",
  })
  @IsString({ message: "startDate must be a date in YYYY-MM-DD format" })
  @Matches(DATE_PATTERN, { message: "startDate must be a date in YYYY-MM-DD format" })
  startDate!: string;

  @ApiProperty({
    format: "date",
    example: "2027-03-03",
    description: "End of the range, exclusive. Must be after startDate",
  })
  @IsString({ message: "endDate must be a date in YYYY-MM-DD format" })
  @Matches(DATE_PATTERN, { message: "endDate must be a date in YYYY-MM-DD format" })
  endDate!: string;

  @ApiProperty({
    example: 2,
    minimum: 1,
    description: "How many to hold on each date. At most MAX_HOLD_QUANTITY (default 10)",
  })
  @IsInt({ message: "quantity must be an integer of at least 1" })
  @Min(1, { message: "quantity must be an integer of at least 1" })
  quantity!: number;

  @ApiPropertyOptional({
    example: "guest-1042",
    maxLength: 100,
    description: "Optional free text reference, at most 100 characters",
  })
  @IsOptional()
  @IsString({ message: "customerRef must be a string" })
  @MaxLength(100, { message: "customerRef must be at most 100 characters" })
  customerRef?: string;
}
