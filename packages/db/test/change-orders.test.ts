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
});
