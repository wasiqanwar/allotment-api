import { Controller, Get, Inject, Res } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import { HealthResponseDto } from "./health-response.dto";
import { Response } from "express";
import Redis from "ioredis";
import { DataSource } from "typeorm";
import { REDIS_CLIENT } from "../common/redis/redis.constants";

const CHECK_TIMEOUT_MS = 2000;

type CheckResult = "up" | "down";

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("check timed out")), CHECK_TIMEOUT_MS);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function run(check: () => Promise<unknown>): Promise<CheckResult> {
  try {
    await withTimeout(check());
    return "up";
  } catch {
    return "down";
  }
}

@ApiTags("health")
@Controller("health")
export class HealthController {
  constructor(
    private readonly dataSource: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  // Reports the process, PostgreSQL, and Redis. Any failing dependency returns 503.
  @Get()
  @ApiOperation({
    summary: "Health check",
    description: "Reports the process, PostgreSQL, and Redis. Returns 503 if PostgreSQL or Redis does not answer.",
  })
  @ApiOkResponse({ description: "PostgreSQL and Redis answer", type: HealthResponseDto })
  @ApiServiceUnavailableResponse({
    description: "PostgreSQL or Redis is down",
    type: HealthResponseDto,
  })
  async check(@Res({ passthrough: true }) response: Response) {
    const [postgres, redis] = await Promise.all([
      run(() => this.dataSource.query("SELECT 1")),
      run(() => this.redis.ping()),
    ]);
    const healthy = postgres === "up" && redis === "up";
    response.status(healthy ? 200 : 503);
    return {
      status: healthy ? "ok" : "degraded",
      uptimeSeconds: Math.floor(process.uptime()),
      checks: { postgres, redis },
    };
  }
}
