import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  booksCsv,
  booksSummary,
  createLead,
  jobCosting,
  payCommission,
  recordCost,
  recordPayment,
  voidCost,
  type Database,
} from "../src/index.js";

const TODAY = "2027-03-10";
let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobId: string;

// A quote option as the pricing engine stores it; only the numbers matter here.
const option = {
  key: "vista",
  label: "Vista",
  materialCents: 800_000,
  taxCents: 70_000,
  deliveryCents: 10_000,
  laborCents: 600_000,
  dumpCents: 40_000,
  projectManagementCents: 25_000,
  commissionCents: 240_000,
  overrideCents: 72_000,
  priceCents: 2_400_000,
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  ({ jobId } = await db.withTenant(a.tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Pat <Rivera>" },
      property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
      salesRepId: a.ownerId,
    }),
  ));
  await db.platform(async (tx) => {
    const m = await tx.one<{ id: string }>(
      `INSERT INTO roof_measurements (tenant_id, division, job_id, squares, pitch) VALUES ($1, 'roofing', $2, 28, '7/12') RETURNING id`,
      [a.tenantId, jobId],
    );
    const pl = await tx.one<{ id: string }>(
      `INSERT INTO price_lists (tenant_id, division, supplier_id, name, effective_from, effective_to)
       SELECT $1, 'roofing', s.id, 'Test', '2027-01-01', '2027-12-31' FROM suppliers s WHERE s.tenant_id = $1 LIMIT 1
       RETURNING id`,
      [a.tenantId],
    );
    if (pl === null) {
      const s = await tx.one<{ id: string }>(
        "INSERT INTO suppliers (tenant_id, division, name) VALUES ($1, 'roofing', 'ABC Supply') RETURNING id",
        [a.tenantId],
      );
      const p2 = await tx.one<{ id: string }>(
        `INSERT INTO price_lists (tenant_id, division, supplier_id, name, effective_from, effective_to)
         VALUES ($1, 'roofing', $2, 'Test', '2027-01-01', '2027-12-31') RETURNING id`,
        [a.tenantId, s?.id],
      );
      await tx.query(
        `INSERT INTO quotes (tenant_id, division, job_id, measurement_id, price_list_id, settings, options)
         VALUES ($1, 'roofing', $2, $3, $4, '{}', $5)`,
        [a.tenantId, jobId, m?.id, p2?.id, JSON.stringify([option])],
      );
    }
    await tx.query(
      `UPDATE jobs SET stage = 'complete', job_number = 1001, price_cents = 2400000, selected_option_key = 'vista',
              contract_signed_on = '2027-02-01' WHERE id = $1`,
      [jobId],
    );
    await tx.query(
      "INSERT INTO stage_events (tenant_id, division, job_id, from_stage, to_stage, at) VALUES ($1, 'roofing', $2, 'presented', 'sold', '2027-02-01 18:00+00')",
      [a.tenantId, jobId],
    );
  });
});
afterAll(async () => drop());

describe("books", () => {
  it("uses the sale's plan until real costs are entered", async () => {
    const c = await db.withTenant(a.tenantId, (tx) => jobCosting(tx, jobId));
    expect(c?.lines.find((l) => l.category === "materials")).toMatchObject({
      estimatedCents: 870_000,
      actualCents: 870_000,
      usingEstimate: true,
    });
    expect(c?.estimatedCostCents).toBe(870_000 + 600_000 + 40_000 + 10_000 + 25_000 + 240_000 + 72_000);
    expect(c?.estimatedProfitCents).toBe(2_400_000 - 1_857_000);
  });

  it("switches each line to what was really spent, and voided costs drop out", async () => {
    const add = (category: string, amount: string) =>
      db.withTenant(a.tenantId, (tx) =>
        recordCost(tx, { jobId, category, vendor: "ABC", note: "", amount, spentOn: "2027-03-01" }, { today: TODAY }),
      );
    expect(await add("labor", "abc")).toEqual(["Enter the amount, like 4,250.00."]);
    expect(await add("materials", "9,100")).toEqual([]);
    expect(await add("materials", "500")).toEqual([]);
    const c = await db.withTenant(a.tenantId, (tx) => jobCosting(tx, jobId));
    expect(c?.lines.find((l) => l.category === "materials")).toMatchObject({
      actualCents: 960_000,
      usingEstimate: false,
    });
    const small = c?.entries.find((e) => e.amountCents === 50_000);
    await db.withTenant(a.tenantId, (tx) => voidCost(tx, { jobId, costId: small?.id ?? "", actorUserId: a.ownerId }));
    const after = await db.withTenant(a.tenantId, (tx) => jobCosting(tx, jobId));
    expect(after?.lines.find((l) => l.category === "materials")?.actualCents).toBe(910_000);
    expect(after?.actualProfitCents).toBe(2_400_000 - (1_857_000 - 870_000 + 910_000));
  });

  it("totals the year, tracks commission owed, and keeps companies apart", async () => {
    await db.withTenant(a.tenantId, (tx) =>
      recordPayment(
        tx,
        { jobId, kind: "deposit", method: "check", amount: "7,200", receivedOn: "2027-02-02", reference: "" },
        { today: TODAY },
      ),
    );
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        payCommission(tx, { jobId, amount: "1,000", paidOn: "2027-03-05" }, { today: TODAY }),
      ),
    ).toEqual([]);
    const s = await db.withTenant(a.tenantId, (tx) => booksSummary(tx, { from: "2027-01-01", to: "2027-12-31" }));
    expect(s).toMatchObject({
      jobs: 1,
      revenueCents: 2_400_000,
      collectedCents: 720_000,
      outstandingCents: 1_680_000,
      commissionOwedCents: 140_000,
    });
    expect(
      (await db.withTenant(a.tenantId, (tx) => booksSummary(tx, { from: "2026-01-01", to: "2026-12-31" }))).jobs,
    ).toBe(0);
    expect(
      (await db.withTenant(b.tenantId, (tx) => booksSummary(tx, { from: "2027-01-01", to: "2027-12-31" }))).jobs,
    ).toBe(0);
    const csv = booksCsv(s);
    expect(csv.split("\n")[1]).toContain("1001,Pat <Rivera>,complete,2027-02-01");
    expect(
      booksCsv({ ...s, rows: [{ ...(s.rows[0] as NonNullable<(typeof s.rows)[0]>), customerName: "=HYPERLINK(1)" }] }),
    ).toContain("'=HYPERLINK(1)");
  });
});
