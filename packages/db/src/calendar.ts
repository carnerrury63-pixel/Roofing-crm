import { recordStageChange } from "./jobs.js";
import { randomBytes } from "node:crypto";
import type { TenantTx } from "./tenant-db.js";

export type CalendarSettings = {
  /** 0 = Sunday ... 6 = Saturday. */
  workDays: number[];
  jobsPerDay: number;
  leadDays: number;
  /** False until the contractor saves the calendar once; no dates are offered before that. */
  configured: boolean;
};

export const DEFAULT_CALENDAR: CalendarSettings = {
  workDays: [1, 2, 3, 4, 5],
  jobsPerDay: 1,
  leadDays: 5,
  configured: false,
};
export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const OFFER_DAYS_VALID = 14;
/** Saved as a blocked day's reason, it means "this holiday is a work day after all". */
export const OPEN_HOLIDAY = "__open__";
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Calendar math on plain dates (YYYY-MM-DD), so time zones never shift a day. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** "Tue, Jan 6" */
export function dayLabel(day: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(
    new Date(`${day}T00:00:00Z`),
  );
}

export async function getCalendar(tx: TenantTx): Promise<CalendarSettings> {
  const row = await tx.one<{ work_days: number[]; jobs_per_day: number; lead_days: number }>(
    "SELECT work_days, jobs_per_day, lead_days FROM install_calendar",
  );
  if (row === null) return DEFAULT_CALENDAR;
  return {
    workDays: [...row.work_days].sort((a, b) => a - b),
    jobsPerDay: row.jobs_per_day,
    leadDays: row.lead_days,
    configured: true,
  };
}

export type CalendarInput = { workDays: number[]; jobsPerDay: number; leadDays: number };

export function calendarProblems(input: CalendarInput): string[] {
  const problems: string[] = [];
  const days = [...new Set(input.workDays)];
  if (days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    problems.push("Pick at least one work day.");
  }
  if (!Number.isInteger(input.jobsPerDay) || input.jobsPerDay < 1 || input.jobsPerDay > 50) {
    problems.push("Installs per day must be a whole number from 1 to 50.");
  }
  if (!Number.isInteger(input.leadDays) || input.leadDays < 0 || input.leadDays > 120) {
    problems.push("Days before the first install must be a whole number from 0 to 120.");
  }
  return problems;
}

export async function saveCalendar(tx: TenantTx, input: CalendarInput, actorUserId?: string): Promise<string[]> {
  const problems = calendarProblems(input);
  if (problems.length > 0) return problems;
  const days = [...new Set(input.workDays)].sort((a, b) => a - b);
  await tx.query(
    `INSERT INTO install_calendar (work_days, jobs_per_day, lead_days) VALUES ($1, $2, $3)
     ON CONFLICT (tenant_id, division) DO UPDATE
       SET work_days = EXCLUDED.work_days, jobs_per_day = EXCLUDED.jobs_per_day,
           lead_days = EXCLUDED.lead_days, updated_at = now()`,
    [days, input.jobsPerDay, input.leadDays],
  );
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, data) VALUES ($1, 'calendar.saved', 'install_calendar', $2)",
    [actorUserId ?? null, JSON.stringify({ workDays: days, jobsPerDay: input.jobsPerDay, leadDays: input.leadDays })],
  );
  return [];
}

export async function blockDay(tx: TenantTx, day: string, reason: string): Promise<boolean> {
  if (!ISO.test(day)) return false;
  await tx.query(
    `INSERT INTO install_blocked_days (day, reason) VALUES ($1, $2)
     ON CONFLICT (tenant_id, division, day) DO UPDATE SET reason = EXCLUDED.reason`,
    [day, reason.trim().slice(0, 80)],
  );
  return true;
}

export async function unblockDay(tx: TenantTx, day: string): Promise<void> {
  if (ISO.test(day)) await tx.query("DELETE FROM install_blocked_days WHERE day = $1", [day]);
}

/** nth weekday (0 = Sun) of a month, or the last one when n is -1. Month is 1-12. */
function nthWeekday(year: number, month: number, dow: number, n: number): string {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return new Date(Date.UTC(year, month - 1, 1 + ((dow - first + 7) % 7) + (n - 1) * 7)).toISOString().slice(0, 10);
  }
  const last = new Date(Date.UTC(year, month, 0));
  const back = (last.getUTCDay() - dow + 7) % 7;
  return new Date(Date.UTC(year, month - 1, last.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** Major US holidays, never offered to homeowners unless the contractor opens the day. */
export function usHolidays(year: number): Map<string, string> {
  return new Map([
    [`${year}-01-01`, "New Year's Day"],
    [nthWeekday(year, 5, 1, -1), "Memorial Day"],
    [`${year}-07-04`, "Independence Day"],
    [nthWeekday(year, 9, 1, 1), "Labor Day"],
    [nthWeekday(year, 11, 4, 4), "Thanksgiving"],
    [addDays(nthWeekday(year, 11, 4, 4), 1), "Day after Thanksgiving"],
    [`${year}-12-24`, "Christmas Eve"],
    [`${year}-12-25`, "Christmas Day"],
  ]);
}

export type CalendarDay = {
  day: string;
  workDay: boolean;
  blocked: string | null;
  booked: { jobId: string; label: string }[];
  open: boolean;
};

/** Every day in a range with what's on it: installs booked, blocked days, and whether it's open. */
export async function calendarDays(tx: TenantTx, from: string, days: number): Promise<CalendarDay[]> {
  const to = addDays(from, days - 1);
  const settings = await getCalendar(tx);
  const [blocked, booked] = await Promise.all([
    tx.query<{ day: string; reason: string }>(
      "SELECT to_char(day, 'YYYY-MM-DD') AS day, reason FROM install_blocked_days WHERE day BETWEEN $1 AND $2",
      [from, to],
    ),
    tx.query<{ day: string; job_id: string; label: string }>(
      `SELECT to_char(j.install_date, 'YYYY-MM-DD') AS day, j.id AS job_id,
              COALESCE('#' || j.job_number::text || ' ', '') || c.name || ' · ' || p.city
                || COALESCE(' · ' || cr.name, '') AS label
         FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
         LEFT JOIN crews cr ON cr.id = j.crew_id
        WHERE j.install_date BETWEEN $1 AND $2 AND j.stage NOT IN ('lost')
        ORDER BY j.job_number NULLS LAST`,
      [from, to],
    ),
  ]);
  // Holidays are off unless the contractor opened them (a blocked-days row with reason "open").
  const blockedBy = new Map<string, string>();
  for (const y of new Set([from.slice(0, 4), to.slice(0, 4)])) {
    for (const [day, name] of usHolidays(Number(y))) if (day >= from && day <= to) blockedBy.set(day, name);
  }
  for (const b of blocked) {
    if (b.reason === OPEN_HOLIDAY) blockedBy.delete(b.day);
    else blockedBy.set(b.day, b.reason || "Blocked");
  }
  const out: CalendarDay[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(from, i);
    const onDay = booked.filter((b) => b.day === day).map((b) => ({ jobId: b.job_id, label: b.label }));
    const workDay = settings.workDays.includes(weekday(day));
    const block = blockedBy.get(day) ?? null;
    out.push({
      day,
      workDay,
      blocked: block,
      booked: onDay,
      open: workDay && block === null && onDay.length < settings.jobsPerDay,
    });
  }
  return out;
}

/** The next open install days, starting after the lead time. */
export async function openDates(
  tx: TenantTx,
  input: { today: string; count?: number; searchDays?: number },
): Promise<string[]> {
  const settings = await getCalendar(tx);
  const start = addDays(input.today, Math.max(1, settings.leadDays));
  const days = await calendarDays(tx, start, input.searchDays ?? 120);
  return days
    .filter((d) => d.open)
    .slice(0, input.count ?? 3)
    .map((d) => d.day);
}

export type InstallOffer = {
  id: string;
  token: string;
  dates: string[];
  pickedDay: string | null;
  expiresAt: Date;
  cancelled: boolean;
  createdAt: Date;
};

export type OfferResult = { ok: true; offer: InstallOffer } | { ok: false; problem: string };

/**
 * Picks the next three open days and makes a private link for the homeowner. Any earlier
 * unpicked offer for the job stops working, so only one set of dates is ever live.
 */
export async function offerInstallDates(
  tx: TenantTx,
  input: { jobId: string; today: string; actorUserId?: string },
): Promise<OfferResult> {
  const settings = await getCalendar(tx);
  if (!settings.configured) return { ok: false, problem: "Set up the install calendar first." };
  const dates = await openDates(tx, { today: input.today });
  if (dates.length === 0) return { ok: false, problem: "There are no open install days in the next four months." };
  await tx.query(
    "UPDATE install_offers SET cancelled_at = now() WHERE job_id = $1 AND picked_day IS NULL AND cancelled_at IS NULL",
    [input.jobId],
  );
  const token = randomBytes(32).toString("base64url");
  const row = await tx.one<{ id: string; expires_at: Date; created_at: Date }>(
    `INSERT INTO install_offers (job_id, token, dates, expires_at, created_by)
     VALUES ($1, $2, $3::date[], now() + make_interval(days => $4), $5) RETURNING id, expires_at, created_at`,
    [input.jobId, token, dates, OFFER_DAYS_VALID, input.actorUserId ?? null],
  );
  if (row === null) throw new Error("Offer insert returned nothing.");
  return {
    ok: true,
    offer: {
      id: row.id,
      token,
      dates,
      pickedDay: null,
      expiresAt: row.expires_at,
      cancelled: false,
      createdAt: row.created_at,
    },
  };
}

export async function latestOffer(tx: TenantTx, jobId: string): Promise<InstallOffer | null> {
  const r = await tx.one<{
    id: string;
    token: string;
    dates: string[];
    picked_day: string | null;
    expires_at: Date;
    cancelled_at: Date | null;
    created_at: Date;
  }>(
    `SELECT id, token, array(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(dates) d ORDER BY d) AS dates,
            to_char(picked_day, 'YYYY-MM-DD') AS picked_day, expires_at, cancelled_at, created_at
       FROM install_offers WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [jobId],
  );
  if (r === null) return null;
  return {
    id: r.id,
    token: r.token,
    dates: r.dates,
    pickedDay: r.picked_day,
    expiresAt: r.expires_at,
    cancelled: r.cancelled_at !== null,
    createdAt: r.created_at,
  };
}

export type OfferView = {
  companyName: string;
  primaryColor: string;
  customerFirstName: string;
  address: string;
  state: "open" | "picked" | "expired" | "replaced";
  pickedDay: string | null;
  dates: { day: string; label: string; available: boolean }[];
};

/** What the homeowner sees on their link. Runs inside the offer's own company and division. */
export async function viewOffer(tx: TenantTx, token: string, now = new Date()): Promise<OfferView | null> {
  const r = await tx.one<{
    job_id: string;
    dates: string[];
    picked_day: string | null;
    expires_at: Date;
    cancelled_at: Date | null;
    customer_name: string;
    street: string;
    city: string;
    company_name: string;
    primary_color: string;
  }>(
    `SELECT o.job_id, array(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(o.dates) d ORDER BY d) AS dates,
            to_char(o.picked_day, 'YYYY-MM-DD') AS picked_day, o.expires_at, o.cancelled_at,
            c.name AS customer_name, p.street, p.city, t.company_name, t.primary_color
       FROM install_offers o JOIN jobs j ON j.id = o.job_id JOIN customers c ON c.id = j.customer_id
       JOIN properties p ON p.id = j.property_id CROSS JOIN tenant_settings t
      WHERE o.token = $1`,
    [token],
  );
  if (r === null) return null;
  const first = r.dates[0] ?? "";
  const days = first ? await calendarDays(tx, first, 120) : [];
  const openOn = new Set(days.filter((d) => d.open).map((d) => d.day));
  const state: OfferView["state"] = r.picked_day
    ? "picked"
    : r.cancelled_at
      ? "replaced"
      : r.expires_at.getTime() <= now.getTime()
        ? "expired"
        : "open";
  return {
    companyName: r.company_name,
    primaryColor: r.primary_color,
    customerFirstName: r.customer_name.split(" ")[0] ?? "",
    address: `${r.street}, ${r.city}`,
    state,
    pickedDay: r.picked_day,
    dates: r.dates.map((day) => ({ day, label: dayLabel(day), available: openOn.has(day) })),
  };
}

export type PickResult = { ok: true; day: string } | { ok: false; problem: string };

/**
 * The homeowner picks one of their dates. It's checked again at that moment, since
 * another homeowner may have taken the last spot that day.
 */
export async function pickInstallDate(
  tx: TenantTx,
  input: { token: string; day: string; now?: Date },
): Promise<PickResult> {
  const now = input.now ?? new Date();
  const offer = await tx.one<{
    id: string;
    job_id: string;
    dates: string[];
    picked_day: string | null;
    expires_at: Date;
    cancelled_at: Date | null;
  }>(
    `SELECT id, job_id, array(SELECT to_char(d, 'YYYY-MM-DD') FROM unnest(dates) d) AS dates,
            to_char(picked_day, 'YYYY-MM-DD') AS picked_day, expires_at, cancelled_at
       FROM install_offers WHERE token = $1 FOR UPDATE`,
    [input.token],
  );
  if (offer === null) return { ok: false, problem: "This link isn't valid." };
  if (offer.picked_day) return { ok: false, problem: "A date was already picked." };
  if (offer.cancelled_at) return { ok: false, problem: "These dates were replaced. Use the newest link we sent you." };
  if (offer.expires_at.getTime() <= now.getTime())
    return { ok: false, problem: "These dates have expired. Ask us for new ones." };
  if (!offer.dates.includes(input.day)) return { ok: false, problem: "Pick one of the dates shown." };
  // Lock the job, then count that day again: two homeowners can't both take the last spot.
  await tx.query("SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE", [offer.job_id]);
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('install:' || $1))", [input.day]);
  const [day] = await calendarDays(tx, input.day, 1);
  if (!day?.open) return { ok: false, problem: "That day just filled up. Please pick another." };
  await tx.query("UPDATE install_offers SET picked_day = $2, picked_at = $3 WHERE id = $1", [offer.id, input.day, now]);
  await tx.query("UPDATE jobs SET install_date = $2, updated_at = now() WHERE id = $1", [offer.job_id, input.day]);
  await tx.query("INSERT INTO audit_log (action, entity, entity_id, data) VALUES ('install.picked', 'job', $1, $2)", [
    offer.job_id,
    JSON.stringify({ day: input.day, by: "homeowner" }),
  ]);
  // Crew and supplier already set: the homeowner's pick is the last piece, so the job is Scheduled.
  const ready = await tx.one<{ ok: boolean }>(
    "SELECT (stage = 'ready' AND crew_id IS NOT NULL AND supplier_id IS NOT NULL) AS ok FROM jobs WHERE id = $1",
    [offer.job_id],
  );
  if (ready?.ok) {
    await recordStageChange(tx, {
      jobId: offer.job_id,
      from: "ready",
      to: "scheduled",
      warnings: ["Scheduled when the homeowner picked the install date."],
    });
  }
  return { ok: true, day: input.day };
}
