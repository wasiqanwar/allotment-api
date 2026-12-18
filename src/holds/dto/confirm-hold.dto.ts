import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";

export class ConfirmHoldDto {
  @ApiPropertyOptional({
    example: "guest-1042",
    maxLength: 100,
    description: "Optional free text reference, at most 100 characters. Replaces the reference stored on the hold",
  })
  @IsOptional()
  @IsString({ message: "customerRef must be a string" })
  @MaxLength(100, { message: "customerRef must be at most 100 characters" })
  customerRef?: string;
}
