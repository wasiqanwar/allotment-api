import { IsOptional, IsString, MaxLength } from "class-validator";

export class ConfirmHoldDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  customerRef?: string;
}
