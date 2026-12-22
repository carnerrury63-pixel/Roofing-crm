import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { dashboardSummary } from "@reroof/db";
import { STAGE_LABELS, type Stage } from "@reroof/workflow";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ORDER = Object.keys(STAGE_LABELS) as Stage[];
/** Whole dollars: an owner reads $21,478, not $21,477.90. Books has the cents. */
const formatDollars = (cents: number) =>
  Math.round(cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

/** The owner's view of the business; a salesperson sees the same page with only their own jobs. */
export default async function DashboardPage({ searchParams }: Props) {
  const user = await requireUser();
  const company = can(user.role, "books.view");
  if (!company && user.role !== "sales") redirect("/");
  const query = await searchParams;
  const data = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    const year = today.slice(0, 4);
    const lastMonthEnd = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
    lastMonthEnd.setUTCDate(0);
    const lm = lastMonthEnd.toISOString().slice(0, 10);
    const presets = {
      month: { from: `${today.slice(0, 7)}-01`, to: today, label: "This month" },
      lastmonth: { from: `${lm.slice(0, 7)}-01`, to: lm, label: "Last month" },
      year: { from: `${year}-01-01`, to: today, label: "This year" },
    } as const;
    const preset = query.p === "lastmonth" || query.p === "year" ? query.p : "month";
    const custom = query.from && query.to && DATE.test(query.from) && DATE.test(query.to) && query.from <= query.to;
    const range = custom ? { from: query.from as string, to: query.to as string } : presets[preset];
    const d = await dashboardSummary(tx, range, company ? {} : { onlyRepId: user.userId });
    return { d, presets, preset: custom ? null : preset, today };
  });
  const branding = await tenantBranding(user.tenantId);
  const { d, presets, preset, today } = data;
  const b = d.books;
  const avg = b.jobs ? Math.round(b.revenueCents / b.jobs) : 0;
  const pipeline = [...d.pipeline].sort((x, y) => ORDER.indexOf(x.stage as Stage) - ORDER.indexOf(y.stage as Stage));
  const most = Math.max(1, ...pipeline.map((p) => p.jobs));
  const openJobs = pipeline.reduce((s, p) => s + p.jobs, 0);
  const booksLink = `/books?from=${d.range.from}&to=${d.range.to}`;

  return (
    <Shell user={user} branding={branding} section="dashboard" title={company ? "Dashboard" : "My numbers"}>
      <form className="books-range" action="/dashboard">
        <div className="seg" role="group" aria-label="Period">
          {(Object.keys(presets) as (keyof typeof presets)[]).map((k) => (
            <a key={k} href={`/dashboard?p=${k}`} aria-current={preset === k ? "true" : undefined}>
              {presets[k].label}
            </a>
          ))}
        </div>
        <label>
          From
          <input type="date" name="from" defaultValue={d.range.from} max={today} />
        </label>
        <label>
          To
          <input type="date" name="to" defaultValue={d.range.to} />
        </label>
        <button className="btn btn-sm btn-quiet" type="submit">
          Show
        </button>
      </form>

      <div className="books-tiles">
        <Tile
          label="Sold"
          value={formatDollars(b.revenueCents)}
          sub={`${b.jobs} ${b.jobs === 1 ? "job" : "jobs"}`}
          href={company ? booksLink : undefined}
        />
        {company && (
          <Tile
            label="Profit"
            value={formatDollars(b.profitCents)}
            sub={`${pct(b.profitCents, b.revenueCents)} margin`}
            href={booksLink}
          />
        )}
        <Tile label="Money in" value={formatDollars(d.cashInCents)} sub="Payments received" />
        {company && (
          <Tile
            label="Still owed to you"
            value={formatDollars(b.outstandingCents)}
            sub="On jobs sold"
            href={booksLink}
          />
        )}
        <Tile label="Average job" value={formatDollars(avg)} />
        <Tile label="New leads" value={String(d.leads)} />
        <Tile label="Closing rate" value={pct(b.jobs, b.jobs + d.lost)} sub={`${d.lost} lost`} />
        <Tile
          label={company ? "Commission earned" : "My commission"}
          value={formatDollars(d.reps.reduce((s, r) => s + r.commissionCents, 0))}
        />
      </div>

      <section className="panel">
        <h2 className="section-title">
          Open jobs <span className="muted small">{openJobs} right now</span>
        </h2>
        {pipeline.length === 0 ? (
          <p className="muted">No open jobs.</p>
        ) : (
          <ul className="dash-bars">
            {pipeline.map((p) => (
              <li key={p.stage}>
                <span className="dash-bar-label">{STAGE_LABELS[p.stage as Stage] ?? p.stage}</span>
                <span className="dash-bar" style={{ width: `${Math.max(4, (p.jobs / most) * 100)}%` }} />
                <span className="dash-bar-num">
                  {p.jobs}
                  {p.valueCents > 0 && <span className="muted"> · {formatDollars(p.valueCents)}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {company && (
        <section className="panel">
          <h2 className="section-title">Salespeople</h2>
          {d.reps.length === 0 ? (
            <p className="muted">No sales activity in this period.</p>
          ) : (
            <div className="books-table-wrap">
              <table className="lines">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th className="num">Leads</th>
                    <th className="num">Sold</th>
                    <th className="num">Closing</th>
                    <th className="num">Sales</th>
                    <th className="num">Profit</th>
                    <th className="num">Commission</th>
                  </tr>
                </thead>
                <tbody>
                  {d.reps.map((r) => (
                    <tr key={r.repId}>
                      <td>{r.name}</td>
                      <td className="num">{r.leads}</td>
                      <td className="num">{r.sold}</td>
                      <td className="num">{pct(r.sold, r.sold + r.lost)}</td>
                      <td className="num">{formatDollars(r.revenueCents)}</td>
                      <td className="num">{formatDollars(r.profitCents)}</td>
                      <td className="num">{formatDollars(r.commissionCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="panel">
        <h2 className="section-title">
          Needs a nudge <span className="muted small">no movement in {d.stuckDays}+ days</span>
        </h2>
        {d.stuck.length === 0 ? (
          <p className="muted">Nothing stuck. Every open job has moved in the last {d.stuckDays} days.</p>
        ) : (
          <ul className="dash-stuck">
            {d.stuck.map((s) => (
              <li key={s.jobId}>
                <a href={`/jobs/${s.jobId}`}>
                  <strong>
                    {s.jobNumber ? `#${s.jobNumber} ` : ""}
                    {s.customerName}
                  </strong>
                  <span className="muted">
                    {STAGE_LABELS[s.stage as Stage] ?? s.stage} · {s.days} days
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Shell>
  );
}

function Tile({ label, value, sub, href }: { label: string; value: string; sub?: string; href?: string }) {
  const inner = (
    <>
      <span>{label}</span>
      <strong>{value}</strong>
      {sub && <small className="muted">{sub}</small>}
    </>
  );
  return href ? (
    <a className="books-tile dash-tile-link" href={href}>
      {inner}
    </a>
  ) : (
    <div className="books-tile">{inner}</div>
  );
}
