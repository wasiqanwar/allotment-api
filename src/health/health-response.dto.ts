import { ApiProperty } from "@nestjs/swagger";

export class HealthChecksDto {
  @ApiProperty({ enum: ["up", "down"], example: "up" })
  postgres!: string;

  @ApiProperty({ enum: ["up", "down"], example: "up" })
  redis!: string;
}

export class HealthResponseDto {
  @ApiProperty({ enum: ["ok", "degraded"], example: "ok", description: "degraded when PostgreSQL or Redis does not answer" })
  status!: string;

  @ApiProperty({ example: 42 })
  uptimeSeconds!: number;

  @ApiProperty({ type: HealthChecksDto })
  checks!: HealthChecksDto;
}
