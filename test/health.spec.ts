import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { setupApp } from "../src/setup-app";

describe("GET /health", () => {
  let app: INestApplication;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ bufferLogs: true });
    setupApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("reports that the process is up", async () => {
    const response = await request(app.getHttpServer()).get("/health").expect(200);
    expect(response.body.status).toBe("ok");
    expect(typeof response.body.uptimeSeconds).toBe("number");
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
