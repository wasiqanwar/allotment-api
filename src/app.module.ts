import { randomUUID } from "crypto";
import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { LoggerModule } from "nestjs-pino";
import { IncomingMessage, ServerResponse } from "http";
import { validateEnv } from "./config/env";
import { REQUEST_ID_HEADER, resolveRequestId } from "./common/request-id";
import { DatabaseModule } from "./database/database.module";
import { RedisModule } from "./common/redis/redis.module";
import { VenuesModule } from "./venues/venues.module";
import { HoldsModule } from "./holds/holds.module";
import { ExpiryModule } from "./expiry/expiry.module";
import { HealthModule } from "./health/health.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        pinoHttp: {
          level: config.get<string>("LOG_LEVEL") ?? "info",
          autoLogging: config.get<string>("NODE_ENV") !== "test",
          genReqId: (req: IncomingMessage, res: ServerResponse) => {
            const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER]) ?? randomUUID();
            res.setHeader(REQUEST_ID_HEADER, requestId);
            return requestId;
          },
          transport:
            config.get<string>("NODE_ENV") === "development"
              ? { target: "pino-pretty", options: { singleLine: true } }
              : undefined,
        },
      }),
    }),
    DatabaseModule,
    RedisModule,
    HealthModule,
    VenuesModule,
    HoldsModule,
    ExpiryModule,
  ],
})
export class AppModule {}
