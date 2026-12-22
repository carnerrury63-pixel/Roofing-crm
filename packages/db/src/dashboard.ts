import { booksSummary, type BooksSummary } from "./books.js";
import type { TenantTx } from "./tenant-db.js";

export type RepLine = {
  repId: string;
  name: string;
  leads: number;
  sold: number;
  lost: number;
  revenueCents: number;
  profitCents: number;
  commissionCents: number;
};

export type StuckJob = {
  jobId: string;
  jobNumber: number | null;
  customerName: string;
  stage: string;
  days: number;
};

export type JobLine = {
  jobId: string;
  jobNumber: number | null;
  customerName: string;
  stage: string;
  /** Install date (YYYY-MM-DD) where it matters. */
  date: string | null;
};

export type DashboardFilters = { onlyRepId?: string; track?: "retail" | "insurance" };

export type Dashboard = {
  range: { from: string; to: string };
  filters: DashboardFilters;
  books: BooksSummary;
  /** Jobs created in the range. */
  leads: number;
  /** Jobs that moved to Lost in the range. */
  lost: number;
  /** Money actually received in the range (refunds count against it), whatever month the job sold. */
  cashInCents: number;
  /** Leads in the range by where they came from, with how many of them sold. */
  sources: { source: string; leads: number; sold: number }[];
  /** The 12 months ending with the range's last month: sales (by sale date), profit, money received. */
  months: { month: string; soldCents: number; profitCents: number; cashCents: number; jobs: number }[];
  /** Open jobs by step, with the contract value of the ones that have a price. */
  pipeline: { stage: string; jobs: number; valueCents: number }[];
  reps: RepLine[];
  /** Open jobs that haven't moved in `stuckDays` days, oldest first. */
  stuck: StuckJob[];
  stuckDays: number;
  /** Sold and waiting for an install date. */
  awaitingSchedule: JobLine[];
  awaitingScheduleCount: number;
  /** Installs in the next 14 days. */
  upcoming: JobLine[];
  /** Material orders open on jobs not yet complete. */
  openOrders: { count: number; totalCents: number };
  /** Everything owed by homeowners on sold jobs, any sale date, by how long since the sale. */
  receivables: { totalCents: number; jobs: number; buckets: { label: string; cents: number; jobs: number }[] };
  /** Commission earned and not yet paid, any sale date. */
  commissionOwedCents: number;
};

const n = (v: unknown) => Number(v ?? 0);
const PAST_SALE_OPEN = ["sold", "claim_filed", "adjuster_meeting", "scope_received", "supplement", "ready"];

function monthsEnding(to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${to.slice(0, 7)}-01T12:00:00Z`);
  for (let i = 11; i >= 0; i--) {
    const m = new Date(d);
    m.setUTCMonth(d.getUTCMonth() - i);
    out.push(m.toISOString().slice(0, 7));
  }
  return out;
}

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/**
 * The owner's numbers for a date range, in the company's own time zone. Sales figures come from
 * Books so the two pages always agree; every count here can be traced to the jobs behind it.
 */
export async function dashboardSummary(
  tx: TenantTx,
  range: { from: string; to: string },
  options: DashboardFilters & { stuckDays?: number; today?: string } = {},
): Promise<Dashboard> {
  const stuckDays = options.stuckDays ?? 14;
  const rep = options.onlyRepId ?? null;
  const track = options.track ?? null;
  const filters: DashboardFilters = { ...(rep ? { onlyRepId: rep } : {}), ...(track ? { track } : {}) };
  const books = await booksSummary(tx, range, filters);
  const today = options.today ?? range.to;
  // Every sale ever, for what's still owed (to homeowners and to reps) and the 12-month chart.
  const allTime = await booksSummary(tx, { from: "2000-01-01", to: "2999-12-31" }, filters);

  const counts = await tx.one<{ leads: string; lost: string; cash: string }>(
    `SELECT
       (SELECT count(*) FROM jobs j CROSS JOIN tenant_settings s
         WHERE (j.created_at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date
           AND ($3::uuid IS NULL OR j.sales_rep_id = $3) AND ($4::text IS NULL OR j.track = $4)) AS leads,
       (SELECT count(DISTINCT e.job_id) FROM stage_events e JOIN jobs j ON j.id = e.job_id CROSS JOIN tenant_settings s
         WHERE e.to_stage = 'lost' AND j.stage = 'lost'
           AND (e.at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date
           AND ($3::uuid IS NULL OR j.sales_rep_id = $3) AND ($4::text IS NULL OR j.track = $4)) AS lost,
       (SELECT COALESCE(sum(p.amount_cents), 0) FROM job_payments p JOIN jobs j ON j.id = p.job_id
         WHERE p.voided_at IS NULL AND p.received_on BETWEEN $1::date AND $2::date
           AND ($3::uuid IS NULL OR j.sales_rep_id = $3) AND ($4::text IS NULL OR j.track = $4)) AS cash`,
    [range.from, range.to, rep, track],
  );

  const sourceRows = await tx.query<{ source: string; leads: string; sold: string }>(
    `SELECT COALESCE(NULLIF(initcap(lower(trim(j.source))), ''), 'Not given') AS source, count(*) AS leads,
            count(*) FILTER (WHERE j.job_number IS NOT NULL AND j.stage <> 'lost') AS sold
       FROM jobs j CROSS JOIN tenant_settings s
      WHERE (j.created_at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date
        AND ($3::uuid IS NULL OR j.sales_rep_id = $3) AND ($4::text IS NULL OR j.track = $4)
      GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 12`,
    [range.from, range.to, rep, track],
  );

  const monthKeys = monthsEnding(range.to);
  const cashByMonth = await tx.query<{ m: string; cash: string }>(
    `SELECT to_char(p.received_on, 'YYYY-MM') AS m, sum(p.amount_cents) AS cash
       FROM job_payments p JOIN jobs j ON j.id = p.job_id
      WHERE p.voided_at IS NULL AND p.received_on >= $1::date AND p.received_on < ($2::date + interval '1 month')
        AND ($3::uuid IS NULL OR j.sales_rep_id = $3) AND ($4::text IS NULL OR j.track = $4)
      GROUP BY 1`,
    [`${monthKeys[0]}-01`, `${monthKeys[11]}-01`, rep, track],
  );
  const months = monthKeys.map((month) => {
    const rows = allTime.rows.filter((r) => r.soldOn?.startsWith(month));
    return {
      month,
      soldCents: rows.reduce((s, r) => s + r.priceCents, 0),
      profitCents: rows.reduce((s, r) => s + r.profitCents, 0),
      cashCents: n(cashByMonth.find((c) => c.m === month)?.cash),
      jobs: rows.length,
    };
  });

  const pipeline = await tx.query<{ stage: string; jobs: string; value: string }>(
    `SELECT stage, count(*) AS jobs, COALESCE(sum(price_cents), 0) AS value
       FROM jobs WHERE stage NOT IN ('closed', 'lost')
        AND ($1::uuid IS NULL OR sales_rep_id = $1) AND ($2::text IS NULL OR track = $2)
      GROUP BY stage`,
    [rep, track],
  );

  const repLeads = await tx.query<{ rep_id: string; name: string; leads: string; lost: string }>(
    `SELECT u.id AS rep_id, u.name,
            count(*) FILTER (WHERE (j.created_at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date) AS leads,
            count(*) FILTER (WHERE j.stage = 'lost' AND EXISTS (
              SELECT 1 FROM stage_events e WHERE e.job_id = j.id AND e.to_stage = 'lost'
                AND (e.at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date)) AS lost
       FROM jobs j JOIN users u ON u.id = j.sales_rep_id CROSS JOIN tenant_settings s
      WHERE ($3::uuid IS NULL OR j.sales_rep_id = $3) AND ($4::text IS NULL OR j.track = $4)
      GROUP BY u.id, u.name`,
    [range.from, range.to, rep, track],
  );
  const reps = new Map<string, RepLine>();
  const blank = (repId: string, name: string): RepLine => ({
    repId,
    name,
    leads: 0,
    sold: 0,
    lost: 0,
    revenueCents: 0,
    profitCents: 0,
    commissionCents: 0,
  });
  for (const r of repLeads) reps.set(r.rep_id, { ...blank(r.rep_id, r.name), leads: n(r.leads), lost: n(r.lost) });
  for (const row of books.rows) {
    if (!row.repId) continue;
    const line = reps.get(row.repId) ?? blank(row.repId, row.repName ?? "");
    line.sold += 1;
    line.revenueCents += row.priceCents;
    line.profitCents += row.profitCents;
    line.commissionCents += row.commissionCents;
    reps.set(row.repId, line);
  }

  const lastMove = `COALESCE((SELECT max(e.at) FROM stage_events e WHERE e.job_id = j.id), j.created_at)`;
  const stuck = await tx.query<{ id: string; job_number: number | null; name: string; stage: string; days: string }>(
    `SELECT j.id, j.job_number, c.name, j.stage, (now()::date - ${lastMove}::date) AS days
       FROM jobs j JOIN customers c ON c.id = j.customer_id
      WHERE j.stage NOT IN ('closed', 'lost') AND ($2::uuid IS NULL OR j.sales_rep_id = $2)
        AND ($3::text IS NULL OR j.track = $3) AND ${lastMove} < now() - make_interval(days => $1)
      ORDER BY days DESC, j.created_at LIMIT 15`,
    [stuckDays, rep, track],
  );

  type L = { id: string; job_number: number | null; name: string; stage: string; date: string | null };
  const toLine = (r: L): JobLine => ({
    jobId: r.id,
    jobNumber: r.job_number,
    customerName: r.name,
    stage: r.stage,
    date: r.date,
  });
  const awaiting = await tx.query<L & { total: string }>(
    `SELECT j.id, j.job_number, c.name, j.stage, NULL::text AS date, count(*) OVER () AS total
       FROM jobs j JOIN customers c ON c.id = j.customer_id
      WHERE j.stage = ANY($1::text[]) AND j.install_date IS NULL
        AND ($2::uuid IS NULL OR j.sales_rep_id = $2) AND ($3::text IS NULL OR j.track = $3)
      ORDER BY j.job_number NULLS LAST LIMIT 10`,
    [PAST_SALE_OPEN, rep, track],
  );
  const upcoming = await tx.query<L>(
    `SELECT j.id, j.job_number, c.name, j.stage, j.install_date::text AS date
       FROM jobs j JOIN customers c ON c.id = j.customer_id
      WHERE j.install_date BETWEEN $1::date AND $1::date + 14 AND j.stage NOT IN ('lost', 'closed', 'complete', 'invoiced')
        AND ($2::uuid IS NULL OR j.sales_rep_id = $2) AND ($3::text IS NULL OR j.track = $3)
      ORDER BY j.install_date, j.job_number LIMIT 15`,
    [today, rep, track],
  );
  const orders = await tx.one<{ n: string; total: string }>(
    `SELECT count(*) AS n, COALESCE(sum(p.total_cents), 0) AS total
       FROM purchase_orders p JOIN jobs j ON j.id = p.job_id
      WHERE p.status = 'open' AND j.stage NOT IN ('complete', 'invoiced', 'depreciation_release', 'closed', 'lost')
        AND ($1::uuid IS NULL OR j.sales_rep_id = $1) AND ($2::text IS NULL OR j.track = $2)`,
    [rep, track],
  );

  // Owed by homeowners: sold jobs with a balance, aged from the sale date.
  const owed = allTime.rows.filter((r) => r.balanceCents > 0);
  const BUCKETS: [string, number, number][] = [
    ["0–30 days", 0, 30],
    ["31–60 days", 31, 60],
    ["61–90 days", 61, 90],
    ["Over 90 days", 91, Number.POSITIVE_INFINITY],
  ];
  const buckets = BUCKETS.map(([label, lo, hi]) => {
    const inB = owed.filter((r) => {
      const age = r.soldOn ? daysBetween(r.soldOn, today) : 0;
      return age >= lo && age <= hi;
    });
    return { label, cents: inB.reduce((s, r) => s + r.balanceCents, 0), jobs: inB.length };
  });

  return {
    range,
    filters,
    books,
    leads: n(counts?.leads),
    lost: n(counts?.lost),
    cashInCents: n(counts?.cash),
    sources: sourceRows.map((r) => ({ source: r.source, leads: n(r.leads), sold: n(r.sold) })),
    months,
    pipeline: pipeline.map((p) => ({ stage: p.stage, jobs: n(p.jobs), valueCents: n(p.value) })),
    reps: [...reps.values()]
      .filter((r) => r.leads + r.sold + r.lost > 0)
      .sort((a, b) => b.revenueCents - a.revenueCents || b.sold - a.sold || a.name.localeCompare(b.name)),
    stuck: stuck.map((s) => ({
      jobId: s.id,
      jobNumber: s.job_number,
      customerName: s.name,
      stage: s.stage,
      days: n(s.days),
    })),
    stuckDays,
    awaitingSchedule: awaiting.map(toLine),
    awaitingScheduleCount: n(awaiting[0]?.total),
    upcoming: upcoming.map(toLine),
    openOrders: { count: n(orders?.n), totalCents: n(orders?.total) },
    receivables: { totalCents: owed.reduce((s, r) => s + r.balanceCents, 0), jobs: owed.length, buckets },
    commissionOwedCents: allTime.rows.reduce((s, r) => s + Math.max(0, r.commissionCents - r.commissionPaidCents), 0),
  };
}
