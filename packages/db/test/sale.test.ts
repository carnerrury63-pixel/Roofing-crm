import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addMeasurement,
  afterSold,
  buildQuote,
  checkMeasurement,
  colorChoices,
  createLead,
  decideOutbox,
  jobPurchaseOrders,
  listOutbox,
  loadSampleCatalog,
  parseMeasurementForm,
  recordStageChange,
  saveSelection,
  type Database,
} from "../src/index.js";

const CSV = readFileSync(path.join(import.meta.dirname, "../../../data/sample-price-list.csv"), "utf8");
const TODAY = "2026-12-21";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

async function quotedJob(tenantId: string, ownerId: string) {
  return db.withTenant(tenantId, async (tx) => {
    const { jobId } = await createLead(tx, {
      customer: { name: "Pat Rivera", email: "pat@example.com" },
      property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
    });
    const parsed = parseMeasurementForm({
      squares: "28.5",
      pitch: "7",
      eave: "150",
      rake: "110",
      ridge: "45",
      hip: "30",
      valley: "24",
      penetrations: "3",
    });
    if (!parsed.ok) throw new Error("fixture");
    const id = await addMeasurement(tx, { jobId, measurement: parsed.measurement });
    await checkMeasurement(tx, { jobId, measurementId: id, actorUserId: ownerId });
    const q = await buildQuote(tx, { jobId, today: TODAY });
    if (!q.ok) throw new Error(q.problems.join(" "));
    return jobId;
  });
}

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  await db.withTenant(a.tenantId, (tx) => loadSampleCatalog(tx, { csv: CSV, today: TODAY }));
});
afterAll(async () => drop());

describe("selection and sale", () => {
  it("offers every color of the quoted shingle, ridge cap and drip edge at the same price", async () => {
    const jobId = await quotedJob(a.tenantId, a.ownerId);
    const colors = await db.withTenant(a.tenantId, (tx) => colorChoices(tx, jobId));
    const field = colors.highlander?.find((c) => c.role === "field");
    expect(field?.quoted).toBe("02MLHLXABB");
    expect(field?.choices.map((c) => c.itemNumber)).toContain("02MLHLXAWW");
    expect(field?.choices.every((c) => c.itemNumber.startsWith("02MLHLXA"))).toBe(true);
    expect(colors.highlander?.map((c) => c.role)).toEqual(["field", "hipRidge", "dripEdge"]);
  });

  it("saves the pick, sets the contract price, and refuses colors that aren't offered", async () => {
    const jobId = await quotedJob(a.tenantId, a.ownerId);
    const bad = await db.withTenant(a.tenantId, (tx) =>
      saveSelection(tx, {
        jobId,
        today: TODAY,
        selection: { optionKey: "vista", colors: { field: "02MLHLXAWW" }, signedOn: "2027-01-05" },
      }),
    );
    expect(bad).toEqual({
      ok: false,
      problems: ["That shingle color isn't on the price list.", "The signed date can't be in the future."],
    });
    const good = await db.withTenant(a.tenantId, (tx) =>
      saveSelection(tx, {
        jobId,
        today: TODAY,
        selection: {
          optionKey: "vista",
          colors: { field: "02MLVIA3WW", hipRidge: "04MLHR12WW", dripEdge: "ADE15BR" },
          signedOn: TODAY,
        },
      }),
    );
    expect(good).toEqual({ ok: true });
    const row = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ selected_option_key: string; price_cents: number; quoted: number }>(
        `SELECT j.selected_option_key, j.price_cents, (q.options->1->>'priceCents')::int AS quoted
           FROM jobs j JOIN quotes q ON q.job_id = j.id WHERE j.id = $1`,
        [jobId],
      ),
    );
    expect(row?.selected_option_key).toBe("vista");
    expect(row?.price_cents).toBe(row?.quoted);
  });

  it("at Sold makes one PO with the homeowner's colors, and outbox messages that say what's missing", async () => {
    const jobId = await quotedJob(a.tenantId, a.ownerId);
    await db.withTenant(a.tenantId, (tx) =>
      saveSelection(tx, {
        jobId,
        today: TODAY,
        selection: {
          optionKey: "highlander",
          colors: { field: "02MLHLXAWW", hipRidge: "04MLHR12WW", dripEdge: "ADE15BR" },
          signedOn: TODAY,
        },
      }),
    );
    const first = await db.withTenant(a.tenantId, async (tx) => {
      let from = "lead";
      for (const to of ["needs_measurement", "measured", "presented", "sold"]) {
        await recordStageChange(tx, { jobId, from, to });
        from = to;
      }
      return afterSold(tx, { jobId, actorUserId: a.ownerId });
    });
    const again = await db.withTenant(a.tenantId, (tx) => afterSold(tx, { jobId }));
    expect(again).toEqual(first);
    expect(first.poNumber).toBeGreaterThanOrEqual(5001);

    const [po] = await db.withTenant(a.tenantId, (tx) => jobPurchaseOrders(tx, jobId));
    const field = po?.lines.find((l) => l.role === "field");
    expect(field).toMatchObject({ itemNumber: "02MLHLXAWW", unitCents: 11_100 });
    expect(field?.description).toContain("WeatherWood");
    expect(po?.lines.find((l) => l.role === "dripEdge")?.itemNumber).toBe("ADE15BR");
    expect(po?.totalCents).toBe(po?.lines.reduce((s, l) => s + l.extendedCents, 0));

    const out = await db.withTenant(a.tenantId, (tx) => listOutbox(tx, { jobId }));
    expect(out.map((o) => [o.kind, o.status]).sort()).toEqual([
      ["homeowner_install_dates", "needs_setup"],
      ["supplier_po", "needs_setup"],
      ["supplier_rep_notice", "needs_setup"],
    ]);
    expect(out.find((o) => o.kind === "supplier_po")?.body).toContain("02MLHLXAWW");
    expect(await db.withTenant(b.tenantId, (tx) => listOutbox(tx, { jobId }))).toEqual([]);
    expect(await db.withTenant(b.tenantId, (tx) => jobPurchaseOrders(tx, jobId))).toEqual([]);

    // Cancel works on anything not sent; approve only on waiting messages.
    const id = out[0]!.id;
    expect(
      await db.withTenant(a.tenantId, (tx) => decideOutbox(tx, { id, decision: "approve", actorUserId: a.ownerId })),
    ).toBe(false);
    expect(
      await db.withTenant(a.tenantId, (tx) => decideOutbox(tx, { id, decision: "cancel", actorUserId: a.ownerId })),
    ).toBe(true);
  });
});

describe("ridge cap color", () => {
  it("matches the shingle when left blank", async () => {
    const jobId = await quotedJob(a.tenantId, a.ownerId);
    await db.withTenant(a.tenantId, (tx) =>
      saveSelection(tx, {
        jobId,
        today: TODAY,
        selection: { optionKey: "highlander", colors: { field: "02MLHLXAWW" }, signedOn: null },
      }),
    );
    const row = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ selections: Record<string, string> }>("SELECT selections FROM jobs WHERE id = $1", [jobId]),
    );
    expect(row?.selections).toEqual({ field: "02MLHLXAWW", hipRidge: "04MLHR12WW" });
  });
});
