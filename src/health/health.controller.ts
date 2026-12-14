import { Controller, Get } from "@nestjs/common";

@Controller("health")
export class HealthController {
  // Process-up check. PostgreSQL and Redis checks are added with those services.
  @Get()
  check() {
    return {
      status: "ok",
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
}
