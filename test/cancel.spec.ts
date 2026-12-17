import request from "supertest";
import { ExpiryService } from "../src/expiry/expiry.service";
import {
  createTestContext,
  insertAllotment,
  insertUnit,
  truncateAll,
  TestContext,
} from "./helpers";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

describe("idempotent hold creation, cancel, and reservation list", () => {
  let ctx: TestContext;
  let venueId: string;
  let unitId: string;

  beforeAll(async () => {
    ctx = await createTestContext();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  beforeEach(async () => {
    await truncateAll(ctx.dataSource);
    ({ venueId, unitId } = await insertUnit(ctx.dataSource));
    await insertAllotment(ctx.dataSource, unitId, "2027-06-01", 3);
    await insertAllotment(ctx.dataSource, unitId, "2027-06-02", 3);
  });

  const http = () => request(ctx.app.getHttpServer());

  function holdBody(quantity = 2) {
    return { unitId, startDate: "2027-06-01", endDate: "2027-06-03", quantity };
  }

  async function createHold(quantity = 2): Promise<string> {
    const response = await http().post("/holds").send(holdBody(quantity)).expect(201);
    return response.body.id;
  }

  async function confirm(id: string, key: string): Promise<void> {
    await http().post("/holds/" + id + "/confirm").set("Idempotency-Key", key).send({}).expect(200);
  }

  async function counters(): Promise<{ held: number; booked: number }[]> {
    return ctx.dataSource.query("SELECT held, booked FROM allotments ORDER BY date");
  }

  async function reservationCount(): Promise<number> {
    const [row] = await ctx.dataSource.query("SELECT count(*)::int AS n FROM reservations");
    return row.n;
  }

  describe("POST /holds with an optional Idempotency-Key", () => {
    it("still works without a key and stores nothing", async () => {
      await createHold();
      const [row] = await ctx.dataSource.query("SELECT count(*)::int AS n FROM idempotency_keys");
      expect(row.n).toBe(0);
    });

    it("returns the same hold for a retry with the same key and holds capacity once", async () => {
      const first = await http().post("/holds").set("Idempotency-Key", "hold-1").send(holdBody()).expect(201);
      expect(first.headers["idempotent-replayed"]).toBeUndefined();
      const retry = await http().post("/holds").set("Idempotency-Key", "hold-1").send(holdBody()).expect(201);
      expect(retry.headers["idempotent-replayed"]).toBe("true");
      expect(retry.body).toEqual(first.body);
      expect(await reservationCount()).toBe(1);
      expect(await counters()).toEqual([
        { held: 2, booked: 0 },
        { held: 2, booked: 0 },
      ]);
    });

    it("creates one hold when the same key arrives at the same time", async () => {
      const responses = await Promise.all(
        [1, 2, 3].map(() => http().post("/holds").set("Idempotency-Key", "hold-race").send(holdBody())),
      );
      for (const response of responses) {
        expect([201, 409]).toContain(response.status);
      }
      expect(responses.some((response) => response.status === 201)).toBe(true);
      expect(await reservationCount()).toBe(1);
      expect(await counters()).toEqual([
        { held: 2, booked: 0 },
        { held: 2, booked: 0 },
      ]);
    });

    it("returns 422 when the key is reused with a different body", async () => {
      await http().post("/holds").set("Idempotency-Key", "hold-1").send(holdBody(1)).expect(201);
      await http().post("/holds").set("Idempotency-Key", "hold-1").send(holdBody(2)).expect(422);
      expect(await reservationCount()).toBe(1);
    });

    it("returns 400 for a blank key", async () => {
      await http().post("/holds").set("Idempotency-Key", "   ").send(holdBody()).expect(400);
      expect(await reservationCount()).toBe(0);
    });

    it("replays a stored 409 when the retried hold had no capacity", async () => {
      await createHold(3);
      const first = await http().post("/holds").set("Idempotency-Key", "hold-full").send(holdBody(1)).expect(409);
      const retry = await http().post("/holds").set("Idempotency-Key", "hold-full").send(holdBody(1)).expect(409);
      expect(retry.headers["idempotent-replayed"]).toBe("true");
      expect(retry.body.message).toBe(first.body.message);
    });

    it("keeps hold keys apart from confirm keys with the same value", async () => {
      const created = await http().post("/holds").set("Idempotency-Key", "same").send(holdBody()).expect(201);
      await confirm(created.body.id, "same");
    });
  });

  describe("POST /reservations/:id/cancel", () => {
    it("cancels a confirmed reservation and returns its booked capacity", async () => {
      const id = await createHold();
      await confirm(id, "c-1");
      expect(await counters()).toEqual([
        { held: 0, booked: 2 },
        { held: 0, booked: 2 },
      ]);
      const response = await http()
        .post("/reservations/" + id + "/cancel")
        .set("Idempotency-Key", "cancel-1")
        .send()
        .expect(200);
      expect(response.body).toMatchObject({ id, status: "cancelled", expiresAt: null });
      expect(await counters()).toEqual([
        { held: 0, booked: 0 },
        { held: 0, booked: 0 },
      ]);
      await createHold(3);
    });

    it("replays a repeat with the same key and returns capacity only once", async () => {
      const id = await createHold();
      await confirm(id, "c-1");
      const first = await http().post("/reservations/" + id + "/cancel").set("Idempotency-Key", "cancel-1").send().expect(200);
      const replay = await http().post("/reservations/" + id + "/cancel").set("Idempotency-Key", "cancel-1").send().expect(200);
      expect(replay.headers["idempotent-replayed"]).toBe("true");
      expect(replay.body).toEqual(first.body);
      const again = await http().post("/reservations/" + id + "/cancel").set("Idempotency-Key", "cancel-2").send().expect(200);
      expect(again.body.status).toBe("cancelled");
      expect(await counters()).toEqual([
        { held: 0, booked: 0 },
        { held: 0, booked: 0 },
      ]);
    });

    it("returns capacity once when two cancels with different keys race", async () => {
      const id = await createHold();
      await confirm(id, "c-1");
      const responses = await Promise.all(
        ["x-1", "x-2", "x-3"].map((key) =>
          http().post("/reservations/" + id + "/cancel").set("Idempotency-Key", key).send(),
        ),
      );
      expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
      expect(await counters()).toEqual([
        { held: 0, booked: 0 },
        { held: 0, booked: 0 },
      ]);
    });

    it("requires an Idempotency-Key", async () => {
      const id = await createHold();
      await confirm(id, "c-1");
      await http().post("/reservations/" + id + "/cancel").send().expect(400);
      const state = await http().get("/reservations/" + id).expect(200);
      expect(state.body.status).toBe("confirmed");
    });

    it("returns 409 for a hold that is not confirmed, and leaves it alone", async () => {
      const held = await createHold(1);
      const response = await http().post("/reservations/" + held + "/cancel").set("Idempotency-Key", "k-1").send().expect(409);
      expect(response.body.message).toContain("held");
      await http().post("/holds/" + held + "/release").set("Idempotency-Key", "r-1").send().expect(200);
      await http().post("/reservations/" + held + "/cancel").set("Idempotency-Key", "k-2").send().expect(409);
      expect(await counters()).toEqual([
        { held: 0, booked: 0 },
        { held: 0, booked: 0 },
      ]);
    });

    it("returns 404 for an unknown reservation and 400 for a bad id", async () => {
      await http().post("/reservations/" + UNKNOWN_ID + "/cancel").set("Idempotency-Key", "k-1").send().expect(404);
      await http().post("/reservations/not-a-uuid/cancel").set("Idempotency-Key", "k-2").send().expect(400);
    });
  });

  describe("GET /venues/:venueId/reservations", () => {
    it("lists the venue reservations, newest first, and filters by status", async () => {
      const other = await insertUnit(ctx.dataSource, { venue: "Other Venue", unit: "Other Unit" });
      await insertAllotment(ctx.dataSource, other.unitId, "2027-06-01", 3);
      await http()
        .post("/holds")
        .send({ unitId: other.unitId, startDate: "2027-06-01", endDate: "2027-06-02", quantity: 1 })
        .expect(201);

      const a = await createHold(1);
      const b = await createHold(1);
      await confirm(b, "c-b");
      await ctx.dataSource.query(
        "UPDATE reservations SET created_at = created_at - interval '1 minute' WHERE id = $1",
        [a],
      );

      const all = await http().get("/venues/" + venueId + "/reservations").expect(200);
      expect(all.body.map((item: { id: string }) => item.id)).toEqual([b, a]);
      expect(all.body[0]).toMatchObject({ id: b, unitId, status: "confirmed", quantity: 1 });
      expect(all.body[0].unitName).toBe("Test Unit");
      expect(all.body[0].startDate).toBe("2027-06-01");

      const confirmed = await http().get("/venues/" + venueId + "/reservations?status=confirmed").expect(200);
      expect(confirmed.body.map((item: { id: string }) => item.id)).toEqual([b]);
      const held = await http().get("/venues/" + venueId + "/reservations?status=held").expect(200);
      expect(held.body.map((item: { id: string }) => item.id)).toEqual([a]);
      const cancelled = await http().get("/venues/" + venueId + "/reservations?status=cancelled").expect(200);
      expect(cancelled.body).toEqual([]);
    });

    it("returns 400 for an unknown status and 404 for an unknown venue", async () => {
      await http().get("/venues/" + venueId + "/reservations?status=pending").expect(400);
      await http().get("/venues/" + UNKNOWN_ID + "/reservations").expect(404);
      await http().get("/venues/not-a-uuid/reservations").expect(400);
    });
  });

  describe("idempotency key cleanup in the sweeper", () => {
    it("deletes expired keys and keeps live ones", async () => {
      const id = await createHold();
      await http().post("/holds/" + id + "/release").set("Idempotency-Key", "old").send().expect(200);
      await http().post("/holds/" + id + "/release").set("Idempotency-Key", "live").send().expect(200);
      await ctx.dataSource.query("UPDATE idempotency_keys SET expires_at = now() - interval '1 minute' WHERE key = 'old'");

      await ctx.app.get(ExpiryService).sweepOnce();

      const rows = await ctx.dataSource.query("SELECT key FROM idempotency_keys ORDER BY key");
      expect(rows).toEqual([{ key: "live" }]);
    });
  });
});
