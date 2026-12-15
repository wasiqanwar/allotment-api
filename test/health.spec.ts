import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { REDIS_CLIENT } from "../src/common/redis/redis.constants";
import { setupApp } from "../src/setup-app";

async function createApp(overrideRedis?: unknown): Promise<INestApplication> {
  process.env.NODE_ENV = "test";
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (overrideRedis) {
    builder = builder.overrideProvider(REDIS_CLIENT).useValue(overrideRedis);
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ bufferLogs: true });
  setupApp(app);
  await app.init();
  return app;
}

describe("GET /health", () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it("reports that the process, PostgreSQL, and Redis are up", async () => {
    const response = await request(app.getHttpServer()).get("/health").expect(200);
    expect(response.body.status).toBe("ok");
    expect(typeof response.body.uptimeSeconds).toBe("number");
    expect(response.body.checks).toEqual({ postgres: "up", redis: "up" });
    expect(response.headers["x-request-id"]).toBeDefined();
  });

  it("returns the consistent error shape for an unknown route", async () => {
    const response = await request(app.getHttpServer())
      .get("/does-not-exist")
      .set("x-request-id", "test-request-1")
      .expect(404);
    expect(response.body).toEqual({
      statusCode: 404,
      error: "Not Found",
      message: "Cannot GET /does-not-exist",
      requestId: "test-request-1",
    });
  });
});

describe("GET /health with Redis down", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const failingRedis = {
      ping: () => Promise.reject(new Error("connection refused")),
      disconnect: () => undefined,
    };
    app = await createApp(failingRedis);
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns 503 and names the failing dependency", async () => {
    const response = await request(app.getHttpServer()).get("/health").expect(503);
    expect(response.body.status).toBe("degraded");
    expect(response.body.checks).toEqual({ postgres: "up", redis: "down" });
  });
});
