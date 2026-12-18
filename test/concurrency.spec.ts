import { randomUUID } from "crypto";
import request from "supertest";
import { ExpiryService } from "../src/expiry/expiry.service";
import { RedisExpiryListener } from "../src/expiry/redis-expiry.listener";
import {
  createTestContext,
  insertAllotment,
  insertUnit,
  truncateAll,
  TestContext,
} from "./helpers";

// Each race runs a few times, so one lucky pass is less likely to hide a bug.
const ROUNDS = [1, 2, 3];

describe("concurrency and the Redis expiry listener", () => {
  let ctx: TestContext;
  let sweeper: ExpiryService;
  let listener: RedisExpiryListener;
  let unitId: string;

  beforeAll(async () => {
    ctx = await createTestContext();
    sweeper = ctx.app.get(ExpiryService);
    listener = ctx.app.get(RedisExpiryListener);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
    ({ unitId } = await insertUnit(ctx.dataSource));
  });

  const http = () => request(ctx.app.getHttpServer());

  function hold(startDate: string, endDate: string, quantity = 1, key?: string) {
    const req = http().post("/holds").send({ unitId, startDate, endDate, quantity });
    return key ? req.set("Idempotency-Key", key) : req;
  }

  async function allotments(): Promise<{ date: string; capacity: number; held: number; booked: number }[]> {
    return ctx.dataSource.query(
      "SELECT date::text AS date, capacity, held, booked FROM allotments WHERE unit_id = $1 ORDER BY date",
      [unitId],
    );
  }

  // The counters on every allotment row must equal what the reservations say, and
  // must stay within the check constraint.
  async function expectCountersConsistent(): Promise<void> {
    const rows: { capacity: number; held: number; booked: number; held_by_reservations: number; booked_by_reservations: number }[] =
      await ctx.dataSource.query(
        `SELECT a.capacity, a.held, a.booked,
                COALESCE(SUM(rd.quantity) FILTER (WHERE r.status = 'held'), 0)::int AS held_by_reservations,
                COALESCE(SUM(rd.quantity) FILTER (WHERE r.status = 'confirmed'), 0)::int AS booked_by_reservations
           FROM allotments a
           LEFT JOIN reservation_dates rd ON rd.allotment_id = a.id
           LEFT JOIN reservations r ON r.id = rd.reservation_id
          GROUP BY a.id`,
      );
    for (const row of rows) {
      expect(row.held).toBeGreaterThanOrEqual(0);
      expect(row.booked).toBeGreaterThanOrEqual(0);
      expect(row.held + row.booked).toBeLessThanOrEqual(row.capacity);
      expect(row.held).toBe(row.held_by_reservations);
      expect(row.booked).toBe(row.booked_by_reservations);
    }
  }

  function makePastDue(id: string): Promise<unknown> {
    return ctx.dataSource.query(
      "UPDATE reservations SET expires_at = now() - interval '1 second' WHERE id = $1",
      [id],
    );
  }

  async function statusOf(id: string): Promise<string> {
    const [row] = await ctx.dataSource.query("SELECT status FROM reservations WHERE id = $1", [id]);
    return row.status;
  }

  describe("no oversell on holds", () => {
    it.each(ROUNDS)("lets exactly 5 of 50 parallel holds succeed on capacity 5 (round %i)", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-07-01", 5);

      const responses = await Promise.all(
        Array.from({ length: 50 }, () => hold("2027-07-01", "2027-07-02")),
      );
      const statuses = responses.map((response) => response.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(5);
      expect(statuses.filter((status) => status === 409)).toHaveLength(45);

      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 5, held: 5, booked: 0 },
      ]);
      await expectCountersConsistent();
    });

    it.each(ROUNDS)("never holds more than capacity with quantity holds (round %i)", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-07-01", 10);

      const responses = await Promise.all(
        Array.from({ length: 20 }, () => hold("2027-07-01", "2027-07-02", 3)),
      );
      const statuses = responses.map((response) => response.status);
      for (const status of statuses) {
        expect([201, 409]).toContain(status);
      }
      // 3 holds of 3 fit in 10, a fourth would need 12.
      expect(statuses.filter((status) => status === 201)).toHaveLength(3);
      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 10, held: 9, booked: 0 },
      ]);
      await expectCountersConsistent();
    });

    it.each(ROUNDS)("creates one hold when parallel retries share an Idempotency-Key (round %i)", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-07-01", 5);
      const key = "shared-" + randomUUID();

      const responses = await Promise.all(
        Array.from({ length: 10 }, () => hold("2027-07-01", "2027-07-02", 1, key)),
      );
      for (const response of responses) {
        expect([201, 409]).toContain(response.status);
      }
      const ids = new Set(
        responses.filter((response) => response.status === 201).map((response) => response.body.id),
      );
      expect(ids.size).toBe(1);
      const [{ n }] = await ctx.dataSource.query("SELECT count(*)::int AS n FROM reservations");
      expect(n).toBe(1);
      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 5, held: 1, booked: 0 },
      ]);
    });
  });

  describe("overlapping multi-date holds", () => {
    it.each(ROUNDS)("never holds more than capacity on any date and leaves no partial holds (round %i)", async () => {
      for (const date of ["2027-07-01", "2027-07-02", "2027-07-03"]) {
        await insertAllotment(ctx.dataSource, unitId, date, 3);
      }
      const ranges: [string, string][] = [
        ["2027-07-01", "2027-07-02"],
        ["2027-07-02", "2027-07-03"],
        ["2027-07-01", "2027-07-03"],
        ["2027-07-02", "2027-07-04"],
        ["2027-07-01", "2027-07-04"],
        ["2027-07-03", "2027-07-04"],
      ];
      const requests = Array.from({ length: 36 }, (_, i) => ranges[i % ranges.length]);

      const responses = await Promise.all(requests.map(([from, to]) => hold(from, to)));
      for (const response of responses) {
        expect([201, 409]).toContain(response.status);
      }

      const rows = await allotments();
      for (const row of rows) {
        expect(row.held).toBeLessThanOrEqual(3);
      }
      // Every successful hold recorded one reservation_dates row per date in its range.
      const created = responses.filter((response) => response.status === 201);
      expect(created.length).toBeGreaterThan(0);
      for (const response of created) {
        const [{ n }] = await ctx.dataSource.query(
          "SELECT count(*)::int AS n FROM reservation_dates WHERE reservation_id = $1",
          [response.body.id],
        );
        expect(n).toBe(response.body.dates.length);
      }
      const [{ n: failedRows }] = await ctx.dataSource.query(
        `SELECT count(*)::int AS n FROM reservations r
          WHERE (SELECT count(*) FROM reservation_dates rd WHERE rd.reservation_id = r.id) = 0`,
      );
      expect(failedRows).toBe(0);
      await expectCountersConsistent();
    });
  });

  describe("confirm racing expiry", () => {
    it.each(ROUNDS)("ends a past-due hold as expired when confirm races the sweeper (round %i)", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-07-01", 4);
      const ids: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const response = await hold("2027-07-01", "2027-07-02").expect(201);
        ids.push(response.body.id);
        await makePastDue(response.body.id);
      }

      const results = await Promise.all(
        ids.map(async (id) => {
          const [confirm] = await Promise.all([
            http().post("/holds/" + id + "/confirm").set("Idempotency-Key", "race-" + id).send({}),
            sweeper.sweepOnce(),
            listener.handleExpiredKey("hold:" + id),
          ]);
          return { id, status: confirm.status };
        }),
      );

      for (const result of results) {
        expect(result.status).toBe(409);
        expect(await statusOf(result.id)).toBe("expired");
      }
      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 4, held: 0, booked: 0 },
      ]);
      await expectCountersConsistent();
    });

    it.each(ROUNDS)("confirms a live hold exactly once while expiry runs alongside (round %i)", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-07-01", 1);
      const response = await hold("2027-07-01", "2027-07-02").expect(201);
      const id = response.body.id;

      const [first, second] = await Promise.all([
        http().post("/holds/" + id + "/confirm").set("Idempotency-Key", "live-a-" + id).send({}),
        http().post("/holds/" + id + "/confirm").set("Idempotency-Key", "live-b-" + id).send({}),
        sweeper.sweepOnce(),
        listener.handleExpiredKey("hold:" + id),
      ]);
      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual([200, 409]);
      expect(await statusOf(id)).toBe("confirmed");
      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 1, held: 0, booked: 1 },
      ]);
      await expectCountersConsistent();
    });

    it.each(ROUNDS)("returns capacity once when release races the sweeper on a past-due hold (round %i)", async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-07-01", 2);
      const response = await hold("2027-07-01", "2027-07-02", 2).expect(201);
      const id = response.body.id;
      await makePastDue(id);

      await Promise.all([
        http().post("/holds/" + id + "/release").set("Idempotency-Key", "rel-" + id).send(),
        sweeper.sweepOnce(),
        sweeper.expireHold(id),
      ]);
      expect(["released", "expired"]).toContain(await statusOf(id));
      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 2, held: 0, booked: 0 },
      ]);
      await expectCountersConsistent();
    });
  });

  describe("Redis expiry listener handler", () => {
    beforeEach(async () => {
      await insertAllotment(ctx.dataSource, unitId, "2027-07-01", 2);
    });

    it("expires a past-due hold and returns its capacity", async () => {
      const response = await hold("2027-07-01", "2027-07-02", 2).expect(201);
      const id = response.body.id;
      await makePastDue(id);

      expect(await listener.handleExpiredKey("hold:" + id)).toBe(true);
      expect(await statusOf(id)).toBe("expired");
      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 2, held: 0, booked: 0 },
      ]);
      // A second event, or the sweeper afterwards, changes nothing.
      expect(await listener.handleExpiredKey("hold:" + id)).toBe(false);
      expect(await sweeper.sweepOnce()).toBe(0);
    });

    it("leaves a hold alone when the Redis key expired before the PostgreSQL expires_at", async () => {
      const response = await hold("2027-07-01", "2027-07-02").expect(201);
      const id = response.body.id;
      expect(await listener.handleExpiredKey("hold:" + id)).toBe(false);
      expect(await statusOf(id)).toBe("held");
    });

    it("never expires a confirmed reservation", async () => {
      const response = await hold("2027-07-01", "2027-07-02").expect(201);
      const id = response.body.id;
      await http().post("/holds/" + id + "/confirm").set("Idempotency-Key", "c-" + id).send({}).expect(200);
      await makePastDue(id);
      expect(await listener.handleExpiredKey("hold:" + id)).toBe(false);
      expect(await statusOf(id)).toBe("confirmed");
      expect(await allotments()).toEqual([
        { date: "2027-07-01", capacity: 2, held: 0, booked: 1 },
      ]);
    });

    it("ignores keys that are not hold keys", async () => {
      expect(await listener.handleExpiredKey("session:abc")).toBe(false);
      expect(await listener.handleExpiredKey("hold:not-a-uuid")).toBe(false);
    });
  });
});
