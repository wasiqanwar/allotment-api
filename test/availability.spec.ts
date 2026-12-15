import request from "supertest";
import {
  createTestContext,
  insertAllotment,
  insertUnit,
  truncateAll,
  TestContext,
} from "./helpers";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

describe("venues and availability", () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
  });

  describe("GET /venues", () => {
    it("lists venues with their units", async () => {
      await insertUnit(ctx.dataSource, { venue: "Sample Pavilion", unit: "Garden Room" });
      const response = await request(ctx.app.getHttpServer()).get("/venues").expect(200);
      expect(response.body).toHaveLength(1);
      expect(response.body[0]).toMatchObject({ name: "Sample Pavilion", city: "Test City" });
      expect(response.body[0].units).toEqual([
        { id: expect.any(String), name: "Garden Room" },
      ]);
    });

    it("returns an empty list when there are no venues", async () => {
      const response = await request(ctx.app.getHttpServer()).get("/venues").expect(200);
      expect(response.body).toEqual([]);
    });
  });

  describe("GET /venues/:venueId", () => {
    it("returns one venue with its units", async () => {
      const { venueId } = await insertUnit(ctx.dataSource, { unit: "Studio A" });
      const response = await request(ctx.app.getHttpServer())
        .get(`/venues/${venueId}`)
        .expect(200);
      expect(response.body.id).toBe(venueId);
      expect(response.body.units.map((u: { name: string }) => u.name)).toEqual(["Studio A"]);
    });

    it("returns 404 for an unknown venue", async () => {
      const response = await request(ctx.app.getHttpServer())
        .get(`/venues/${UNKNOWN_ID}`)
        .expect(404);
      expect(response.body.statusCode).toBe(404);
    });

    it("returns 400 for a malformed venue id", async () => {
      await request(ctx.app.getHttpServer()).get("/venues/not-a-uuid").expect(400);
    });
  });

  describe("GET /units/:unitId/availability", () => {
    it("computes available as capacity minus held minus booked", async () => {
      const { unitId } = await insertUnit(ctx.dataSource);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 10, 3, 2);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-02", 10, 0, 10);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-03", 4);

      const response = await request(ctx.app.getHttpServer())
        .get(`/units/${unitId}/availability?from=2027-03-01&to=2027-03-04`)
        .expect(200);

      expect(response.body.unitName).toBe("Test Unit");
      expect(response.body.days).toEqual([
        { date: "2027-03-01", capacity: 10, held: 3, booked: 2, available: 5 },
        { date: "2027-03-02", capacity: 10, held: 0, booked: 10, available: 0 },
        { date: "2027-03-03", capacity: 4, held: 0, booked: 0, available: 4 },
      ]);
    });

    it("includes the from date, excludes the to date, and skips other units", async () => {
      const { unitId } = await insertUnit(ctx.dataSource);
      const other = await insertUnit(ctx.dataSource, { venue: "Other Venue" });
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 5);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-02", 5);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-03", 5);
      await insertAllotment(ctx.dataSource, other.unitId, "2027-03-02", 9);

      const response = await request(ctx.app.getHttpServer())
        .get(`/units/${unitId}/availability?from=2027-03-02&to=2027-03-03`)
        .expect(200);

      expect(response.body.days.map((d: { date: string }) => d.date)).toEqual(["2027-03-02"]);
      expect(response.body.days[0].capacity).toBe(5);
    });

    it("returns 404 for an unknown unit", async () => {
      await request(ctx.app.getHttpServer())
        .get(`/units/${UNKNOWN_ID}/availability?from=2027-03-01&to=2027-03-02`)
        .expect(404);
    });

    it.each([
      ["missing from", "to=2027-03-02"],
      ["missing to", "from=2027-03-01"],
      ["bad format", "from=03-01-2027&to=03-02-2027"],
      ["not a real date", "from=2027-02-30&to=2027-03-02"],
      ["to equals from", "from=2027-03-01&to=2027-03-01"],
      ["to before from", "from=2027-03-05&to=2027-03-01"],
      ["range too long", "from=2027-03-01&to=2027-05-01"],
    ])("returns 400 for %s", async (_label, query) => {
      const { unitId } = await insertUnit(ctx.dataSource);
      await request(ctx.app.getHttpServer())
        .get(`/units/${unitId}/availability?${query}`)
        .expect(400);
    });
  });

  describe("allotment check constraints", () => {
    it("rejects held plus booked above capacity on insert", async () => {
      const { unitId } = await insertUnit(ctx.dataSource);
      await expect(
        insertAllotment(ctx.dataSource, unitId, "2027-03-01", 10, 6, 5),
      ).rejects.toMatchObject({ code: "23514" });
    });

    it("rejects an update that would oversell", async () => {
      const { unitId } = await insertUnit(ctx.dataSource);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 10, 4, 4);
      await expect(
        ctx.dataSource.query("UPDATE allotments SET held = held + 3 WHERE unit_id = $1", [unitId]),
      ).rejects.toMatchObject({ code: "23514" });
    });

    it("accepts held plus booked exactly at capacity", async () => {
      const { unitId } = await insertUnit(ctx.dataSource);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 10, 6, 4);
    });

    it("rejects negative counts", async () => {
      const { unitId } = await insertUnit(ctx.dataSource);
      await expect(
        insertAllotment(ctx.dataSource, unitId, "2027-03-01", 10, -1, 0),
      ).rejects.toMatchObject({ code: "23514" });
    });

    it("rejects a second allotment for the same unit and date", async () => {
      const { unitId } = await insertUnit(ctx.dataSource);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 10);
      await expect(
        insertAllotment(ctx.dataSource, unitId, "2027-03-01", 10),
      ).rejects.toMatchObject({ code: "23505" });
    });
  });
});
