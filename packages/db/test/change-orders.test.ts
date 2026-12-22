import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addChangeOrder,
  addMeasurement,
  booksSummary,
  buildQuote,
  checkMeasurement,
  createLead,
  dashboardSummary,
  freezeCommission,
  payCommission,
  saveCommissionPlan,
  jobCosting,
  listChangeOrders,
  loadSampleCatalog,
  parseMeasurementForm,
  recordStageChange,
  saveSelection,
  voidChangeOrder,
  type Database,
} from "../src/index.js";

const CSV = readFileSync(path.join(import.meta.dirname, "../../../data/sample-price-list.csv"), "utf8");
const TODAY = "2026-12-21";
let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

async function soldJob() {
  return db.withTenant(a.tenantId, async (tx) => {
    const { jobId } = await createLead(tx, {
      customer: { name: "Change Test" },
      property: { street: "5 Pine St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
      salesRepId: a.ownerId,
    });
    const m = parseMeasurementForm({ squares: "25", pitch: "6", eave: "140", rake: "90", ridge: "40", valley: "20" });
    if (!m.ok) throw new Error("fixture");
    const id = await addMeasurement(tx, { jobId, measurement: m.measurement });
    await checkMeasurement(tx, { jobId, measurementId: id, actorUserId: a.ownerId });
    const q = await buildQuote(tx, { jobId, today: TODAY });
    if (!q.ok) throw new Error(q.problems.join(" "));
    const sel = await saveSelection(tx, {
      jobId,
      today: TODAY,
      selection: { optionKey: "highlander", colors: { field: "02MLHLXAWW" }, signedOn: TODAY },
    });
    if (!sel.ok) throw new Error(sel.problems.join(" "));
    for (const [from, to] of [
      ["lead", "needs_measurement"],
      ["needs_measurement", "measured"],
      ["measured", "presented"],
      ["presented", "sold"],
    ]) {
      await recordStageChange(tx, { jobId, from: from as string, to: to as string });
    }
    const job = await tx.one<{ price_cents: number }>("SELECT price_cents FROM jobs WHERE id = $1", [jobId]);
    return { jobId, base: job?.price_cents ?? 0 };
  });
}

const add = (jobId: string, price: string, mayCredit = false, description = "Replace 6 sheets of decking") =>
  db.withTenant(a.tenantId, (tx) =>
    addChangeOrder(
      tx,
      { jobId, description, price, cost: "300", approvedOn: TODAY },
      { today: TODAY, actorUserId: a.ownerId, mayCredit },
    ),
  );

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  await db.withTenant(a.tenantId, (tx) => loadSampleCatalog(tx, { csv: CSV, today: TODAY }));
});
afterAll(async () => drop());

describe("change orders", () => {
  it("adds work to the contract; commission, planned cost and Books follow; a credit needs a manager", async () => {
    const { jobId, base } = await soldJob();
    const before = await db.withTenant(a.tenantId, (tx) => jobCosting(tx, jobId));
    expect(await add(jobId, "850")).toEqual([]);
    expect((await add(jobId, "-200", false, "Skip gutter guard"))[0]).toMatch(/doesn.t let your role/);
    expect(await add(jobId, "-200", true, "Skip gutter guard")).toEqual([]);
    const price = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ p: number }>("SELECT price_cents AS p FROM jobs WHERE id = $1", [jobId]),
    );
    expect(price?.p).toBe(base + 85_000 - 20_000);
    const after = await db.withTenant(a.tenantId, (tx) => jobCosting(tx, jobId));
    const rate = (before?.commissionCents ?? 0) / base;
    expect(after?.commissionCents).toBe(
      (before?.commissionCents ?? 0) + Math.round(85_000 * rate) + Math.round(-20_000 * rate),
    );
    expect(after?.lines.find((l) => l.category === "other")?.estimatedCents).toBe(
      (before?.lines.find((l) => l.category === "other")?.estimatedCents ?? 0) + 60_000,
    );
    const books = await db.withTenant(a.tenantId, (tx) => booksSummary(tx, { from: "2026-01-01", to: "2027-12-31" }));
    expect(books.rows.find((r) => r.jobId === jobId)?.priceCents).toBe(base + 65_000);
  });

  it("blocks double taps and bad input, voids back to the old price, and stays inside one company", async () => {
    const { jobId, base } = await soldJob();
    const both = await Promise.all([add(jobId, "400"), add(jobId, "400")]);
    expect(both.filter((p) => p.length === 0)).toHaveLength(1);
    expect((await add(jobId, "abc"))[0]).toMatch(/price change/);
    expect((await add(jobId, "0"))[0]).toMatch(/price change/);
    expect((await add(jobId, `-${(base + 100_000) / 100}`, true, "Too big a credit"))[0]).toMatch(
      /more than the contract/,
    );
    const list = await db.withTenant(a.tenantId, (tx) => listChangeOrders(tx, jobId));
    expect(list).toHaveLength(1);
    await db.withTenant(a.tenantId, (tx) =>
      voidChangeOrder(tx, { jobId, changeOrderId: list[0]?.id ?? "", actorUserId: a.ownerId }),
    );
    const p = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ p: number }>("SELECT price_cents AS p FROM jobs WHERE id = $1", [jobId]),
    );
    expect(p?.p).toBe(base);
    expect(await db.withTenant(b.tenantId, (tx) => listChangeOrders(tx, jobId))).toEqual([]);
  });

  it("refuses changes before the sale and after the invoice", async () => {
    const { jobId } = await soldJob();
    await db.withTenant(a.tenantId, async (tx) => {
      for (const [from, to] of [
        ["sold", "ready"],
        ["ready", "scheduled"],
        ["scheduled", "in_progress"],
        ["in_progress", "complete"],
        ["complete", "invoiced"],
      ]) {
        await recordStageChange(tx, { jobId, from: from as string, to: to as string });
      }
    });
    expect((await add(jobId, "100"))[0]).toMatch(/after the sale and before the invoice/);
  });

  it("freezes the plan's commission at the sale; change orders and payouts follow the plan", async () => {
    await db.withTenant(a.tenantId, (tx) =>
      saveCommissionPlan(
        tx,
        { basis: "profit", companyLeadRate: 0.2, selfLeadRate: 0.3, payOn: "collected" },
        a.ownerId,
      ),
    );
    const { jobId, base } = await soldJob();
    await db.platform((tx) => tx.query("UPDATE jobs SET lead_origin = 'self' WHERE id = $1", [jobId]));
    const terms = await db.withTenant(a.tenantId, (tx) => freezeCommission(tx, jobId));
    const q = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ options: { key: string; directCents: number; overrideCents: number }[] }>(
        "SELECT options FROM quotes WHERE job_id = $1",
        [jobId],
      ),
    );
    const opt = q?.options.find((o) => o.key === "highlander");
    expect(terms).toMatchObject({ rate: 0.3, basis: "profit", why: "self-generated lead rate" });
    expect(terms?.commissionCents).toBe(Math.round((base - (opt?.directCents ?? 0) - (opt?.overrideCents ?? 0)) * 0.3));
    // Changing the plan later doesn't change a sold job.
    await db.withTenant(a.tenantId, (tx) =>
      saveCommissionPlan(tx, { companyLeadRate: 0.01, selfLeadRate: 0.01 }, a.ownerId),
    );
    expect((await db.withTenant(a.tenantId, (tx) => freezeCommission(tx, jobId)))?.commissionCents).toBe(
      terms?.commissionCents,
    );
    // A change order pays the frozen rate on its own profit.
    expect(await add(jobId, "1000")).toEqual([]);
    const co = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ c: number }>(
        "SELECT commission_cents AS c FROM job_change_orders WHERE job_id = $1 AND voided_at IS NULL",
        [jobId],
      ),
    );
    expect(co?.c).toBe(Math.round((100_000 - 30_000) * 0.3));
    const costing = await db.withTenant(a.tenantId, (tx) => jobCosting(tx, jobId));
    expect(costing?.commissionCents).toBe((terms?.commissionCents ?? 0) + (co?.c ?? 0));
    // Payable only once the job is paid in full (the plan when the payment is made decides).
    await db.withTenant(a.tenantId, (tx) => saveCommissionPlan(tx, { payOn: "collected" }, a.ownerId));
    const early = await db.withTenant(a.tenantId, (tx) =>
      payCommission(tx, { jobId, amount: "100", paidOn: TODAY }, { today: TODAY }),
    );
    expect(early[0]).toMatch(/paid in full/);
  });

  it("dashboard agrees with Books, counts money in, flags stuck jobs, and stays inside the company", async () => {
    const all = { from: "2000-01-01", to: "2100-01-01" };
    const { jobId } = await soldJob();
    await db.withTenant(a.tenantId, (tx) =>
      tx.query(
        "INSERT INTO job_payments (job_id, kind, method, amount_cents, received_on) VALUES ($1, 'deposit', 'check', 50000, $2)",
        [jobId, TODAY],
      ),
    );
    // An old lead that never moved.
    const stale = await db.withTenant(a.tenantId, async (tx) => {
      const { jobId: id } = await createLead(tx, {
        customer: { name: "Stale Lead" },
        property: { street: "9 Old Rd", city: "Nashville", state: "TN", zip: "37201" },
        track: "retail",
        salesRepId: a.ownerId,
      });
      return id;
    });
    await db.platform(async (tx) => {
      await tx.query("UPDATE jobs SET created_at = now() - interval '40 days' WHERE id = $1", [stale]);
      await tx.query("UPDATE stage_events SET at = now() - interval '40 days' WHERE job_id = $1", [stale]);
    });
    const d = await db.withTenant(a.tenantId, (tx) => dashboardSummary(tx, all));
    const books = await db.withTenant(a.tenantId, (tx) => booksSummary(tx, all));
    expect(d.books.revenueCents).toBe(books.revenueCents);
    const owner = d.reps.find((r) => r.repId === a.ownerId);
    expect(owner?.sold).toBe(books.rows.filter((r) => r.repId === a.ownerId).length);
    expect(owner?.revenueCents).toBe(
      books.rows.filter((r) => r.repId === a.ownerId).reduce((s, r) => s + r.priceCents, 0),
    );
    const paid = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ s: number }>("SELECT COALESCE(sum(amount_cents),0)::int s FROM job_payments WHERE voided_at IS NULL"),
    );
    expect(d.cashInCents).toBe(paid?.s);
    expect(d.stuck.map((x) => x.jobId)).toContain(stale);
    expect(d.stuck.map((x) => x.jobId)).not.toContain(jobId);
    expect(d.pipeline.reduce((s, p) => s + p.jobs, 0)).toBeGreaterThanOrEqual(2);
    // The other company sees none of it.
    const other = await db.withTenant(b.tenantId, (tx) => dashboardSummary(tx, all));
    expect(other.books.jobs).toBe(0);
    expect(other.cashInCents).toBe(0);
    expect(other.stuck).toEqual([]);
    expect(other.reps).toEqual([]);
  });
});
