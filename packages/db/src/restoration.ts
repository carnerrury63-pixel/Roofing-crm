import { PLACEHOLDER_PRICE_BOOK, type PriceBook } from "@reroof/interior";
import { usHolidays } from "./calendar.js";
import type { TenantTx } from "./tenant-db.js";

// Restoration put-back: mitigation, access, the multi-day work schedule, the night-before
// homeowner text, and the company's own estimate prices. Every function here needs a
// Restoration transaction; the database refuses anything else.

function mustBeRestoration(tx: TenantTx) {
  if (tx.division !== "restoration") throw new Error("This is only for Restoration jobs.");
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function audit(tx: TenantTx, actor: string | undefined, action: string, jobId: string | null, data: unknown) {
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, 'job', $3, $4)",
    [actor ?? null, action, jobId, JSON.stringify(data)],
  );
}

// ---------- Mitigation ----------

export type Mitigation = {
  company: string;
  contactName: string;
  phone: string;
  email: string;
  theirJobNumber: string;
  startedOn: string | null;
  dryOn: string | null;
  notes: string;
};

export const EMPTY_MITIGATION: Mitigation = {
  company: "",
  contactName: "",
  phone: "",
  email: "",
  theirJobNumber: "",
  startedOn: null,
  dryOn: null,
  notes: "",
};

export async function getMitigation(tx: TenantTx, jobId: string): Promise<Mitigation | null> {
  const r = await tx.one<{
    company: string;
    contact_name: string;
    phone: string;
    email: string;
    their_job_number: string;
    started_on: string | null;
    dry_on: string | null;
    notes: string;
  }>(
    `SELECT company, contact_name, phone, email, their_job_number, started_on::text, dry_on::text, notes
       FROM job_mitigation WHERE job_id = $1`,
    [jobId],
  );
  return r === null
    ? null
    : {
        company: r.company,
        contactName: r.contact_name,
        phone: r.phone,
        email: r.email,
        theirJobNumber: r.their_job_number,
        startedOn: r.started_on,
        dryOn: r.dry_on,
        notes: r.notes,
      };
}

/** Saves who did the dry-out. Returns problems in plain words; nothing is saved if there are any. */
export async function saveMitigation(
  tx: TenantTx,
  jobId: string,
  input: Record<string, unknown>,
  options: { today: string; actorUserId?: string },
): Promise<string[]> {
  mustBeRestoration(tx);
  const m: Mitigation = {
    company: clean(input.company, 120),
    contactName: clean(input.contactName, 80),
    phone: clean(input.phone, 20),
    email: clean(input.email, 320),
    theirJobNumber: clean(input.theirJobNumber, 60),
    startedOn: clean(input.startedOn, 10) || null,
    dryOn: clean(input.dryOn, 10) || null,
    notes: clean(input.notes, 2000),
  };
  const problems: string[] = [];
  if (m.email && !EMAIL.test(m.email)) problems.push("Check the mitigation company's email address.");
  for (const [label, d] of [
    ["started", m.startedOn],
    ["dry", m.dryOn],
  ] as const) {
    if (d && (!DAY.test(d) || d > options.today)) problems.push(`The ${label} date can't be in the future.`);
  }
  if (m.startedOn && m.dryOn && m.dryOn < m.startedOn)
    problems.push("The dry date can't be before mitigation started.");
  if (problems.length) return problems;
  const job = await tx.one("SELECT 1 FROM jobs WHERE id = $1", [jobId]);
  if (job === null) return ["That job wasn't found."];
  await tx.query(
    `INSERT INTO job_mitigation (job_id, company, contact_name, phone, email, their_job_number, started_on, dry_on, notes, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (tenant_id, job_id) DO UPDATE SET company = EXCLUDED.company, contact_name = EXCLUDED.contact_name,
       phone = EXCLUDED.phone, email = EXCLUDED.email, their_job_number = EXCLUDED.their_job_number,
       started_on = EXCLUDED.started_on, dry_on = EXCLUDED.dry_on, notes = EXCLUDED.notes,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [
      jobId,
      m.company,
      m.contactName,
      m.phone,
      m.email,
      m.theirJobNumber,
      m.startedOn,
      m.dryOn,
      m.notes,
      options.actorUserId ?? null,
    ],
  );
  await audit(tx, options.actorUserId, "mitigation.saved", jobId, { company: m.company, dryOn: m.dryOn });
  return [];
}

// ---------- Access ----------

export type Access = {
  occupied: boolean | null;
  lockbox: string;
  alarm: string;
  pets: string;
  parking: string;
  notes: string;
};

export const EMPTY_ACCESS: Access = { occupied: null, lockbox: "", alarm: "", pets: "", parking: "", notes: "" };

export async function getAccess(tx: TenantTx, jobId: string): Promise<Access | null> {
  const r = await tx.one<Access>(
    "SELECT occupied, lockbox, alarm, pets, parking, notes FROM job_access WHERE job_id = $1",
    [jobId],
  );
  return r;
}

/** How the crew gets in: lockbox, alarm, pets, parking, and whether the family is living there. */
export async function saveAccess(
  tx: TenantTx,
  jobId: string,
  input: Record<string, unknown>,
  options: { actorUserId?: string },
): Promise<void> {
  mustBeRestoration(tx);
  const occupied = input.occupied === "yes" ? true : input.occupied === "no" ? false : null;
  const a: Access = {
    occupied,
    lockbox: clean(input.lockbox, 120),
    alarm: clean(input.alarm, 200),
    pets: clean(input.pets, 200),
    parking: clean(input.parking, 200),
    notes: clean(input.notes, 1000),
  };
  const job = await tx.one("SELECT 1 FROM jobs WHERE id = $1", [jobId]);
  if (job === null) throw new Error("That job wasn't found.");
  await tx.query(
    `INSERT INTO job_access (job_id, occupied, lockbox, alarm, pets, parking, notes, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id, job_id) DO UPDATE SET occupied = EXCLUDED.occupied, lockbox = EXCLUDED.lockbox,
       alarm = EXCLUDED.alarm, pets = EXCLUDED.pets, parking = EXCLUDED.parking, notes = EXCLUDED.notes,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [jobId, a.occupied, a.lockbox, a.alarm, a.pets, a.parking, a.notes, options.actorUserId ?? null],
  );
  // The lockbox code itself is never written to the audit log.
  await audit(tx, options.actorUserId, "access.saved", jobId, { occupied, hasLockbox: a.lockbox !== "" });
}

// ---------- Work schedule ----------

export const WORK_TRADES = {
  demo: "Demo / tear-out",
  drywall: "Drywall",
  paint: "Paint",
  flooring: "Flooring",
  trim: "Trim & baseboard",
  tile: "Tile",
  doors: "Doors",
  cabinets: "Cabinets",
  cleanup: "Final clean",
  other: "Other",
} as const;
export type WorkTrade = keyof typeof WORK_TRADES;
export const isWorkTrade = (v: unknown): v is WorkTrade => typeof v === "string" && Object.hasOwn(WORK_TRADES, v);

export type WorkDay = {
  id: string;
  jobId: string;
  day: string;
  trade: WorkTrade;
  crewId: string | null;
  crewName: string | null;
  arriveFrom: string;
  arriveTo: string;
  note: string;
  status: "scheduled" | "done" | "cancelled";
};

type WorkDayRow = {
  id: string;
  job_id: string;
  day: string;
  trade: WorkTrade;
  crew_id: string | null;
  crew_name: string | null;
  arrive_from: string;
  arrive_to: string;
  note: string;
  status: WorkDay["status"];
};
const toWorkDay = (r: WorkDayRow): WorkDay => ({
  id: r.id,
  jobId: r.job_id,
  day: r.day,
  trade: r.trade,
  crewId: r.crew_id,
  crewName: r.crew_name,
  arriveFrom: r.arrive_from.slice(0, 5),
  arriveTo: r.arrive_to.slice(0, 5),
  note: r.note,
  status: r.status,
});
const WORK_DAY_SELECT = `SELECT w.id, w.job_id, w.day::text AS day, w.trade, w.crew_id, c.name AS crew_name,
         w.arrive_from::text AS arrive_from, w.arrive_to::text AS arrive_to, w.note, w.status
    FROM job_work_days w LEFT JOIN crews c ON c.id = w.crew_id`;

export async function listWorkDays(tx: TenantTx, jobId: string): Promise<WorkDay[]> {
  const rows = await tx.query<WorkDayRow>(
    `${WORK_DAY_SELECT} WHERE w.job_id = $1 AND w.status <> 'cancelled' ORDER BY w.day, w.arrive_from, w.trade`,
    [jobId],
  );
  return rows.map(toWorkDay);
}

export type ScheduledDay = WorkDay & { customerName: string; street: string; city: string; jobNumber: number | null };

/** Every job's work days between two dates (inclusive), for the Restoration calendar. */
export async function workDaysBetween(tx: TenantTx, from: string, to: string): Promise<ScheduledDay[]> {
  if (!DAY.test(from) || !DAY.test(to)) return [];
  const rows = await tx.query<
    WorkDayRow & { customer_name: string; street: string; city: string; job_number: number | null }
  >(
    `SELECT w.id, w.job_id, w.day::text AS day, w.trade, w.crew_id, cr.name AS crew_name,
            w.arrive_from::text AS arrive_from, w.arrive_to::text AS arrive_to, w.note, w.status,
            cu.name AS customer_name, p.street, p.city, j.job_number
       FROM job_work_days w
       JOIN jobs j ON j.id = w.job_id
       JOIN customers cu ON cu.id = j.customer_id
       JOIN properties p ON p.id = j.property_id
       LEFT JOIN crews cr ON cr.id = w.crew_id
      WHERE w.day BETWEEN $1 AND $2 AND w.status <> 'cancelled'
      ORDER BY w.day, w.arrive_from, cu.name`,
    [from, to],
  );
  return rows.map((r) => ({
    ...toWorkDay(r),
    customerName: r.customer_name,
    street: r.street,
    city: r.city,
    jobNumber: r.job_number,
  }));
}

function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Adds one trade to the schedule for one day, or for several days in a row (for example drywall
 * Monday to Wednesday). The first day is always the one picked; after it, weekends and major
 * holidays are skipped unless weekends are asked for. Returns problems in plain words.
 */
export async function addWorkDays(
  tx: TenantTx,
  jobId: string,
  input: Record<string, unknown>,
  options: { today: string; actorUserId?: string },
): Promise<string[]> {
  mustBeRestoration(tx);
  const problems: string[] = [];
  const start = clean(input.day, 10);
  const days = Math.round(Number(input.days ?? 1));
  const trade = input.trade;
  const from = clean(input.arriveFrom, 5) || "08:00";
  const to = clean(input.arriveTo, 5) || "10:00";
  const crewId = clean(input.crewId, 36) || null;
  const weekends = input.weekends === "on";
  if (!DAY.test(start)) problems.push("Pick the first day.");
  else if (start < options.today) problems.push("The first day can't be in the past.");
  if (!Number.isFinite(days) || days < 1 || days > 30) problems.push("Number of days has to be 1 to 30.");
  if (!isWorkTrade(trade)) problems.push("Pick the trade.");
  if (!TIME.test(from) || !TIME.test(to) || to <= from)
    problems.push("The arrival window should be like 8:00 to 10:00.");
  if (problems.length) return problems;
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1", [jobId]);
  if (job === null) return ["That job wasn't found."];
  if (job.stage === "lost" || job.stage === "closed") return ["This job is closed."];
  if (crewId) {
    const crew = await tx.one("SELECT 1 FROM crews WHERE id = $1 AND active", [crewId]);
    if (crew === null) return ["Pick a crew from the list."];
  }
  const dates: string[] = [];
  for (let d = start; dates.length < days; d = addDaysIso(d, 1)) {
    const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
    const holiday = usHolidays(Number(d.slice(0, 4))).has(d);
    if (d === start || weekends || (dow !== 0 && dow !== 6 && !holiday)) dates.push(d);
  }
  for (const d of dates) {
    await tx.query(
      `INSERT INTO job_work_days (job_id, day, trade, crew_id, arrive_from, arrive_to, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (tenant_id, job_id, day, trade) DO UPDATE SET crew_id = EXCLUDED.crew_id,
         arrive_from = EXCLUDED.arrive_from, arrive_to = EXCLUDED.arrive_to, note = EXCLUDED.note,
         status = 'scheduled', updated_at = now()`,
      [jobId, d, trade, crewId, from, to, clean(input.note, 300), options.actorUserId ?? null],
    );
  }
  await tx.query("UPDATE jobs SET updated_at = now() WHERE id = $1", [jobId]);
  await audit(tx, options.actorUserId, "work_days.added", jobId, { trade, dates });
  return [];
}

/** Marks a work day done, or takes it off the schedule. */
export async function setWorkDayStatus(
  tx: TenantTx,
  input: { jobId: string; workDayId: string; status: "done" | "cancelled" | "scheduled"; actorUserId?: string },
): Promise<void> {
  mustBeRestoration(tx);
  const rows = await tx.query(
    "UPDATE job_work_days SET status = $3, updated_at = now() WHERE id = $1 AND job_id = $2 RETURNING id",
    [input.workDayId, input.jobId, input.status],
  );
  if (rows.length === 0) throw new Error("That day wasn't found.");
  await audit(tx, input.actorUserId, `work_day.${input.status}`, input.jobId, { workDayId: input.workDayId });
}

// ---------- Night-before homeowner text ----------

function timeLabel(t: string): string {
  const [h = 0, m = 0] = t.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${suffix}` : `${h12}:${String(m).padStart(2, "0")}${suffix}`;
}

/**
 * Writes tomorrow's text to every homeowner with work scheduled: who's coming, for what, and the
 * arrival window. Each text waits in the Outbox for the office's OK. Safe to run more than once:
 * a homeowner gets one text per day, updated if the schedule changed.
 */
export async function queueTomorrowTexts(tx: TenantTx, input: { tomorrow: string }): Promise<{ queued: number }> {
  mustBeRestoration(tx);
  if (!DAY.test(input.tomorrow)) throw new Error("Bad date.");
  const days = await workDaysBetween(tx, input.tomorrow, input.tomorrow);
  const byJob = new Map<string, ScheduledDay[]>();
  for (const d of days.filter((x) => x.status === "scheduled")) byJob.set(d.jobId, [...(byJob.get(d.jobId) ?? []), d]);
  const company = await tx.one<{ company_name: string }>("SELECT company_name FROM tenant_settings");
  const when = new Date(`${input.tomorrow}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  let queued = 0;
  for (const [jobId, list] of byJob) {
    const who = await tx.one<{ name: string; phone: string | null; email: string | null }>(
      "SELECT c.name, c.phone, c.email FROM jobs j JOIN customers c ON c.id = j.customer_id WHERE j.id = $1",
      [jobId],
    );
    if (who === null) continue;
    const first = who.name.split(" ")[0] ?? who.name;
    const earliest = list.reduce((a, b) => (b.arriveFrom < a.arriveFrom ? b : a));
    const latest = list.reduce((a, b) => (b.arriveTo > a.arriveTo ? b : a));
    const trades = [...new Set(list.map((d) => WORK_TRADES[d.trade].toLowerCase()))];
    const body = [
      `Hi ${first}, this is ${company?.company_name ?? "your contractor"}.`,
      `Tomorrow, ${when}: ${trades.join(", ")}.`,
      `The crew will arrive between ${timeLabel(earliest.arriveFrom)} and ${timeLabel(latest.arriveTo)}.`,
      "Reply here if anything changes on your end.",
    ].join(" ");
    const to = who.phone ?? who.email;
    // One text per homeowner per day: replace any earlier version still waiting.
    await tx.query(
      `UPDATE outbox SET status = 'cancelled', reason = 'Replaced by an updated schedule.'
        WHERE job_id = $1 AND kind = 'homeowner_work_schedule' AND subject = $2
          AND status IN ('waiting_approval', 'ready', 'needs_setup')`,
      [jobId, `Work schedule ${input.tomorrow}`],
    );
    await tx.query(
      `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason)
       VALUES ($1, 'homeowner_work_schedule', $2, $3, $4, $5, $6, $7, $8)`,
      [
        jobId,
        who.phone ? "sms" : "email",
        who.name,
        to,
        `Work schedule ${input.tomorrow}`,
        body,
        to ? "waiting_approval" : "needs_setup",
        to ? "" : "Add the homeowner's mobile number to text them.",
      ],
    );
    queued += 1;
  }
  return { queued };
}

// ---------- Estimate prices ----------

export type RestorationEstimateSettings = { overheadPct: number; profitPct: number; taxPct: number };
export const DEFAULT_ESTIMATE_SETTINGS: RestorationEstimateSettings = { overheadPct: 10, profitPct: 10, taxPct: 0 };

export async function getEstimateSettings(tx: TenantTx): Promise<RestorationEstimateSettings> {
  const r = await tx.one<{ overhead_pct: string; profit_pct: string; tax_pct: string }>(
    "SELECT overhead_pct, profit_pct, tax_pct FROM restoration_estimate_settings",
  );
  return r === null
    ? DEFAULT_ESTIMATE_SETTINGS
    : { overheadPct: Number(r.overhead_pct), profitPct: Number(r.profit_pct), taxPct: Number(r.tax_pct) };
}

/**
 * The company's Restoration price book: the sample book with the company's own prices on top.
 * `placeholder` stays true until every item has a company price.
 */
export async function getRestorationPriceBook(
  tx: TenantTx,
): Promise<PriceBook & { pricedCount: number; ownSkus: string[] }> {
  const rows = await tx.query<{ sku: string; material_cents: number; labor_cents: number }>(
    "SELECT sku, material_cents, labor_cents FROM restoration_prices",
  );
  const own = new Map(rows.map((r) => [r.sku, r]));
  const items = Object.fromEntries(
    Object.entries(PLACEHOLDER_PRICE_BOOK.items).map(([sku, item]) => {
      const p = own.get(sku);
      return [sku, p ? { ...item, materialCents: p.material_cents, laborCents: p.labor_cents } : item];
    }),
  );
  const pricedCount = Object.keys(items).filter((sku) => own.has(sku)).length;
  return {
    ...PLACEHOLDER_PRICE_BOOK,
    items,
    markupPct: 0,
    placeholder: pricedCount < Object.keys(items).length,
    pricedCount,
    ownSkus: [...own.keys()],
  };
}

function parseDollars(v: unknown): number | null {
  const s = typeof v === "string" ? v.replace(/[$,\s]/g, "") : "";
  if (s === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
}

/** Saves the company's prices and its overhead, profit and tax. Returns problems in plain words. */
export async function saveRestorationPrices(
  tx: TenantTx,
  input: {
    prices: Record<string, { material: unknown; labor: unknown }>;
    overheadPct: unknown;
    profitPct: unknown;
    taxPct: unknown;
  },
  options: { actorUserId?: string },
): Promise<string[]> {
  mustBeRestoration(tx);
  const problems: string[] = [];
  const rows: { sku: string; material: number; labor: number }[] = [];
  for (const [sku, p] of Object.entries(input.prices)) {
    const item = PLACEHOLDER_PRICE_BOOK.items[sku];
    if (item === undefined) continue;
    const material = parseDollars(p.material);
    const labor = parseDollars(p.labor);
    if (material === null && labor === null) continue;
    if (Number.isNaN(material) || Number.isNaN(labor) || (material ?? 0) > 10_000_000 || (labor ?? 0) > 10_000_000) {
      problems.push(`${item.description}: enter prices like 12.50.`);
      continue;
    }
    rows.push({ sku, material: material ?? 0, labor: labor ?? 0 });
  }
  const pct = (v: unknown, label: string, max: number) => {
    const n = Number(typeof v === "string" ? v.replace("%", "").trim() : v);
    if (!Number.isFinite(n) || n < 0 || n > max) {
      problems.push(`${label} has to be between 0 and ${max}%.`);
      return 0;
    }
    return Math.round(n * 1000) / 1000;
  };
  const overhead = pct(input.overheadPct, "Overhead", 50);
  const profit = pct(input.profitPct, "Profit", 50);
  const tax = pct(input.taxPct, "Sales tax", 20);
  if (problems.length) return problems;
  for (const r of rows) {
    await tx.query(
      `INSERT INTO restoration_prices (sku, material_cents, labor_cents, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, sku) DO UPDATE SET material_cents = EXCLUDED.material_cents,
         labor_cents = EXCLUDED.labor_cents, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [r.sku, r.material, r.labor, options.actorUserId ?? null],
    );
  }
  await tx.query(
    `INSERT INTO restoration_estimate_settings (overhead_pct, profit_pct, tax_pct, updated_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id) DO UPDATE SET overhead_pct = EXCLUDED.overhead_pct, profit_pct = EXCLUDED.profit_pct,
       tax_pct = EXCLUDED.tax_pct, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [overhead, profit, tax, options.actorUserId ?? null],
  );
  await audit(tx, options.actorUserId, "restoration_prices.saved", null, { items: rows.length, overhead, profit, tax });
  return [];
}

// ---------- Work authorization (the Restoration "sale") ----------

/**
 * Records the signed work authorization: the date the homeowner signed and the contract price
 * (usually the estimate's replacement cost or the approved insurance scope). Change orders stay
 * on top of it. Returns problems in plain words.
 */
export async function saveWorkAuthorization(
  tx: TenantTx,
  jobId: string,
  input: { signedOn: unknown; price: unknown },
  options: { today: string; actorUserId?: string },
): Promise<string[]> {
  mustBeRestoration(tx);
  const problems: string[] = [];
  const signedOn = clean(input.signedOn, 10);
  const priceCents = parseDollars(input.price);
  if (!DAY.test(signedOn)) problems.push("Enter the date the homeowner signed.");
  else if (signedOn > options.today) problems.push("The signed date can't be in the future.");
  if (priceCents === null || Number.isNaN(priceCents) || priceCents <= 0 || priceCents > 100_000_000) {
    problems.push("Enter the contract price like 18,450.00.");
  }
  if (problems.length) return problems;
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1", [jobId]);
  if (job === null) return ["That job wasn't found."];
  if (["invoiced", "depreciation_release", "closed", "lost"].includes(job.stage)) {
    return ["This job is past the point where the authorization can change."];
  }
  await tx.query(
    `UPDATE jobs SET contract_signed_on = $2, base_price_cents = $3::integer,
            price_cents = $3::integer + COALESCE((SELECT sum(price_cents) FROM job_change_orders WHERE job_id = $1 AND voided_at IS NULL), 0),
            updated_at = now()
      WHERE id = $1`,
    [jobId, signedOn, priceCents],
  );
  await audit(tx, options.actorUserId, "work_authorization.saved", jobId, { signedOn, priceCents });
  return [];
}
