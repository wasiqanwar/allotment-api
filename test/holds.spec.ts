import request from "supertest";
import {
  createTestContext,
  insertAllotment,
  insertUnit,
  truncateAll,
  TestContext,
} from "./helpers";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

interface Counters {
  date: string;
  held: number;
  booked: number;
}

describe("holds and reservations", () => {
  let ctx: TestContext;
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

  async function counters(): Promise<Counters[]> {
    return ctx.dataSource.query(
      "SELECT date::text AS date, held, booked FROM allotments WHERE unit_id = $1 ORDER BY date",
      [unitId],
    );
  }

  describe("POST /holds", () => {
    it("holds one date and sets an expiry", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 2);
      const before = Date.now();
      const response = await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-02", quantity: 1 })
        .expect(201);
      expect(response.body).toMatchObject({
        unitId,
        startDate: "2027-03-01",
        endDate: "2027-03-02",
        quantity: 1,
        status: "held",
        dates: [{ date: "2027-03-01", quantity: 1 }],
      });
      const expiresAt = new Date(response.body.expiresAt).getTime();
      const ttlMs = expiresAt - before;
      expect(ttlMs).toBeGreaterThan(890_000);
      expect(ttlMs).toBeLessThan(910_000);
      expect(await counters()).toEqual([{ date: "2027-03-01", held: 1, booked: 0 }]);
    });

    it("holds every date in a multi-date range", async () => {
      for (const date of ["2027-03-01", "2027-03-02", "2027-03-03"]) {
        await insertAllotment(ctx.dataSource, unitId, date, 4);
      }
      const response = await http()
        .post("/holds")
        .send({
          unitId,
          startDate: "2027-03-01",
          endDate: "2027-03-04",
          quantity: 2,
          customerRef: "guest-1001",
        })
        .expect(201);
      expect(response.body.customerRef).toBe("guest-1001");
      expect(response.body.dates).toEqual([
        { date: "2027-03-01", quantity: 2 },
        { date: "2027-03-02", quantity: 2 },
        { date: "2027-03-03", quantity: 2 },
      ]);
      expect(await counters()).toEqual([
        { date: "2027-03-01", held: 2, booked: 0 },
        { date: "2027-03-02", held: 2, booked: 0 },
        { date: "2027-03-03", held: 2, booked: 0 },
      ]);
    });

    it("excludes the end date from the hold", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 1);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-02", 1);
      await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-02", quantity: 1 })
        .expect(201);
      expect(await counters()).toEqual([
        { date: "2027-03-01", held: 1, booked: 0 },
        { date: "2027-03-02", held: 0, booked: 0 },
      ]);
    });

    it("returns 409 naming the failing date and changes nothing when one date is short", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 3);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-02", 3, 2, 1);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-03", 3);
      const response = await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-04", quantity: 1 })
        .expect(409);
      expect(response.body.message).toContain("2027-03-02");
      expect(response.body.message).not.toContain("2027-03-01");
      expect(await counters()).toEqual([
        { date: "2027-03-01", held: 0, booked: 0 },
        { date: "2027-03-02", held: 2, booked: 1 },
        { date: "2027-03-03", held: 0, booked: 0 },
      ]);
      const [{ count }] = await ctx.dataSource.query("SELECT count(*)::int AS count FROM reservations");
      expect(count).toBe(0);
    });

    it("returns 409 when a date in the range has no allotment", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 2);
      const response = await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-03", quantity: 1 })
        .expect(409);
      expect(response.body.message).toContain("2027-03-02");
      expect(await counters()).toEqual([{ date: "2027-03-01", held: 0, booked: 0 }]);
    });

    it("holds a quantity above 1 and rejects more than the free capacity", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 5);
      await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-02", quantity: 4 })
        .expect(201);
      await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-02", quantity: 2 })
        .expect(409);
      expect(await counters()).toEqual([{ date: "2027-03-01", held: 4, booked: 0 }]);
    });

    it("rejects invalid input with 400", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 5);
      const valid = { unitId, startDate: "2027-03-01", endDate: "2027-03-02", quantity: 1 };
      const invalid = [
        { ...valid, endDate: "2027-03-01" },
        { ...valid, endDate: "2027-02-28" },
        { ...valid, startDate: "2027-02-30" },
        { ...valid, startDate: "03/01/2027" },
        { ...valid, endDate: "2027-05-01" },
        { ...valid, quantity: 0 },
        { ...valid, quantity: 1.5 },
        { ...valid, quantity: 11 },
        { ...valid, unitId: "not-a-uuid" },
        { startDate: valid.startDate, endDate: valid.endDate, quantity: 1 },
      ];
      for (const body of invalid) {
        await http().post("/holds").send(body).expect(400);
      }
      expect(await counters()).toEqual([{ date: "2027-03-01", held: 0, booked: 0 }]);
    });

    it("returns 404 for an unknown unit", async () => {
      await http()
        .post("/holds")
        .send({ unitId: UNKNOWN_ID, startDate: "2027-03-01", endDate: "2027-03-02", quantity: 1 })
        .expect(404);
    });
  });

  describe("GET /reservations/:id", () => {
    it("returns the status, dates, quantity, and expiry of a hold", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-03-01", 2);
      await insertAllotment(ctx.dataSource, unitId, "2027-03-02", 2);
      const created = await http()
        .post("/holds")
        .send({ unitId, startDate: "2027-03-01", endDate: "2027-03-03", quantity: 1 })
        .expect(201);
      const response = await http().get(`/reservations/${created.body.id}`).expect(200);
      expect(response.body).toEqual(created.body);
      expect(response.body.dates).toHaveLength(2);
    });

    it("returns 404 for an unknown reservation and 400 for a malformed id", async () => {
      await http().get(`/reservations/${UNKNOWN_ID}`).expect(404);
      await http().get("/reservations/not-a-uuid").expect(400);
    });
  });
});
