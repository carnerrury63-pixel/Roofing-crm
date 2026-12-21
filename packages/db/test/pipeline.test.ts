import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { createLead, getJob, jobHistory, listPipeline, recordStageChange, type Database } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

const lead = (name: string, street: string, track: "retail" | "insurance" = "retail") => ({
  customer: { name },
  property: { street, city: "Sampleville", state: "TN", zip: "37000" },
  track,
  isDemo: true,
});

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

describe("pipeline", () => {
  it("lists only this contractor's jobs, and searches name, street and city", async () => {
    await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("Pat Rivera", "12 Oak St")));
    await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("Lee Chen", "9 Elm Ave", "insurance")));
    await db.withTenant(b.tenantId, (tx) => createLead(tx, lead("Other Company Customer", "1 Main St")));

    const all = await db.withTenant(a.tenantId, (tx) => listPipeline(tx));
    expect(all.map((j) => j.customerName).sort()).toEqual(["Lee Chen", "Pat Rivera"]);
    const byStreet = await db.withTenant(a.tenantId, (tx) => listPipeline(tx, { search: "oak" }));
    expect(byStreet.map((j) => j.customerName)).toEqual(["Pat Rivera"]);
    const insurance = await db.withTenant(a.tenantId, (tx) => listPipeline(tx, { track: "insurance" }));
    expect(insurance.map((j) => j.customerName)).toEqual(["Lee Chen"]);
    const wildcard = await db.withTenant(a.tenantId, (tx) => listPipeline(tx, { search: "%" }));
    expect(wildcard).toEqual([]);
  });

  it("limits a salesperson to their own jobs", async () => {
    await db.withTenant(a.tenantId, (tx) =>
      createLead(tx, { ...lead("Owner Lead", "5 Pine Rd"), salesRepId: a.ownerId }),
    );
    const mine = await db.withTenant(a.tenantId, (tx) => listPipeline(tx, { onlyRepId: a.ownerId }));
    expect(mine.map((j) => [j.customerName, j.salesRepName])).toEqual([["Owner Lead", "Ann Owner"]]);
  });

  it("shows a job and its history, and never another contractor's job", async () => {
    const { jobId } = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("History Person", "7 Ash Ct")));
    await db.withTenant(a.tenantId, (tx) =>
      recordStageChange(tx, { jobId, from: "lead", to: "needs_measurement", actorUserId: a.ownerId }),
    );
    const job = await db.withTenant(a.tenantId, (tx) => getJob(tx, jobId));
    expect(job).toMatchObject({ customerName: "History Person", stage: "needs_measurement", zip: "37000" });
    const history = await db.withTenant(a.tenantId, (tx) => jobHistory(tx, jobId));
    expect(history.map((e) => [e.from, e.to, e.actorName])).toEqual([
      ["lead", "needs_measurement", "Ann Owner"],
      [null, "lead", null],
    ]);
    expect(await db.withTenant(b.tenantId, (tx) => getJob(tx, jobId))).toBeNull();
    expect(await db.withTenant(b.tenantId, (tx) => jobHistory(tx, jobId))).toEqual([]);
  });
});
