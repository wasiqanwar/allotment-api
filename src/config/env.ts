import { plainToInstance } from "class-transformer";
import { IsIn, IsInt, IsOptional, Matches, Max, Min, validateSync } from "class-validator";

export class EnvironmentVariables {
  @IsInt()
  @Min(1)
  @Max(65535)
  @IsOptional()
  PORT: number = 3000;

  @IsIn(["development", "test", "production"])
  @IsOptional()
  NODE_ENV: string = "development";

  @IsIn(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
  @IsOptional()
  LOG_LEVEL: string = "info";

  @Matches(/^postgres(ql)?:\/\/.+/, {
    message: "DATABASE_URL must start with postgres:// or postgresql://",
  })
  @IsOptional()
  DATABASE_URL: string = "postgres://allotment:allotment@localhost:5432/allotment";

  @Matches(/^rediss?:\/\/.+/, {
    message: "REDIS_URL must start with redis:// or rediss://",
  })
  @IsOptional()
  REDIS_URL: string = "redis://localhost:6379";

  // Longest date range a single availability or hold request may cover.
  @IsInt()
  @Min(1)
  @Max(366)
  @IsOptional()
  MAX_RANGE_DAYS: number = 30;

  // How long a hold keeps its capacity before it expires.
  @IsInt()
  @Min(1)
  @Max(86_400)
  @IsOptional()
  HOLD_TTL_SECONDS: number = 900;

  // Largest quantity one hold may ask for.
  @IsInt()
  @Min(1)
  @Max(1000)
  @IsOptional()
  MAX_HOLD_QUANTITY: number = 10;

  // How often the sweeper looks for expired holds. 0 turns the sweeper off.
  @IsInt()
  @Min(0)
  @Max(3600)
  @IsOptional()
  SWEEPER_INTERVAL_SECONDS: number = 5;

  // Whether the app listens for Redis hold:* expiry events. The sweeper works either way.
  @IsIn(["true", "false"])
  @IsOptional()
  REDIS_EXPIRY_LISTENER_ENABLED: string = "true";

  // How long a stored Idempotency-Key response can be replayed.
  @IsInt()
  @Min(1)
  @Max(720)
  @IsOptional()
  IDEMPOTENCY_TTL_HOURS: number = 24;
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, {
    skipMissingProperties: true,
    whitelist: true,
    forbidUnknownValues: false,
  });
  if (errors.length > 0) {
    const messages = errors
      .map((error) => {
        const name = error.property;
        const constraints = Object.values(error.constraints ?? {}).join(", ");
        return `${name}: ${constraints}`;
      })
      .join("; ");
    throw new Error(`Invalid environment: ${messages}`);
  }
  return validated;
}
