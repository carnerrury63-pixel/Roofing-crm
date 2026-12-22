import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addChangeOrder,
  addMeasurement,
  agreementById,
  agreementProblem,
  currentAgreement,
  prepareAgreement,
  signAgreement,
  voidAgreement,
  afterSold,
  booksSummary,
  buildQuote,
  checkMeasurement,
  cancelPurchaseOrder,
  createDocumentTemplate,
  createLead,
  fillFields,
  jobDocument,
  listDocumentTemplates,
  prepareJobDocument,
  signJobDocument,
  updateDocumentTemplate,
  voidJobDocument,
  decideOutbox,
  outboxSummary,
  recheckOutbox,
  jobPurchaseOrders,
  purchaseOrderForPrint,
  revisePurchaseOrder,
  dashboardSummary,
  freezeCommission,
  payCommission,
  saveApprovalRules,
  saveCommissionPlan,
  jobCosting,
  listChangeOrders,
  loadSampleCatalog,
  parseMeasurementForm,
  recordStageChange,
  saveSelection,
  voidChangeOrder,
  type Database,
  type PoLineInput,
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
    // Money owed reconciles with the records: contract price minus live payments, on every sold job.
    const owedSql = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ owed: number; n: number }>(
        `SELECT COALESCE(sum(GREATEST(0, j.price_cents - COALESCE(p.paid, 0))), 0)::int AS owed,
                count(*) FILTER (WHERE j.price_cents - COALESCE(p.paid, 0) > 0)::int AS n
           FROM jobs j LEFT JOIN (SELECT job_id, sum(amount_cents) paid FROM job_payments WHERE voided_at IS NULL GROUP BY job_id) p
             ON p.job_id = j.id
          WHERE j.job_number IS NOT NULL AND j.price_cents IS NOT NULL AND j.stage <> 'lost'`,
      ),
    );
    expect(d.receivables.totalCents).toBe(owedSql?.owed);
    expect(d.receivables.jobs).toBe(owedSql?.n);
    expect(d.receivables.buckets.reduce((s, x) => s + x.cents, 0)).toBe(d.receivables.totalCents);
    // The 12 months add up to the sales Books shows for the same months.
    const twelve = await db.withTenant(a.tenantId, (tx) =>
      booksSummary(tx, { from: `${d.months[0]!.month}-01`, to: `${d.months[11]!.month}-31` }),
    );
    expect(d.months.reduce((s, m) => s + m.soldCents, 0)).toBe(twelve.revenueCents);
    // Filters narrow everything: no insurance jobs here, so the insurance view is empty.
    const ins = await db.withTenant(a.tenantId, (tx) => dashboardSummary(tx, all, { track: "insurance" }));
    expect(ins.books.jobs).toBe(0);
    expect(ins.receivables.totalCents).toBe(0);
    expect(d.sources.reduce((s, x) => s + x.leads, 0)).toBe(d.leads);
    // The other company sees none of it.
    const other = await db.withTenant(b.tenantId, (tx) => dashboardSummary(tx, all));
    expect(other.books.jobs).toBe(0);
    expect(other.cashInCents).toBe(0);
    expect(other.stuck).toEqual([]);
    expect(other.reps).toEqual([]);
  });

  it("revises a PO into a new revision, keeps the old one, and Books counts only the open one", async () => {
    const { jobId } = await soldJob();
    await db.withTenant(a.tenantId, (tx) => afterSold(tx, { jobId, actorUserId: a.ownerId, today: TODAY }));
    const [po] = await db.withTenant(a.tenantId, (tx) => jobPurchaseOrders(tx, jobId));
    if (!po) throw new Error("fixture");
    const asInput: PoLineInput[] = po.lines.map((l) => ({
      role: l.role,
      itemNumber: l.itemNumber,
      description: l.description,
      quantity: String(l.quantity),
      uom: l.uom,
      unitPrice: (l.unitCents / 100).toFixed(2),
    }));
    const revise = (poId: string, lines: typeof asInput, tenant = a.tenantId) =>
      db.withTenant(tenant, (tx) =>
        revisePurchaseOrder(tx, { jobId, poId, lines, note: "Upgrade", actorUserId: a.ownerId }),
      );
    expect(await revise(po.id, asInput)).toEqual({ ok: false, problems: ["Nothing changed on the PO."] });
    expect((await revise(po.id, [{ ...asInput[0]!, quantity: "abc" }])).ok).toBe(false);
    // The other company can't touch it.
    expect((await revise(po.id, asInput.slice(1), b.tenantId)).ok).toBe(false);

    const first = asInput[0]!;
    const changed = [
      { ...first, quantity: String(Number(first.quantity) + 2) },
      ...asInput.slice(1, -1),
      { itemNumber: "X1", description: "Extra pipe boots", quantity: "3", uom: "ea", unitPrice: "12.50" },
    ];
    const r = await revise(po.id, changed);
    expect(r).toMatchObject({ ok: true, revision: 1 });
    // The replaced revision can't be revised again.
    expect((await revise(po.id, changed)).ok).toBe(false);
    const orders = await db.withTenant(a.tenantId, (tx) => jobPurchaseOrders(tx, jobId));
    expect(orders.map((o) => [o.revision, o.status])).toEqual([
      [0, "replaced"],
      [1, "open"],
    ]);
    const open = orders[1]!;
    expect(open.lines).toHaveLength(asInput.length);
    expect(open.lines.at(-1)).toMatchObject({ itemNumber: "X1", uom: "EA", unitCents: 1250, extendedCents: 3750 });
    expect(open.totalCents).toBe(open.lines.reduce((s, l) => s + l.extendedCents, 0));
    const costing = await db.withTenant(a.tenantId, (tx) => jobCosting(tx, jobId));
    // Planned materials move by what the revision added, at the quote's tax rate; Books agrees.
    const before = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ options: { key: string; materialCents: number; taxCents: number }[] }>(
        "SELECT options FROM quotes WHERE job_id = $1",
        [jobId],
      ),
    );
    const opt = before?.options.find((o) => o.key === "highlander");
    const want =
      (opt?.materialCents ?? 0) +
      (opt?.taxCents ?? 0) +
      Math.round((open.totalCents - po.totalCents) * (1 + (opt?.taxCents ?? 0) / (opt?.materialCents ?? 1)));
    expect(costing?.lines.find((l) => l.category === "materials")?.estimatedCents).toBe(want);
    const booksRow = (
      await db.withTenant(a.tenantId, (tx) => booksSummary(tx, { from: "2000-01-01", to: "2100-01-01" }))
    ).rows.find((r) => r.jobId === jobId);
    expect(booksRow?.costCents).toBe(costing?.actualCostCents);
    const poCost = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ s: number }>(
        "SELECT sum(total_cents)::int s FROM purchase_orders WHERE job_id = $1 AND status = 'open'",
        [jobId],
      ),
    );
    expect(poCost?.s).toBe(open.totalCents);
    const outbox = await db.withTenant(a.tenantId, (tx) =>
      tx.query<{ subject: string; status: string; body: string }>(
        "SELECT subject, status, body FROM outbox WHERE job_id = $1 AND kind = 'supplier_po' ORDER BY created_at",
        [jobId],
      ),
    );
    expect(outbox.at(-1)?.subject).toMatch(/^REVISED PO \d+-R1/);
    expect(outbox.at(-1)?.body).toMatch(/ADD {2}X1/);
    expect(outbox.at(-1)?.body).toMatch(/REMOVE/);
    expect(outbox.filter((o) => o.status !== "cancelled")).toHaveLength(1);
    const print = await db.withTenant(a.tenantId, (tx) => purchaseOrderForPrint(tx, open.id));
    expect(print?.name).toMatch(/-R1$/);
    expect(await db.withTenant(b.tenantId, (tx) => purchaseOrderForPrint(tx, open.id))).toBeNull();

    // Cancel needs a reason, then the PO stops counting.
    expect(
      (
        await db.withTenant(a.tenantId, (tx) =>
          cancelPurchaseOrder(tx, { jobId, poId: open.id, reason: "no", actorUserId: a.ownerId }),
        )
      ).ok,
    ).toBe(false);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        cancelPurchaseOrder(tx, { jobId, poId: open.id, reason: "Job postponed", actorUserId: a.ownerId }),
      ),
    ).toEqual({ ok: true });
    const after = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ n: number }>("SELECT count(*)::int n FROM purchase_orders WHERE job_id = $1 AND status = 'open'", [
        jobId,
      ]),
    );
    expect(after?.n).toBe(0);
    const last = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ subject: string }>("SELECT subject FROM outbox WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1", [
        jobId,
      ]),
    );
    expect(last?.subject).toMatch(/^CANCEL PO/);
  });

  it("locks the PO once the job is closed", async () => {
    const { jobId } = await soldJob();
    await db.withTenant(a.tenantId, (tx) => afterSold(tx, { jobId, actorUserId: a.ownerId, today: TODAY }));
    const [po] = await db.withTenant(a.tenantId, (tx) => jobPurchaseOrders(tx, jobId));
    await db.platform((tx) => tx.query("UPDATE jobs SET stage = 'closed' WHERE id = $1", [jobId]));
    const r = await db.withTenant(a.tenantId, (tx) =>
      cancelPurchaseOrder(tx, { jobId, poId: po!.id, reason: "Too late now", actorUserId: a.ownerId }),
    );
    expect(r).toEqual({ ok: false, problems: ["This job is closed, so its purchase order can't change."] });
  });

  it("quotes expire after the company's quote period and lock once the job is sold", async () => {
    const { jobId } = await soldJob();
    const again = await db.withTenant(a.tenantId, (tx) => buildQuote(tx, { jobId, today: TODAY }));
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.problems[0]).toMatch(/locked as the approved estimate/);

    const fresh = await db.withTenant(a.tenantId, async (tx) => {
      const { jobId: id } = await createLead(tx, {
        customer: { name: "Expiry Test" },
        property: { street: "7 Elm St", city: "Nashville", state: "TN", zip: "37201" },
        track: "retail",
        salesRepId: a.ownerId,
      });
      const m = parseMeasurementForm({ squares: "20", pitch: "6", eave: "120", rake: "80", ridge: "30", valley: "0" });
      if (!m.ok) throw new Error("fixture");
      const mid = await addMeasurement(tx, { jobId: id, measurement: m.measurement });
      await checkMeasurement(tx, { jobId: id, measurementId: mid, actorUserId: a.ownerId });
      const q = await buildQuote(tx, { jobId: id, today: TODAY });
      if (!q.ok) throw new Error(q.problems.join(" "));
      return id;
    });
    await db.platform((tx) =>
      tx.query("UPDATE quotes SET created_at = now() - interval '45 days' WHERE job_id = $1", [fresh]),
    );
    const sell = () =>
      db.withTenant(a.tenantId, (tx) =>
        saveSelection(tx, {
          jobId: fresh,
          today: new Date().toISOString().slice(0, 10),
          selection: {
            optionKey: "highlander",
            colors: { field: "02MLHLXAWW" },
            signedOn: new Date().toISOString().slice(0, 10),
          },
        }),
      );
    const r = await sell();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]).toMatch(/expired after/);
    // A company whose quotes never expire can still sell it.
    await db.withTenant(a.tenantId, (tx) => saveApprovalRules(tx, { quoteValidDays: 0 }, a.ownerId));
    expect((await sell()).ok).toBe(true);
    await db.withTenant(a.tenantId, (tx) => saveApprovalRules(tx, {}, a.ownerId));
  });

  it("outbox monitor: counts, retry of failed messages, re-check fills missing homeowner email, all audited", async () => {
    const { jobId } = await soldJob();
    await db.withTenant(a.tenantId, (tx) => afterSold(tx, { jobId, actorUserId: a.ownerId, today: TODAY }));
    const before = await db.withTenant(a.tenantId, (tx) => outboxSummary(tx));
    // A message the sender couldn't deliver.
    const failed = await db.platform((tx) =>
      tx.one<{ id: string }>(
        `INSERT INTO outbox (tenant_id, division, job_id, kind, channel, to_name, to_address, subject, body, status, reason)
         SELECT tenant_id, division, id, 'homeowner_invoice', 'email', 'H', 'h@example.test', 'S', 'B', 'failed', 'Bounced'
           FROM jobs WHERE id = $1 RETURNING id`,
        [jobId],
      ),
    );
    // One stuck for lack of an email.
    const stuck = await db.platform((tx) =>
      tx.one<{ id: string }>(
        `INSERT INTO outbox (tenant_id, division, job_id, kind, channel, to_name, to_address, subject, body, status, reason)
         SELECT tenant_id, division, id, 'homeowner_invoice', 'email', 'H', NULL, 'S', 'B', 'needs_setup',
                'Add the homeowner''s email or mobile number to send this.'
           FROM jobs WHERE id = $1 RETURNING id`,
        [jobId],
      ),
    );
    const mid = await db.withTenant(a.tenantId, (tx) => outboxSummary(tx));
    expect(mid.failed).toBe(before.failed + 1);
    expect(mid.needsSetup).toBe(before.needsSetup + 1);
    expect(mid.setupReasons.some((r) => /homeowner/.test(r.reason))).toBe(true);

    const decide = (id: string, decision: "approve" | "cancel" | "retry") =>
      db.withTenant(a.tenantId, (tx) => decideOutbox(tx, { id, decision, actorUserId: a.ownerId }));
    expect(await decide(stuck!.id, "retry")).toBe(false); // only failed messages retry
    expect(await decide(failed!.id, "retry")).toBe(true);
    expect(await decide(failed!.id, "retry")).toBe(false);
    const row = (id: string) =>
      db.withTenant(a.tenantId, (tx) =>
        tx.one<{ status: string; to_address: string | null }>("SELECT status, to_address FROM outbox WHERE id = $1", [
          id,
        ]),
      );
    expect((await row(failed!.id))?.status).toBe("ready");
    // The other company can't touch it.
    expect(
      await db.withTenant(b.tenantId, (tx) =>
        decideOutbox(tx, { id: failed!.id, decision: "cancel", actorUserId: b.ownerId }),
      ),
    ).toBe(false);

    await db.platform((tx) =>
      tx.query(
        "UPDATE customers SET email = 'fixed@homeowner.example.test' WHERE id = (SELECT customer_id FROM jobs WHERE id = $1)",
        [jobId],
      ),
    );
    const n = await db.withTenant(a.tenantId, (tx) => recheckOutbox(tx, a.ownerId));
    expect(n).toBeGreaterThanOrEqual(1);
    expect(await row(stuck!.id)).toEqual({ status: "ready", to_address: "fixed@homeowner.example.test" });
    const audit = await db.withTenant(a.tenantId, (tx) =>
      tx.query<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'outbox.%' ORDER BY id"),
    );
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(["outbox.retry", "outbox.recheck"]));
  });

  it("agreements: written up from the saved choice, signed on screen, frozen, gated, voidable, private", async () => {
    const SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(800).fill(7)]);
    const jobId = await db.withTenant(a.tenantId, async (tx) => {
      const { jobId: id } = await createLead(tx, {
        customer: { name: "Agreement Test" },
        property: { street: "3 Oak Ave", city: "Nashville", state: "TN", zip: "37201" },
        track: "retail",
        salesRepId: a.ownerId,
      });
      const m = parseMeasurementForm({ squares: "22", pitch: "6", eave: "120", rake: "80", ridge: "30", valley: "10" });
      if (!m.ok) throw new Error("fixture");
      const mid = await addMeasurement(tx, { jobId: id, measurement: m.measurement });
      await checkMeasurement(tx, { jobId: id, measurementId: mid, actorUserId: a.ownerId });
      const q = await buildQuote(tx, { jobId: id, today: TODAY });
      if (!q.ok) throw new Error(q.problems.join(" "));
      return id;
    });
    const prep = () =>
      db.withTenant(a.tenantId, (tx) => prepareAgreement(tx, { jobId, actorUserId: a.ownerId, depositRate: 0.5 }));
    expect((await prep()).ok).toBe(false); // nothing picked yet
    const pick = (field: string) =>
      db.withTenant(a.tenantId, (tx) =>
        saveSelection(tx, {
          jobId,
          today: TODAY,
          selection: { optionKey: "highlander", colors: { field }, signedOn: TODAY },
        }),
      );
    expect((await pick("02MLHLXAWW")).ok).toBe(true);
    const first = await prep();
    if (!first.ok) throw new Error(first.problems.join(" "));
    const ag = first.agreement;
    expect(ag.priceCents).toBeGreaterThan(0);
    expect(ag.depositCents).toBe(Math.round((ag.priceCents * 0.5) / 100) * 100);
    expect(ag.scope.colors[0]?.label).toBe("Shingle color");
    expect(ag.terms).toMatch(/Right to cancel/);
    // Writing it up again before signing replaces it.
    const second = await prep();
    if (!second.ok) throw new Error("fixture");
    expect((await db.withTenant(a.tenantId, (tx) => agreementById(tx, ag.id)))?.voidedAt).not.toBeNull();
    const sign = (id: string, name = "Pat Homeowner") =>
      db.withTenant(a.tenantId, (tx) =>
        signAgreement(tx, { jobId, agreementId: id, signature: SIG, typedName: name, today: TODAY }),
      );
    expect(await sign(ag.id)).toMatch(/replaced/);
    expect(await sign(second.agreement.id, "P")).toMatch(/full name/);
    expect(await sign(second.agreement.id)).toBeNull();
    expect(await sign(second.agreement.id)).toMatch(/already signed/);
    expect(await prep()).toEqual({ ok: false, problems: ["The homeowner already signed. Void that agreement first."] });

    // The Sold gate only applies when the company turns it on, and checks the price still matches.
    expect(await db.withTenant(a.tenantId, (tx) => agreementProblem(tx, jobId))).toBeNull();
    await db.withTenant(a.tenantId, (tx) => saveApprovalRules(tx, { requireAgreement: true }, a.ownerId));
    expect(await db.withTenant(a.tenantId, (tx) => agreementProblem(tx, jobId))).toBeNull();
    await db.platform((tx) => tx.query("UPDATE jobs SET price_cents = price_cents + 10000 WHERE id = $1", [jobId]));
    expect(await db.withTenant(a.tenantId, (tx) => agreementProblem(tx, jobId))).toMatch(/changed after/);
    await db.platform((tx) => tx.query("UPDATE jobs SET price_cents = price_cents - 10000 WHERE id = $1", [jobId]));

    // Private to the company.
    expect(await db.withTenant(b.tenantId, (tx) => currentAgreement(tx, jobId))).toBeNull();
    expect(await db.withTenant(b.tenantId, (tx) => agreementById(tx, second.agreement.id))).toBeNull();
    // What was signed can't be rewritten.
    await expect(
      db.withTenant(a.tenantId, (tx) =>
        tx.query("UPDATE job_agreements SET price_cents = 1 WHERE id = $1", [second.agreement.id]),
      ),
    ).rejects.toThrow(/permission denied/);

    // Void with a reason, then a new one can be written.
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        voidAgreement(tx, { jobId, agreementId: second.agreement.id, reason: "no", actorUserId: a.ownerId }),
      ),
    ).toMatch(/why/);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        voidAgreement(tx, {
          jobId,
          agreementId: second.agreement.id,
          reason: "Changed colors",
          actorUserId: a.ownerId,
        }),
      ),
    ).toBeNull();
    expect(await db.withTenant(a.tenantId, (tx) => agreementProblem(tx, jobId))).toMatch(/hasn't signed/);
    expect((await prep()).ok).toBe(true);
    await db.withTenant(a.tenantId, (tx) => saveApprovalRules(tx, {}, a.ownerId));
  });

  it("company documents: no limit, text with fill-ins, PDFs kept as uploaded, signed copies frozen and private", async () => {
    const SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(800).fill(7)]);
    const make = (title: string, extra: Partial<Parameters<typeof createDocumentTemplate>[1]> = {}) =>
      db.withTenant(a.tenantId, (tx) =>
        createDocumentTemplate(tx, {
          title,
          body: "Customer {{customer}} at {{address}} agrees. Price {{price}}. Unknown {{nope}}.",
          companySigns: false,
          isContract: false,
          actorUserId: a.ownerId,
          ...extra,
        }),
      );
    // No cap: forty documents all go in.
    for (let i = 0; i < 40; i++) expect((await make(`Form ${i}`)).ok).toBe(true);
    expect((await make("x")).ok).toBe(false);
    expect((await make("Bad PDF", { pdf: { bytes: new Uint8Array(200).fill(65), name: "a.pdf", pages: 1 } })).ok).toBe(
      false,
    );
    const fakePdf = new Uint8Array([...Buffer.from("%PDF-1.4\n"), ...new Array(300).fill(32)]);
    const pdfDoc = await make("Work authorization", {
      pdf: { bytes: fakePdf, name: "auth.pdf", pages: 2 },
      companySigns: true,
    });
    if (!pdfDoc.ok) throw new Error(pdfDoc.problems.join(" "));
    const contractA = await make("Contract A", {
      isContract: true,
      body: "Our contract for {{customer}}. Price {{price}}.",
    });
    const contractB = await make("Contract B", {
      isContract: true,
      body: "Newer contract for {{customer}}, total {{price}}.",
    });
    if (!contractA.ok || !contractB.ok) throw new Error("fixture");
    const list = await db.withTenant(a.tenantId, (tx) => listDocumentTemplates(tx));
    expect(list.length).toBeGreaterThanOrEqual(43);
    expect(list.filter((t) => t.isContract).map((t) => t.title)).toEqual(["Contract B"]);
    expect(await db.withTenant(b.tenantId, (tx) => listDocumentTemplates(tx))).toEqual([]);
    // An uploaded PDF can't be swapped out from under signed copies.
    await expect(
      db.withTenant(a.tenantId, (tx) =>
        tx.query("UPDATE document_templates SET pdf = $2 WHERE id = $1", [pdfDoc.id, fakePdf]),
      ),
    ).rejects.toThrow(/permission denied/);
    expect(fillFields("Hi {{ customer }} {{x}}", { customer: "Pat", x: "" })).toBe("Hi Pat {{x}}");

    const { jobId } = await soldJob();
    const textTpl = list.find((t) => t.title === "Form 0");
    const prep = (templateId: string) =>
      db.withTenant(a.tenantId, (tx) =>
        prepareJobDocument(tx, { jobId, templateId, today: TODAY, depositRate: 0.5, actorUserId: a.ownerId }),
      );
    const t1 = await prep(textTpl!.id);
    const t2 = await prep(pdfDoc.id);
    if (!t1.ok || !t2.ok) throw new Error("fixture");
    const d1 = await db.withTenant(a.tenantId, (tx) => jobDocument(tx, t1.id));
    expect(d1?.body).toMatch(/^Customer .+ at .+ agrees\. Price \$[\d,]+\.\d\d\. Unknown \{\{nope\}\}\.$/);
    // Editing the template later doesn't touch the copy.
    await db.withTenant(a.tenantId, (tx) =>
      updateDocumentTemplate(tx, {
        id: textTpl!.id,
        title: "Form 0",
        body: "Completely different text now, long enough.",
        companySigns: false,
        isContract: false,
        actorUserId: a.ownerId,
      }),
    );
    expect((await db.withTenant(a.tenantId, (tx) => jobDocument(tx, t1.id)))?.body).toBe(d1?.body);

    const sign = (docId: string, who: "homeowner" | "company", name = "Pat Homeowner") =>
      db.withTenant(a.tenantId, (tx) =>
        signJobDocument(tx, { jobId, documentId: docId, who, signature: SIG, typedName: name, userId: a.ownerId }),
      );
    expect(await sign(t1.id, "company")).toMatch(/homeowner only/);
    expect(await sign(t1.id, "homeowner")).toBeNull();
    expect(await sign(t1.id, "homeowner")).toMatch(/already signed/);
    expect(await sign(t2.id, "homeowner")).toBeNull();
    expect(await sign(t2.id, "company", "Owner Person")).toBeNull();
    const d2 = await db.withTenant(a.tenantId, (tx) => jobDocument(tx, t2.id));
    expect(d2?.companySignedName).toBe("Owner Person");
    // The other company sees nothing and can't sign.
    expect(await db.withTenant(b.tenantId, (tx) => jobDocument(tx, t1.id))).toBeNull();
    expect(
      await db.withTenant(b.tenantId, (tx) =>
        signJobDocument(tx, {
          jobId,
          documentId: t2.id,
          who: "homeowner",
          signature: SIG,
          typedName: "Eve",
          userId: b.ownerId,
        }),
      ),
    ).toMatch(/wasn't found/);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        voidJobDocument(tx, { jobId, documentId: t1.id, reason: "Wrong form used", actorUserId: a.ownerId }),
      ),
    ).toBeNull();
    expect(await sign(t1.id, "homeowner")).toMatch(/voided/);
  });
});
