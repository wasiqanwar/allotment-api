import { Redis } from "ioredis";
import request from "supertest";
import { REDIS_CLIENT } from "../src/common/redis/redis.constants";
import { ExpiryService } from "../src/expiry/expiry.service";
import {
  createTestContext,
  insertAllotment,
  insertUnit,
  truncateAll,
  TestContext,
} from "./helpers";

describe("hold expiry sweeper", () => {
  let ctx: TestContext;
  let sweeper: ExpiryService;
  let redis: Redis;
  let unitId: string;

  beforeAll(async () => {
    ctx = await createTestContext();
    sweeper = ctx.app.get(ExpiryService);
    redis = ctx.app.get<Redis>(REDIS_CLIENT);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
    ({ unitId } = await insertUnit(ctx.dataSource));
    await insertAllotment(ctx.dataSource, unitId, "2027-04-01", 2);
    await insertAllotment(ctx.dataSource, unitId, "2027-04-02", 2);
  });

  async function createHold(quantity = 1, endDate = "2027-04-03"): Promise<string> {
    const response = await request(ctx.app.getHttpServer())
      .post("/holds")
      .send({ unitId, startDate: "2027-04-01", endDate, quantity })
      .expect(201);
    return response.body.id;
  }

  function makePastDue(reservationId: string): Promise<unknown> {
    return ctx.dataSource.query(
      "UPDATE reservations SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [reservationId],
    );
  }

  async function counters(): Promise<{ held: number; booked: number }[]> {
    return ctx.dataSource.query("SELECT held, booked FROM allotments ORDER BY date");
  }

  it("writes a Redis key with the hold TTL after a hold commits", async () => {
    const id = await createHold();
    const ttl = await redis.ttl(`hold:${id}`);
    expect(ttl).toBeGreaterThan(890);
    expect(ttl).toBeLessThanOrEqual(900);
  });

  it("still creates the hold when Redis fails", async () => {
    const spy = jest.spyOn(redis, "set").mockRejectedValue(new Error("redis is down"));
    try {
      const id = await createHold();
      await request(ctx.app.getHttpServer()).get(`/reservations/${id}`).expect(200);
    } finally {
      spy.mockRestore();
    }
  });

  it("expires a past-due hold and returns its capacity", async () => {
    const id = await createHold(2);
    expect(await counters()).toEqual([
      { held: 2, booked: 0 },
      { held: 2, booked: 0 },
    ]);
    await makePastDue(id);

    expect(await sweeper.sweepOnce()).toBe(1);

    const response = await request(ctx.app.getHttpServer()).get(`/reservations/${id}`).expect(200);
    expect(response.body.status).toBe("expired");
    expect(response.body.expiresAt).toBeNull();
    expect(await counters()).toEqual([
      { held: 0, booked: 0 },
      { held: 0, booked: 0 },
    ]);
    expect(await redis.exists(`hold:${id}`)).toBe(0);
  });

  it("makes the returned capacity available to a new hold", async () => {
    const id = await createHold(2);
    await request(ctx.app.getHttpServer())
      .post("/holds")
      .send({ unitId, startDate: "2027-04-01", endDate: "2027-04-02", quantity: 1 })
      .expect(409);
    await makePastDue(id);
    await sweeper.sweepOnce();
    await createHold(2);
  });

  it("leaves holds that are not past due alone", async () => {
    const id = await createHold();
    expect(await sweeper.sweepOnce()).toBe(0);
    const response = await request(ctx.app.getHttpServer()).get(`/reservations/${id}`).expect(200);
    expect(response.body.status).toBe("held");
    expect(await counters()).toEqual([
      { held: 1, booked: 0 },
      { held: 1, booked: 0 },
    ]);
  });

  it("never expires a confirmed reservation, even with an old expires_at", async () => {
    const id = await createHold();
    await ctx.dataSource.query(
      "UPDATE allotments SET held = 0, booked = 1 WHERE date >= '2027-04-01' AND date < '2027-04-03'",
    );
    await ctx.dataSource.query(
      "UPDATE reservations SET status = 'confirmed', expires_at = now() - interval '1 hour' WHERE id = $1",
      [id],
    );
    expect(await sweeper.sweepOnce()).toBe(0);
    const [row] = await ctx.dataSource.query("SELECT status FROM reservations WHERE id = $1", [id]);
    expect(row.status).toBe("confirmed");
    expect(await counters()).toEqual([
      { held: 0, booked: 1 },
      { held: 0, booked: 1 },
    ]);
  });

  it("is safe to run twice and when sweeps overlap", async () => {
    const first = await createHold();
    const second = await createHold(1, "2027-04-02");
    await makePastDue(first);
    await makePastDue(second);

    const results = await Promise.all([sweeper.sweepOnce(), sweeper.sweepOnce()]);
    expect(results[0] + results[1]).toBe(2);
    expect(await sweeper.sweepOnce()).toBe(0);
    expect(await counters()).toEqual([
      { held: 0, booked: 0 },
      { held: 0, booked: 0 },
    ]);
  });
});
