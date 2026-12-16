import { IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from "class-validator";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// `startDate` is inclusive and `endDate` is exclusive, like a check-in and check-out date.
export class CreateHoldDto {
  @IsUUID()
  unitId!: string;

  @IsString()
  @Matches(DATE_PATTERN, { message: "startDate must be a date in YYYY-MM-DD format" })
  startDate!: string;

  @IsString()
  @Matches(DATE_PATTERN, { message: "endDate must be a date in YYYY-MM-DD format" })
  endDate!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  customerRef?: string;
}
