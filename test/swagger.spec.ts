import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { DataSource } from "typeorm";
import { createTestContext, insertAllotment, insertUnit, truncateAll } from "./helpers";

describe("API docs and validation messages", () => {
  let ctx: { app: INestApplication; dataSource: DataSource };
  let unitId: string;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
    ({ unitId } = await insertUnit(ctx.dataSource));
  });

  const http = () => request(ctx.app.getHttpServer());

  describe("OpenAPI document", () => {
    it("serves the Swagger UI at /docs", async () => {
      const response = await http().get("/docs").expect(200);
      expect(response.headers["content-type"]).toContain("text/html");
      expect(response.text).toContain("swagger-ui");
    });

    it("lists every route, including the hold routes, at /docs-json", async () => {
      const response = await http().get("/docs-json").expect(200);
      const paths = response.body.paths;
      expect(Object.keys(paths).sort()).toEqual(
        [
          "/health",
          "/holds",
          "/holds/{id}/confirm",
          "/holds/{id}/release",
          "/reservations/{id}",
          "/reservations/{id}/cancel",
          "/units/{unitId}/availability",
          "/venues",
          "/venues/{venueId}",
          "/venues/{venueId}/reservations",
        ].sort(),
      );
      expect(paths["/holds"].post).toBeDefined();
      expect(paths["/holds/{id}/confirm"].post).toBeDefined();
      expect(paths["/holds/{id}/release"].post).toBeDefined();
    });

    it("documents request bodies, responses, and error codes for holds, confirm, and release", async () => {
      const { paths, components } = (await http().get("/docs-json").expect(200)).body;
      expect(components.schemas.CreateHoldDto.required).toEqual(
        expect.arrayContaining(["unitId", "startDate", "endDate", "quantity"]),
      );
      expect(components.schemas.ApiErrorDto).toBeDefined();

      const create = paths["/holds"].post;
      expect(Object.keys(create.responses).sort()).toEqual(["201", "400", "404", "409", "422"]);

      const confirm = paths["/holds/{id}/confirm"].post;
      expect(Object.keys(confirm.responses).sort()).toEqual(["200", "400", "404", "409", "422"]);

      const release = paths["/holds/{id}/release"].post;
      expect(Object.keys(release.responses).sort()).toEqual(["200", "400", "404", "409", "422"]);
    });

    it("documents the Idempotency-Key header as optional on create and required on confirm and release", async () => {
      const { paths } = (await http().get("/docs-json").expect(200)).body;
      const header = (operation: { parameters?: { name: string; in: string; required?: boolean }[] }) =>
        operation.parameters?.find((p) => p.in === "header" && p.name === "Idempotency-Key");

      expect(header(paths["/holds"].post)?.required).toBe(false);
      expect(header(paths["/holds/{id}/confirm"].post)?.required).toBe(true);
      expect(header(paths["/holds/{id}/release"].post)?.required).toBe(true);
      expect(header(paths["/reservations/{id}/cancel"].post)?.required).toBe(true);
    });
  });

  describe("validation messages", () => {
    it("reports a missing or malformed date once", async () => {
      const response = await http()
        .post("/holds")
        .send({ unitId, endDate: "03/03/2027", quantity: 1 })
        .expect(400);
      expect(response.body.message).toEqual([
        "startDate must be a date in YYYY-MM-DD format",
        "endDate must be a date in YYYY-MM-DD format",
      ]);
    });

    it("reports a bad quantity with one message", async () => {
      for (const quantity of [0, 1.5, "abc"]) {
        const response = await http()
          .post("/holds")
          .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-02", quantity })
          .expect(400);
        expect(response.body.message).toEqual(["quantity must be an integer of at least 1"]);
      }
    });

    it("names the path parameter when it is not a UUID", async () => {
      const venue = await http().get("/venues/not-a-uuid").expect(400);
      expect(venue.body.message).toBe("venueId must be a UUID");
      const unit = await http().get("/units/not-a-uuid/availability?from=2027-03-01&to=2027-03-02").expect(400);
      expect(unit.body.message).toBe("unitId must be a UUID");
      const reservation = await http().get("/reservations/not-a-uuid").expect(400);
      expect(reservation.body.message).toBe("id must be a UUID");
      const confirm = await http().post("/holds/not-a-uuid/confirm").set("Idempotency-Key", "v-1").send({}).expect(400);
      expect(confirm.body.message).toBe("id must be a UUID");
    });

    it("reports missing availability query dates once", async () => {
      const response = await http().get(`/units/${unitId}/availability`).expect(400);
      expect(response.body.message).toEqual([
        "from must be a date in YYYY-MM-DD format",
        "to must be a date in YYYY-MM-DD format",
      ]);
    });

    it("still creates a hold with a valid body", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 2);
      await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-02", quantity: 1 })
        .expect(201);
    });
  });
});
