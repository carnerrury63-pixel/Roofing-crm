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

export type Dashboard = {
  range: { from: string; to: string };
  books: BooksSummary;
  /** Jobs created in the range. */
  leads: number;
  /** Jobs that moved to Lost in the range. */
  lost: number;
  /** Money actually received in the range (refunds count against it), whatever month the job sold. */
  cashInCents: number;
  /** Open jobs by step, with the contract value of the ones that have a price. */
  pipeline: { stage: string; jobs: number; valueCents: number }[];
  reps: RepLine[];
  /** Open jobs that haven't moved in `stuckDays` days, oldest first. */
  stuck: StuckJob[];
  stuckDays: number;
};

const n = (v: unknown) => Number(v ?? 0);

/**
 * The owner's numbers for a date range, in the company's own time zone.
 * Sales figures come from Books so the two pages always agree.
 */
export async function dashboardSummary(
  tx: TenantTx,
  range: { from: string; to: string },
  options: { stuckDays?: number; onlyRepId?: string } = {},
): Promise<Dashboard> {
  const stuckDays = options.stuckDays ?? 14;
  const rep = options.onlyRepId ?? null;
  const books = await booksSummary(tx, range, rep ? { onlyRepId: rep } : {});

  const counts = await tx.one<{ leads: string; lost: string; cash: string }>(
    `SELECT
       (SELECT count(*) FROM jobs j CROSS JOIN tenant_settings s
         WHERE (j.created_at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date
           AND ($3::uuid IS NULL OR j.sales_rep_id = $3)) AS leads,
       (SELECT count(DISTINCT e.job_id) FROM stage_events e JOIN jobs j ON j.id = e.job_id CROSS JOIN tenant_settings s
         WHERE e.to_stage = 'lost' AND j.stage = 'lost'
           AND (e.at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date
           AND ($3::uuid IS NULL OR j.sales_rep_id = $3)) AS lost,
       (SELECT COALESCE(sum(p.amount_cents), 0) FROM job_payments p JOIN jobs j ON j.id = p.job_id
         WHERE p.voided_at IS NULL AND p.received_on BETWEEN $1::date AND $2::date
           AND ($3::uuid IS NULL OR j.sales_rep_id = $3)) AS cash`,
    [range.from, range.to, rep],
  );

  const pipeline = await tx.query<{ stage: string; jobs: string; value: string }>(
    `SELECT stage, count(*) AS jobs, COALESCE(sum(price_cents), 0) AS value
       FROM jobs WHERE stage NOT IN ('closed', 'lost') AND ($1::uuid IS NULL OR sales_rep_id = $1)
      GROUP BY stage`,
    [rep],
  );

  const repLeads = await tx.query<{ rep_id: string; name: string; leads: string; lost: string }>(
    `SELECT u.id AS rep_id, u.name,
            count(*) FILTER (WHERE (j.created_at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date) AS leads,
            count(*) FILTER (WHERE j.stage = 'lost' AND EXISTS (
              SELECT 1 FROM stage_events e WHERE e.job_id = j.id AND e.to_stage = 'lost'
                AND (e.at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date)) AS lost
       FROM jobs j JOIN users u ON u.id = j.sales_rep_id CROSS JOIN tenant_settings s
      WHERE ($3::uuid IS NULL OR j.sales_rep_id = $3)
      GROUP BY u.id, u.name`,
    [range.from, range.to, rep],
  );
  const reps = new Map<string, RepLine>();
  for (const r of repLeads)
    reps.set(r.rep_id, {
      repId: r.rep_id,
      name: r.name,
      leads: n(r.leads),
      sold: 0,
      lost: n(r.lost),
      revenueCents: 0,
      profitCents: 0,
      commissionCents: 0,
    });
  for (const row of books.rows) {
    if (!row.repId) continue;
    const line = reps.get(row.repId) ?? {
      repId: row.repId,
      name: row.repName ?? "",
      leads: 0,
      sold: 0,
      lost: 0,
      revenueCents: 0,
      profitCents: 0,
      commissionCents: 0,
    };
    line.sold += 1;
    line.revenueCents += row.priceCents;
    line.profitCents += row.profitCents;
    line.commissionCents += row.commissionCents;
    reps.set(row.repId, line);
  }

  const stuck = await tx.query<{ id: string; job_number: number | null; name: string; stage: string; days: string }>(
    `SELECT j.id, j.job_number, c.name, j.stage,
            (now()::date - COALESCE((SELECT max(e.at) FROM stage_events e WHERE e.job_id = j.id), j.created_at)::date) AS days
       FROM jobs j JOIN customers c ON c.id = j.customer_id
      WHERE j.stage NOT IN ('closed', 'lost') AND ($2::uuid IS NULL OR j.sales_rep_id = $2)
        AND COALESCE((SELECT max(e.at) FROM stage_events e WHERE e.job_id = j.id), j.created_at) < now() - make_interval(days => $1)
      ORDER BY days DESC, j.created_at LIMIT 15`,
    [stuckDays, rep],
  );

  return {
    range,
    books,
    leads: n(counts?.leads),
    lost: n(counts?.lost),
    cashInCents: n(counts?.cash),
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
  };
}
