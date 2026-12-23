import { booksSummary } from "./books.js";
import type { TenantTx } from "./tenant-db.js";

export type Leader = { repId: string; name: string; soldCents: number; jobs: number };

export type HomeOverview = {
  revenue: {
    monthCents: number;
    lastMonthCents: number;
    yearCents: number;
    /** Same dates last year (Jan 1 to today's date), for a fair comparison. */
    lastYearToDateCents: number;
    allTimeCents: number;
    /** Money in this month (refunds count against it). */
    cashMonthCents: number;
    /** Profit on this year's sales; planned costs until real ones are in. */
    yearProfitCents: number;
  };
  /** Sales by month, January to December, this year and last. */
  byMonth: { month: number; thisYearCents: number; lastYearCents: number }[];
  leaders: { month: Leader[]; year: Leader[] };
  activity: {
    leads: { today: number; week: number; month: number };
    sold: { today: number; week: number; month: number };
  };
};

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week that holds the date. */
export function weekStart(iso: string): string {
  const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return addDays(iso, -((day + 6) % 7));
}

/** The numbers for the Home page: revenue, a salesperson leaderboard and the week at a glance. */
export async function homeOverview(
  tx: TenantTx,
  options: { today: string; onlyRepId?: string },
): Promise<HomeOverview> {
  const { today } = options;
  const year = Number(today.slice(0, 4));
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;
  const yearStart = `${year}-01-01`;
  const lastYearStart = `${year - 1}-01-01`;
  const lastYearToday = `${year - 1}${today.slice(4)}`;
  const week = weekStart(today);
  const filters = options.onlyRepId ? { onlyRepId: options.onlyRepId } : {};

  const all = await booksSummary(tx, { from: "2000-01-01", to: today }, filters);
  const sold = all.rows.filter((r) => r.soldOn !== null);
  const sum = (from: string, to: string) =>
    sold
      .filter((r) => (r.soldOn as string) >= from && (r.soldOn as string) <= to)
      .reduce((s, r) => s + r.priceCents, 0);
  const count = (from: string, to: string) =>
    sold.filter((r) => (r.soldOn as string) >= from && (r.soldOn as string) <= to).length;

  const byMonth = Array.from({ length: 12 }, (_, i) => {
    const mm = String(i + 1).padStart(2, "0");
    return {
      month: i + 1,
      thisYearCents: sold.filter((r) => r.soldOn?.startsWith(`${year}-${mm}`)).reduce((s, r) => s + r.priceCents, 0),
      lastYearCents: sold
        .filter((r) => r.soldOn?.startsWith(`${year - 1}-${mm}`))
        .reduce((s, r) => s + r.priceCents, 0),
    };
  });

  const leaders = (from: string): Leader[] => {
    const map = new Map<string, Leader>();
    for (const r of sold) {
      if (!r.repId || (r.soldOn as string) < from || (r.soldOn as string) > today) continue;
      const l = map.get(r.repId) ?? { repId: r.repId, name: r.repName ?? "", soldCents: 0, jobs: 0 };
      l.soldCents += r.priceCents;
      l.jobs += 1;
      map.set(r.repId, l);
    }
    return [...map.values()].sort((a, b) => b.soldCents - a.soldCents || a.name.localeCompare(b.name));
  };

  const params: unknown[] = [monthStart, today, week];
  let repFilter = "";
  if (options.onlyRepId) {
    params.push(options.onlyRepId);
    repFilter = " AND j.sales_rep_id = $4";
  }
  const c = await tx.one<{ today: string; week: string; month: string; cash: string }>(
    `SELECT
       count(*) FILTER (WHERE (j.created_at AT TIME ZONE s.time_zone)::date = $2::date) AS today,
       count(*) FILTER (WHERE (j.created_at AT TIME ZONE s.time_zone)::date BETWEEN $3::date AND $2::date) AS week,
       count(*) FILTER (WHERE (j.created_at AT TIME ZONE s.time_zone)::date BETWEEN $1::date AND $2::date) AS month,
       (SELECT COALESCE(sum(p.amount_cents), 0) FROM job_payments p JOIN jobs j2 ON j2.id = p.job_id
         WHERE p.voided_at IS NULL AND p.received_on BETWEEN $1::date AND $2::date${repFilter.replace("j.", "j2.")}) AS cash
     FROM jobs j CROSS JOIN tenant_settings s WHERE true${repFilter}`,
    params,
  );

  return {
    revenue: {
      monthCents: sum(monthStart, today),
      lastMonthCents: sum(lastMonthStart, lastMonthEnd),
      yearCents: sum(yearStart, today),
      lastYearToDateCents: sum(lastYearStart, lastYearToday),
      allTimeCents: sum("2000-01-01", today),
      cashMonthCents: Number(c?.cash ?? 0),
      yearProfitCents: sold.filter((r) => (r.soldOn as string) >= yearStart).reduce((s, r) => s + r.profitCents, 0),
    },
    byMonth,
    leaders: { month: leaders(monthStart), year: leaders(yearStart) },
    activity: {
      leads: { today: Number(c?.today ?? 0), week: Number(c?.week ?? 0), month: Number(c?.month ?? 0) },
      sold: { today: count(today, today), week: count(week, today), month: count(monthStart, today) },
    },
  };
}
