// Monthly sales goals and the progress shown on Home.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { getSalesGoals, goalProgress, saveSalesGoals, type Database } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

const inA = <T>(fn: Parameters<Database["withTenant"]>[1]) => db.withTenant(a.tenantId, fn) as Promise<T>;

describe("sales goals", () => {
  it("saves a company goal and a goal per salesperson, and blank removes one", async () => {
    expect(
      await inA(async (tx) =>
        saveSalesGoals(tx, { companyCents: 25_000_000, reps: { [a.ownerId]: 6_000_000 } }, a.ownerId),
      ),
    ).toEqual([]);
    expect(await inA(async (tx) => getSalesGoals(tx))).toEqual({
      companyCents: 25_000_000,
      reps: { [a.ownerId]: 6_000_000 },
    });
    await inA(async (tx) => saveSalesGoals(tx, { companyCents: 30_000_000, reps: { [a.ownerId]: null } }, a.ownerId));
    expect(await inA(async (tx) => getSalesGoals(tx))).toEqual({ companyCents: 30_000_000, reps: {} });
  });

  it("refuses bad amounts and people who don't sell for the company", async () => {
    expect(await inA(async (tx) => saveSalesGoals(tx, { companyCents: -5, reps: {} }, a.ownerId))).toHaveLength(1);
    expect(
      await inA(async (tx) => saveSalesGoals(tx, { companyCents: null, reps: { [b.ownerId]: 100 } }, a.ownerId)),
    ).toEqual(["A goal was set for someone who doesn't sell in this division."]);
  });

  it("keeps each company's goals to itself", async () => {
    expect(await db.withTenant(b.tenantId, (tx) => getSalesGoals(tx))).toEqual({ companyCents: null, reps: {} });
  });

  it("works out progress and month-end pace", () => {
    // $100k sold by the 10th of a 30-day month: on pace for $300k.
    expect(goalProgress(10_000_000, 25_000_000, "2027-06-10")).toEqual({
      percent: 40,
      paceCents: 30_000_000,
      onPace: true,
      leftCents: 15_000_000,
      daysLeft: 20,
    });
    expect(goalProgress(5_000_000, 25_000_000, "2027-02-14").onPace).toBe(false);
  });
});
