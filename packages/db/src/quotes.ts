import {
  DEFAULT_PRICING_SETTINGS,
  DEFAULT_ROLE_MATCH,
  MATERIAL_ROLES,
  PricingError,
  pricingProblems,
  quoteRoof,
  type ItemChoice,
  type MaterialRole,
  type OptionQuote,
  type PricingSettings,
  type RoofMeasurement,
  type ShingleOption,
} from "@reroof/pricing";
import { activePriceList, importPriceList } from "./catalog.js";
import { SAMPLE_OPTION_DETAILS } from "./presentation.js";
import type { TenantTx } from "./tenant-db.js";

// ---------- Measurements ----------

export type MeasurementFields = Record<
  "squares" | "pitch" | "eave" | "rake" | "ridge" | "hip" | "valley" | "penetrations" | "layers" | "decking" | "source",
  string
>;

export type MeasurementInput = Required<
  Pick<RoofMeasurement, "squares" | "pitch" | "eaveFt" | "rakeFt" | "ridgeFt" | "hipFt" | "valleyFt">
> & { penetrations: number; layers: number; deckingSheets: number; source: string };

export type MeasurementParse =
  { ok: true; measurement: MeasurementInput } | { ok: false; errors: Partial<Record<keyof MeasurementFields, string>> };

function num(raw: string | undefined): number | null {
  const text = (raw ?? "").trim().replace(/,/g, "");
  if (text === "") return 0;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

/** Checks the measurement form. Lengths in feet, area in squares (100 sq ft). */
export function parseMeasurementForm(raw: Partial<MeasurementFields>): MeasurementParse {
  const errors: Partial<Record<keyof MeasurementFields, string>> = {};
  const squares = num(raw.squares);
  if (squares === null || squares <= 0 || squares >= 1000)
    errors.squares = "Enter the roof area in squares, like 28.5.";
  const pitchText = (raw.pitch ?? "").trim().replace(/\s/g, "");
  const pitch = /^\d{1,2}$/.test(pitchText) ? `${pitchText}/12` : pitchText;
  const rise = /^(\d{1,2})\/12$/.exec(pitch);
  if (!rise || Number(rise[1]) > 24) errors.pitch = "Enter the main pitch, like 6/12.";

  const feet = (key: "eave" | "rake" | "ridge" | "hip" | "valley") => {
    const n = num(raw[key]);
    if (n === null || n < 0 || n > 100_000) {
      errors[key] = "Enter feet, or leave it blank for none.";
      return 0;
    }
    return Math.round(n * 10) / 10;
  };
  const whole = (key: "penetrations" | "layers" | "decking", min: number, max: number, blank: number) => {
    const text = (raw[key] ?? "").trim();
    if (text === "") return blank;
    const n = Number(text);
    if (!Number.isInteger(n) || n < min || n > max) {
      errors[key] = `Enter a whole number from ${min} to ${max}.`;
      return blank;
    }
    return n;
  };

  const measurement: MeasurementInput = {
    squares: Math.round((squares ?? 0) * 100) / 100,
    pitch,
    eaveFt: feet("eave"),
    rakeFt: feet("rake"),
    ridgeFt: feet("ridge"),
    hipFt: feet("hip"),
    valleyFt: feet("valley"),
    penetrations: whole("penetrations", 0, 100, 0),
    layers: whole("layers", 1, 5, 1),
    deckingSheets: whole("decking", 0, 500, 0),
    source: (raw.source ?? "").trim().slice(0, 80),
  };
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, measurement };
}

export type SavedMeasurement = MeasurementInput & {
  id: string;
  enteredAt: Date;
  enteredByName: string | null;
  checkedAt: Date | null;
  checkedByName: string | null;
};

export async function addMeasurement(
  tx: TenantTx,
  input: { jobId: string; measurement: MeasurementInput; actorUserId?: string },
): Promise<string> {
  const m = input.measurement;
  const row = await tx.one<{ id: string }>(
    `INSERT INTO roof_measurements
       (job_id, squares, pitch, eave_ft, rake_ft, ridge_ft, hip_ft, valley_ft, penetrations, layers, decking_sheets, source, entered_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [
      input.jobId,
      m.squares,
      m.pitch,
      m.eaveFt,
      m.rakeFt,
      m.ridgeFt,
      m.hipFt,
      m.valleyFt,
      m.penetrations,
      m.layers,
      m.deckingSheets,
      m.source,
      input.actorUserId ?? null,
    ],
  );
  if (row === null) throw new Error("Measurement insert returned nothing.");
  return row.id;
}

/** The job's current measurement: the most recently entered one. */
export async function currentMeasurement(tx: TenantTx, jobId: string): Promise<SavedMeasurement | null> {
  const r = await tx.one<{
    id: string;
    squares: string;
    pitch: string;
    eave_ft: string;
    rake_ft: string;
    ridge_ft: string;
    hip_ft: string;
    valley_ft: string;
    penetrations: number;
    layers: number;
    decking_sheets: number;
    source: string;
    entered_at: Date;
    entered_by_name: string | null;
    checked_at: Date | null;
    checked_by_name: string | null;
  }>(
    `SELECT m.*, e.name AS entered_by_name, c.name AS checked_by_name
       FROM roof_measurements m
       LEFT JOIN users e ON e.id = m.entered_by
       LEFT JOIN users c ON c.id = m.checked_by
      WHERE m.job_id = $1 ORDER BY m.entered_at DESC, m.id DESC LIMIT 1`,
    [jobId],
  );
  if (r === null) return null;
  return {
    id: r.id,
    squares: Number(r.squares),
    pitch: r.pitch,
    eaveFt: Number(r.eave_ft),
    rakeFt: Number(r.rake_ft),
    ridgeFt: Number(r.ridge_ft),
    hipFt: Number(r.hip_ft),
    valleyFt: Number(r.valley_ft),
    penetrations: r.penetrations,
    layers: r.layers,
    deckingSheets: r.decking_sheets,
    source: r.source,
    enteredAt: r.entered_at,
    enteredByName: r.entered_by_name,
    checkedAt: r.checked_at,
    checkedByName: r.checked_by_name,
  };
}

/** The office check: confirms the current measurement matches the report. */
export async function checkMeasurement(
  tx: TenantTx,
  input: { jobId: string; measurementId: string; actorUserId: string },
): Promise<boolean> {
  const current = await currentMeasurement(tx, input.jobId);
  if (current === null || current.id !== input.measurementId) return false;
  await tx.query(
    "UPDATE roof_measurements SET checked_by = $2, checked_at = now() WHERE id = $1 AND checked_at IS NULL",
    [input.measurementId, input.actorUserId],
  );
  return true;
}

// ---------- Catalog: shingle options and pricing settings ----------

export async function shingleOptions(tx: TenantTx): Promise<ShingleOption[]> {
  const rows = await tx.query<{ key: string; label: string; warranty: string; items: Record<string, ItemChoice> }>(
    "SELECT key, label, warranty, items FROM shingle_options WHERE active ORDER BY sort_order, label",
  );
  return rows.map((r) => ({
    key: r.key,
    label: r.label,
    warranty: r.warranty,
    items: Object.fromEntries(
      MATERIAL_ROLES.map((role) => [role, r.items[role] ?? { cheapestMatching: DEFAULT_ROLE_MATCH[role] }]),
    ) as Record<MaterialRole, ItemChoice>,
  }));
}

/** Saves the contractor's pricing settings after checking them. Returns what to fix, or nothing. */
export async function savePricingSettings(
  tx: TenantTx,
  settings: PricingSettings,
  actorUserId?: string,
): Promise<string[]> {
  const problems = pricingProblems(settings);
  if (problems.length > 0) return problems;
  await tx.query("UPDATE tenant_settings SET pricing = $1, updated_at = now()", [JSON.stringify(settings)]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, data) VALUES ($1, 'settings.pricing', 'tenant_settings', $2)",
    [actorUserId ?? null, JSON.stringify(settings)],
  );
  return [];
}

/** The contractor's pricing settings: their saved values over the defaults. */
export async function pricingSettings(tx: TenantTx): Promise<PricingSettings> {
  const row = await tx.one<{ pricing: Partial<PricingSettings> | null }>("SELECT pricing FROM tenant_settings");
  const saved = row?.pricing ?? {};
  return {
    ...DEFAULT_PRICING_SETTINGS,
    ...saved,
    coverage: { ...DEFAULT_PRICING_SETTINGS.coverage, ...(saved.coverage ?? {}) },
    rules: { ...DEFAULT_PRICING_SETTINGS.rules, ...(saved.rules ?? {}) },
    labor: { ...DEFAULT_PRICING_SETTINGS.labor, ...(saved.labor ?? {}) },
  };
}

/** The supplier quotes are priced from: the first active supplier with a price list in force today. */
export async function quotingSupplier(
  tx: TenantTx,
  today: string,
): Promise<{
  supplierId: string;
  supplierName: string;
  priceList: NonNullable<Awaited<ReturnType<typeof activePriceList>>>;
} | null> {
  const suppliers = await tx.query<{ id: string; name: string }>(
    "SELECT id, name FROM suppliers WHERE active ORDER BY created_at, name",
  );
  for (const s of suppliers) {
    const list = await activePriceList(tx, s.id, today);
    if (list !== null) return { supplierId: s.id, supplierName: s.name, priceList: list };
  }
  return null;
}

/**
 * The two starting options from the original CRM (Malarkey Highlander NEX and Vista),
 * priced from the sample supplier list. Item numbers point at one color each; the
 * homeowner's color choice swaps them later, at the same price.
 */
export const SAMPLE_OPTIONS: ShingleOption[] = (() => {
  const shared = {
    starter: { itemNumber: "04MLSS210" },
    hipRidge: { itemNumber: "04MLHR12BB" },
    dripEdge: { itemNumber: "ADE15BK" },
    ridgeVent: { itemNumber: "17LOORPR4N" },
    nails: { itemNumber: "0150080011" },
    pipeBoot: { itemNumber: "14IP81709" },
    sealant: { itemNumber: "7923966103" },
    paint: { itemNumber: "0170030032" },
    decking: { itemNumber: "50MIOSB716" },
  };
  return [
    {
      key: "highlander",
      label: "Malarkey Highlander NEX",
      warranty: "Manufacturer limited lifetime",
      items: {
        ...shared,
        field: { itemNumber: "02MLHLXABB" },
        underlayment: { itemNumber: "05MSQFDG10" },
        iceWater: { itemNumber: "11MIMIRG2" },
      },
    },
    {
      key: "vista",
      label: "Malarkey Vista (Class 4)",
      warranty: "Manufacturer system warranty",
      items: {
        ...shared,
        field: { itemNumber: "02MLVIA3BB" },
        underlayment: { itemNumber: "05MLSP1029" },
        iceWater: { itemNumber: "11ML4012" },
      },
    },
  ];
})();

/**
 * One-click start for a new contractor: a sample supplier, its price list (marked as
 * sample, good for a year) and the two starting shingle options. Refuses if options exist.
 */
export async function loadSampleCatalog(
  tx: TenantTx,
  input: { csv: string; today: string; actorUserId?: string },
): Promise<{ imported: number }> {
  const existing = await tx.one("SELECT 1 FROM shingle_options LIMIT 1");
  if (existing !== null) throw new Error("Shingle options are already set up.");
  const supplier = await tx.one<{ id: string }>(
    `INSERT INTO suppliers (name) VALUES ('Sample supplier')
     ON CONFLICT (tenant_id, division, name) DO UPDATE SET active = true RETURNING id`,
  );
  if (supplier === null) throw new Error("Supplier insert returned nothing.");
  const [y, m, d] = input.today.split("-");
  const result = await importPriceList(tx, {
    supplierId: supplier.id,
    name: "Sample price list",
    effectiveFrom: input.today,
    effectiveTo: `${Number(y) + 1}-${m}-${d === "29" && m === "02" ? "28" : d}`,
    csv: input.csv,
    isSample: true,
    ...(input.actorUserId ? { actorUserId: input.actorUserId } : {}),
  });
  for (const [i, o] of SAMPLE_OPTIONS.entries()) {
    await tx.query(
      "INSERT INTO shingle_options (key, label, warranty, items, sort_order) VALUES ($1, $2, $3, $4, $5)",
      [o.key, o.label, o.warranty, JSON.stringify(o.items), i],
    );
  }
  // The sample options come with their product highlights for the presentation.
  await tx.query(
    `INSERT INTO presentation_content (content) VALUES ($1)
     ON CONFLICT (tenant_id, division) DO UPDATE
       SET content = presentation_content.content || jsonb_build_object('optionDetails', $1::jsonb -> 'optionDetails',
                                                                     'recommendedOption', 'vista')`,
    [JSON.stringify({ optionDetails: SAMPLE_OPTION_DETAILS, recommendedOption: "vista" })],
  );
  return { imported: result.imported };
}

// ---------- Quotes ----------

export type SavedQuote = {
  id: string;
  createdAt: Date;
  /** The day it was made, in the company's time zone (YYYY-MM-DD). */
  madeOn: string;
  createdByName: string | null;
  measurementId: string;
  priceListName: string;
  options: OptionQuote[];
  /** The pricing settings frozen with this quote (margin floor, commission rates). */
  settings: PricingSettings;
};

export type QuoteResult = { ok: true; quote: SavedQuote } | { ok: false; problems: string[] };

/** Prices every shingle option from the job's checked measurement, and saves the result. */
export async function buildQuote(
  tx: TenantTx,
  input: { jobId: string; today: string; actorUserId?: string },
): Promise<QuoteResult> {
  // Lock the job first, like every other change to it, so a double tap waits its turn instead of deadlocking.
  // The approved estimate is locked once the job is sold: changes after that are change orders.
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job !== null && !["lead", "needs_measurement", "measured", "presented"].includes(job.stage))
    return {
      ok: false,
      problems: ["This job is sold, so its quote is locked as the approved estimate. Use a change order instead."],
    };
  const m = await currentMeasurement(tx, input.jobId);
  if (m === null) return { ok: false, problems: ["Add the roof measurement first."] };
  if (m.checkedAt === null) return { ok: false, problems: ["The office check of the measurement isn't done."] };
  const options = await shingleOptions(tx);
  if (options.length === 0) return { ok: false, problems: ["Set up your shingle options in Pricing first."] };
  const supplier = await quotingSupplier(tx, input.today);
  if (supplier === null) return { ok: false, problems: ["Load a supplier price list in Pricing first."] };
  const settings = await pricingSettings(tx);

  let priced: OptionQuote[];
  try {
    priced = quoteRoof(
      {
        squares: m.squares,
        pitch: m.pitch,
        eaveFt: m.eaveFt,
        rakeFt: m.rakeFt,
        ridgeFt: m.ridgeFt,
        hipFt: m.hipFt,
        valleyFt: m.valleyFt,
        penetrations: m.penetrations,
        layers: m.layers,
        deckingSheets: m.deckingSheets,
      },
      options,
      supplier.priceList.items,
      settings,
    );
  } catch (e) {
    if (e instanceof PricingError) return { ok: false, problems: e.problems.length ? e.problems : [e.message] };
    throw e;
  }

  const row = await tx.one<{ id: string; created_at: Date }>(
    `INSERT INTO quotes (job_id, measurement_id, price_list_id, settings, options, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
    [
      input.jobId,
      m.id,
      supplier.priceList.priceListId,
      JSON.stringify(settings),
      JSON.stringify(priced),
      input.actorUserId ?? null,
    ],
  );
  if (row === null) throw new Error("Quote insert returned nothing.");
  // The supplier that priced the quote becomes the job's supplier unless one is already set.
  await tx.query("UPDATE jobs SET supplier_id = COALESCE(supplier_id, $2), updated_at = now() WHERE id = $1", [
    input.jobId,
    supplier.supplierId,
  ]);
  return {
    ok: true,
    quote: {
      id: row.id,
      createdAt: row.created_at,
      madeOn: input.today,
      createdByName: null,
      measurementId: m.id,
      priceListName: supplier.priceList.name,
      options: priced,
      settings,
    },
  };
}

export async function latestQuote(tx: TenantTx, jobId: string): Promise<SavedQuote | null> {
  const r = await tx.one<{
    id: string;
    created_at: Date;
    made_on: string;
    created_by_name: string | null;
    measurement_id: string;
    price_list_name: string;
    options: OptionQuote[];
    settings: PricingSettings;
  }>(
    `SELECT q.id, q.created_at, (q.created_at AT TIME ZONE s.time_zone)::date::text AS made_on, u.name AS created_by_name, q.measurement_id, p.name AS price_list_name, q.options,
            q.settings
       FROM quotes q JOIN price_lists p ON p.id = q.price_list_id LEFT JOIN users u ON u.id = q.created_by
       CROSS JOIN tenant_settings s
      WHERE q.job_id = $1 ORDER BY q.created_at DESC, q.id DESC LIMIT 1`,
    [jobId],
  );
  if (r === null) return null;
  return {
    id: r.id,
    createdAt: r.created_at,
    madeOn: r.made_on,
    createdByName: r.created_by_name,
    measurementId: r.measurement_id,
    priceListName: r.price_list_name,
    options: r.options,
    settings: r.settings,
  };
}
