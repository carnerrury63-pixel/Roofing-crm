import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { createLead, recordStageChange, type Database } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

const lead = {
  customer: { name: "Sample Homeowner", email: "Home@Owner.example" },
  property: { street: "100 Example Ln", city: "Sampleville", state: "tn", zip: "37000" },
  track: "retail" as const,
  isDemo: true,
};

const PATH = ["needs_measurement", "measured", "presented", "sold"];

async function sell(tenantId: string, jobId: string) {
  let from = "lead";
  let number: number | null = null;
  for (const to of PATH) {
    ({ jobNumber: number } = await db.withTenant(tenantId, (tx) => recordStageChange(tx, { jobId, from, to })));
    from = to;
  }
  return number;
}

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});

afterAll(async () => drop());

describe("jobs", () => {
  it("a new lead has no job number and a recorded first stage", async () => {
    const { jobId } = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead));
    const row = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ stage: string; job_number: number | null; email: string }>(
        "SELECT j.stage, j.job_number, c.email FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = $1",
        [jobId],
      ),
    );
    expect(row).toEqual({ stage: "lead", job_number: null, email: "home@owner.example" });
  });

  it("gets its number at Sold, 1001 up, separately per contractor", async () => {
    const one = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead));
    const two = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead));
    const other = await db.withTenant(b.tenantId, (tx) => createLead(tx, lead));
    expect(await sell(a.tenantId, one.jobId)).toBe(1001);
    expect(await sell(a.tenantId, two.jobId)).toBe(1002);
    expect(await sell(b.tenantId, other.jobId)).toBe(1001);
    const history = await db.withTenant(a.tenantId, (tx) =>
      tx.query<{ to_stage: string }>("SELECT to_stage FROM stage_events WHERE job_id = $1 ORDER BY id", [one.jobId]),
    );
    expect(history.map((h) => h.to_stage)).toEqual(["lead", ...PATH]);
  });

  it("refuses a move when someone else already moved the job", async () => {
    const { jobId } = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead));
    await db.withTenant(a.tenantId, (tx) => recordStageChange(tx, { jobId, from: "lead", to: "needs_measurement" }));
    await expect(
      db.withTenant(a.tenantId, (tx) => recordStageChange(tx, { jobId, from: "lead", to: "needs_measurement" })),
    ).rejects.toThrow(/Someone else just moved this job/);
  });

  it("the database refuses a sold job without a number, or a lead with one", async () => {
    const { jobId } = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead));
    await expect(
      db.withTenant(a.tenantId, (tx) => tx.query("UPDATE jobs SET stage = 'sold' WHERE id = $1", [jobId])),
    ).rejects.toThrow(/check constraint/);
    await expect(
      db.withTenant(a.tenantId, (tx) => tx.query("UPDATE jobs SET job_number = 5000 WHERE id = $1", [jobId])),
    ).rejects.toThrow(/check constraint/);
  });

  it("history can't be edited, and another contractor can't see the jobs", async () => {
    await expect(db.withTenant(a.tenantId, (tx) => tx.query("DELETE FROM stage_events"))).rejects.toThrow(
      /permission denied/,
    );
    const seenByB = await db.withTenant(b.tenantId, (tx) => tx.query<{ n: string }>("SELECT count(*) AS n FROM jobs"));
    expect(Number(seenByB[0]?.n)).toBe(1);
  });
});
