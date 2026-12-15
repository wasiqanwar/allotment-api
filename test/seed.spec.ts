import { expectedSeedCounts, seed } from "../src/scripts/seed";
import { createTestContext, truncateAll, TestContext } from "./helpers";

const START_DATE = "2027-01-04";

describe("seed", () => {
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

  it("creates three venues, their units, and 60 days of allotments", async () => {
    const result = await seed(ctx.dataSource, { startDate: START_DATE });
    expect(result).toEqual(expectedSeedCounts(60));
    expect(result.venues).toBe(3);
    const [range] = await ctx.dataSource.query(
      "SELECT min(date)::text AS first, max(date)::text AS last FROM allotments",
    );
    expect(range).toEqual({ first: "2027-01-04", last: "2027-03-04" });
  });

  it("gives the same row counts when run twice", async () => {
    const first = await seed(ctx.dataSource, { startDate: START_DATE });
    const second = await seed(ctx.dataSource, { startDate: START_DATE });
    expect(second).toEqual(first);
  });

  it("does not reset held or booked counts on a second run", async () => {
    await seed(ctx.dataSource, { startDate: START_DATE });
    await ctx.dataSource.query(
      "UPDATE allotments SET held = 1, booked = 1 WHERE date = '2027-01-04'",
    );
    await seed(ctx.dataSource, { startDate: START_DATE });
    const [row] = await ctx.dataSource.query(
      "SELECT count(*)::int AS n FROM allotments WHERE held = 1 AND booked = 1",
    );
    expect(row.n).toBe(expectedSeedCounts(60).units);
  });

  it("rejects invalid options", async () => {
    await expect(seed(ctx.dataSource, { days: 0 })).rejects.toThrow("Seed days");
    await expect(seed(ctx.dataSource, { startDate: "2027-02-30" })).rejects.toThrow(
      "start date",
    );
  });
});
