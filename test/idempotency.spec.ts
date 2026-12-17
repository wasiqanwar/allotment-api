import request from "supertest";
import {
  createTestContext,
  insertAllotment,
  insertUnit,
  truncateAll,
  TestContext,
} from "./helpers";

const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

describe("idempotent confirm and release", () => {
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
    await insertAllotment(ctx.dataSource, unitId, "2027-05-01", 3);
    await insertAllotment(ctx.dataSource, unitId, "2027-05-02", 3);
  });

  const http = () => request(ctx.app.getHttpServer());

  async function createHold(quantity = 2): Promise<string> {
    const response = await http()
      .post("/holds")
      .send({ unitId, startDate: "2027-05-01", endDate: "2027-05-03", quantity })
      .expect(201);
    return response.body.id;
  }

  async function counters(): Promise<{ held: number; booked: number }[]> {
    return ctx.dataSource.query("SELECT held, booked FROM allotments ORDER BY date");
  }

  function makePastDue(reservationId: string): Promise<unknown> {
    return ctx.dataSource.query(
      "UPDATE reservations SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [reservationId],
    );
  }

  describe("POST /holds/:id/confirm", () => {
    it("confirms a live hold and moves held to booked", async () => {
      const id = await createHold();
      const response = await http()
        .post(`/holds/${id}/confirm`)
        .set("Idempotency-Key", "confirm-1")
        .send({ customerRef: "guest-2002" })
        .expect(200);
      expect(response.headers["idempotent-replayed"]).toBeUndefined();
      expect(response.body).toMatchObject({ id, status: "confirmed", expiresAt: null, customerRef: "guest-2002" });
      expect(await counters()).toEqual([
        { held: 0, booked: 2 },
        { held: 0, booked: 2 },
      ]);
    });

    it("replays the same response for a repeat with the same key", async () => {
      const id = await createHold();
      const first = await http()
        .post(`/holds/${id}/confirm`)
        .set("Idempotency-Key", "confirm-1")
        .send({})
        .expect(200);
      const second = await http()
        .post(`/holds/${id}/confirm`)
        .set("Idempotency-Key", "confirm-1")
        .send({})
        .expect(200);
      expect(second.headers["idempotent-replayed"]).toBe("true");
      expect(second.body).toEqual(first.body);
      expect(await counters()).toEqual([
        { held: 0, booked: 2 },
        { held: 0, booked: 2 },
      ]);
    });

    it("runs once when the same key arrives at the same time", async () => {
      const id = await createHold();
      const responses = await Promise.all(
        [1, 2, 3].map(() =>
          http().post(`/holds/${id}/confirm`).set("Idempotency-Key", "confirm-race").send({}),
        ),
      );
      const statuses = responses.map((response) => response.status);
      expect(statuses.filter((status) => status === 200).length).toBeGreaterThanOrEqual(1);
      for (const status of statuses) {
        expect([200, 409]).toContain(status);
      }
      expect(await counters()).toEqual([
        { held: 0, booked: 2 },
        { held: 0, booked: 2 },
      ]);
    });

    it("returns 422 when the key is reused with a different body", async () => {
      const id = await createHold();
      await http()
        .post(`/holds/${id}/confirm`)
        .set("Idempotency-Key", "confirm-1")
        .send({ customerRef: "guest-2002" })
        .expect(200);
      await http()
        .post(`/holds/${id}/confirm`)
        .set("Idempotency-Key", "confirm-1")
        .send({ customerRef: "guest-3003" })
        .expect(422);
    });

    it("returns 422 when the key is reused for a different hold", async () => {
      const first = await createHold(1);
      const second = await createHold(1);
      await http().post(`/holds/${first}/confirm`).set("Idempotency-Key", "shared").send({}).expect(200);
      await http().post(`/holds/${second}/confirm`).set("Idempotency-Key", "shared").send({}).expect(422);
    });

    it("returns 400 when the Idempotency-Key is missing or blank", async () => {
      const id = await createHold();
      await http().post(`/holds/${id}/confirm`).send({}).expect(400);
      await http().post(`/holds/${id}/confirm`).set("Idempotency-Key", "   ").send({}).expect(400);
      expect(await counters()).toEqual([
        { held: 2, booked: 0 },
        { held: 2, booked: 0 },
      ]);
    });

    it("returns 409 after expiry, returns the capacity, and replays that answer", async () => {
      const id = await createHold();
      await makePastDue(id);
      const first = await http()
        .post(`/holds/${id}/confirm`)
        .set("Idempotency-Key", "late-1")
        .send({})
        .expect(409);
      expect(first.body.message).toContain("expired");
      const state = await http().get(`/reservations/${id}`).expect(200);
      expect(state.body.status).toBe("expired");
      expect(await counters()).toEqual([
        { held: 0, booked: 0 },
        { held: 0, booked: 0 },
      ]);
      const replay = await http()
        .post(`/holds/${id}/confirm`)
        .set("Idempotency-Key", "late-1")
        .send({})
        .expect(409);
      expect(replay.headers["idempotent-replayed"]).toBe("true");
      expect(replay.body.message).toBe(first.body.message);
    });

    it("returns 409 for a hold that was released, and 404 for an unknown hold", async () => {
      const id = await createHold();
      await http().post(`/holds/${id}/release`).set("Idempotency-Key", "r-1").send().expect(200);
      await http().post(`/holds/${id}/confirm`).set("Idempotency-Key", "c-1").send({}).expect(409);
      await http().post(`/holds/${UNKNOWN_ID}/confirm`).set("Idempotency-Key", "c-2").send({}).expect(404);
      await http().post("/holds/not-a-uuid/confirm").set("Idempotency-Key", "c-3").send({}).expect(400);
    });

    it("returns 409 for a second confirm with a new key", async () => {
      const id = await createHold();
      await http().post(`/holds/${id}/confirm`).set("Idempotency-Key", "c-1").send({}).expect(200);
      await http().post(`/holds/${id}/confirm`).set("Idempotency-Key", "c-2").send({}).expect(409);
      expect(await counters()).toEqual([
        { held: 0, booked: 2 },
        { held: 0, booked: 2 },
      ]);
    });
  });

  describe("POST /holds/:id/release", () => {
    it("returns the held capacity", async () => {
      const id = await createHold();
      expect(await counters()).toEqual([
        { held: 2, booked: 0 },
        { held: 2, booked: 0 },
      ]);
      const response = await http()
        .post(`/holds/${id}/release`)
        .set("Idempotency-Key", "release-1")
        .send()
        .expect(200);
      expect(response.body).toMatchObject({ id, status: "released", expiresAt: null });
      expect(await counters()).toEqual([
        { held: 0, booked: 0 },
        { held: 0, booked: 0 },
      ]);
      await createHold(3);
    });

    it("replays a repeat with the same key and accepts a new key harmlessly", async () => {
      const id = await createHold();
      const first = await http().post(`/holds/${id}/release`).set("Idempotency-Key", "rel-1").send().expect(200);
      const replay = await http().post(`/holds/${id}/release`).set("Idempotency-Key", "rel-1").send().expect(200);
      expect(replay.headers["idempotent-replayed"]).toBe("true");
      expect(replay.body).toEqual(first.body);
      const again = await http().post(`/holds/${id}/release`).set("Idempotency-Key", "rel-2").send().expect(200);
      expect(again.body.status).toBe("released");
      expect(await counters()).toEqual([
        { held: 0, booked: 0 },
        { held: 0, booked: 0 },
      ]);
    });

    it("requires an Idempotency-Key", async () => {
      const id = await createHold();
      await http().post(`/holds/${id}/release`).send().expect(400);
    });

    it("returns 409 for a confirmed reservation and 404 for an unknown one", async () => {
      const id = await createHold();
      await http().post(`/holds/${id}/confirm`).set("Idempotency-Key", "c-1").send({}).expect(200);
      await http().post(`/holds/${id}/release`).set("Idempotency-Key", "r-1").send().expect(409);
      await http().post(`/holds/${UNKNOWN_ID}/release`).set("Idempotency-Key", "r-2").send().expect(404);
      expect(await counters()).toEqual([
        { held: 0, booked: 2 },
        { held: 0, booked: 2 },
      ]);
    });
  });

  it("lets a key be reused once its stored response has expired", async () => {
    const id = await createHold();
    await http().post(`/holds/${id}/release`).set("Idempotency-Key", "old").send().expect(200);
    await ctx.dataSource.query("UPDATE idempotency_keys SET expires_at = now() - interval '1 minute'");
    const response = await http().post(`/holds/${id}/release`).set("Idempotency-Key", "old").send().expect(200);
    expect(response.headers["idempotent-replayed"]).toBeUndefined();
  });
});
