import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addMeasurement,
  buildQuote,
  checkMeasurement,
  createLead,
  currentMeasurement,
  latestQuote,
  loadSampleCatalog,
  parseMeasurementForm,
  type Database,
} from "../src/index.js";

const CSV = readFileSync(path.join(import.meta.dirname, "../../../data/sample-price-list.csv"), "utf8");
const TODAY = "2026-12-21";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

const newJob = (tenantId: string) =>
  db.withTenant(tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Quote Person" },
      property: { street: "1 Test St", city: "Sampleville", state: "TN", zip: "37000" },
      track: "retail",
    }),
  );

const FORM = {
  squares: "28.5",
  pitch: "7",
  eave: "150",
  rake: "110",
  ridge: "45",
  hip: "30",
  valley: "24",
  penetrations: "3",
  layers: "",
  decking: "",
  source: "Paid report",
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

describe("measurement form", () => {
  it("accepts a plain pitch number and blanks", () => {
    const r = parseMeasurementForm(FORM);
    expect(r.ok && r.measurement).toMatchObject({
      squares: 28.5,
      pitch: "7/12",
      eaveFt: 150,
      layers: 1,
      deckingSheets: 0,
    });
  });
  it("says what to fix", () => {
    const r = parseMeasurementForm({ ...FORM, squares: "0", pitch: "steep", valley: "-4", layers: "9" });
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(["layers", "pitch", "squares", "valley"]);
  });
});

describe("quotes", () => {
  it("need a measurement, then the office check, then a price list", async () => {
    const { jobId } = await newJob(a.tenantId);
    const quote = () => db.withTenant(a.tenantId, (tx) => buildQuote(tx, { jobId, today: TODAY }));
    expect(await quote()).toEqual({ ok: false, problems: ["Add the roof measurement first."] });
    const parsed = parseMeasurementForm(FORM);
    if (!parsed.ok) throw new Error("bad fixture");
    const id = await db.withTenant(a.tenantId, (tx) =>
      addMeasurement(tx, { jobId, measurement: parsed.measurement, actorUserId: a.ownerId }),
    );
    expect(await quote()).toEqual({ ok: false, problems: ["The office check of the measurement isn't done."] });
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        checkMeasurement(tx, { jobId, measurementId: id, actorUserId: a.ownerId }),
      ),
    ).toBe(true);
    expect(await quote()).toEqual({ ok: false, problems: ["Set up your shingle options in Pricing first."] });
  });

  it("price both starting options from the sample list, with real item numbers", async () => {
    const { imported } = await db.withTenant(a.tenantId, (tx) => loadSampleCatalog(tx, { csv: CSV, today: TODAY }));
    expect(imported).toBeGreaterThan(500);
    const { jobId } = await newJob(a.tenantId);
    const parsed = parseMeasurementForm(FORM);
    if (!parsed.ok) throw new Error("bad fixture");
    const id = await db.withTenant(a.tenantId, (tx) => addMeasurement(tx, { jobId, measurement: parsed.measurement }));
    await db.withTenant(a.tenantId, (tx) => checkMeasurement(tx, { jobId, measurementId: id, actorUserId: a.ownerId }));
    const result = await db.withTenant(a.tenantId, (tx) =>
      buildQuote(tx, { jobId, today: TODAY, actorUserId: a.ownerId }),
    );
    if (!result.ok) throw new Error(result.problems.join(" "));
    const [highlander, vista] = result.quote.options;
    expect(highlander?.label).toBe("Malarkey Highlander NEX");
    expect(highlander?.materialLines.find((l) => l.role === "field")).toMatchObject({
      itemNumber: "02MLHLXABB",
      unitCents: 11_100,
    });
    expect(vista?.materialLines.find((l) => l.role === "field")).toMatchObject({
      itemNumber: "02MLVIA3BB",
      unitCents: 13_200,
    });
    expect(vista!.priceCents).toBeGreaterThan(highlander!.priceCents);
    expect(highlander!.priceCents % 100).toBe(0);

    const saved = await db.withTenant(a.tenantId, (tx) => latestQuote(tx, jobId));
    expect(saved?.options.map((o) => o.priceCents)).toEqual(result.quote.options.map((o) => o.priceCents));
    expect(saved?.priceListName).toBe("Sample price list");
    // Another contractor sees none of it.
    expect(await db.withTenant(b.tenantId, (tx) => latestQuote(tx, jobId))).toBeNull();
    expect(await db.withTenant(b.tenantId, (tx) => currentMeasurement(tx, jobId))).toBeNull();
  });

  it("a new measurement needs its own check", async () => {
    const { jobId } = await newJob(a.tenantId);
    const parsed = parseMeasurementForm(FORM);
    if (!parsed.ok) throw new Error("bad fixture");
    const first = await db.withTenant(a.tenantId, (tx) =>
      addMeasurement(tx, { jobId, measurement: parsed.measurement }),
    );
    await db.withTenant(a.tenantId, (tx) =>
      checkMeasurement(tx, { jobId, measurementId: first, actorUserId: a.ownerId }),
    );
    await db.withTenant(a.tenantId, (tx) =>
      addMeasurement(tx, { jobId, measurement: { ...parsed.measurement, squares: 30 } }),
    );
    const now = await db.withTenant(a.tenantId, (tx) => currentMeasurement(tx, jobId));
    expect(now).toMatchObject({ squares: 30, checkedAt: null });
    // Checking the old one does nothing now.
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        checkMeasurement(tx, { jobId, measurementId: first, actorUserId: a.ownerId }),
      ),
    ).toBe(false);
  });

  it("the sample catalog loads once", async () => {
    await expect(db.withTenant(a.tenantId, (tx) => loadSampleCatalog(tx, { csv: CSV, today: TODAY }))).rejects.toThrow(
      "already set up",
    );
  });
});
