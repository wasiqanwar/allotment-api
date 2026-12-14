import { plainToInstance } from "class-transformer";
import { IsIn, IsInt, IsOptional, Max, Min, validateSync } from "class-validator";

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
