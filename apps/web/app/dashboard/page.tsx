import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { dashboardSummary, type JobLine } from "@reroof/db";
import { STAGE_LABELS, stageLabelsFor, type Stage } from "@reroof/workflow";
import { Shell } from "@/components/shell";
import { todayIn, UUID } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ORDER = Object.keys(STAGE_LABELS) as Stage[];
/** Whole dollars: an owner reads $21,478, not $21,477.90. Books has the cents. */
const formatDollars = (cents: number) =>
  Math.round(cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const short = (cents: number) =>
  Math.abs(cents) >= 100_000_000
    ? `$${(cents / 100_000_000).toFixed(1).replace(".0", "")}M`
    : Math.abs(cents) >= 100_000
      ? `$${Math.round(cents / 100_000)}k`
      : formatDollars(cents);
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
const monthName = (ym: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(`${ym}-15T12:00:00Z`));
const dayName = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

/** The owner's view of the business; a salesperson sees the same page with only their own jobs. */
export default async function DashboardPage({ searchParams }: Props) {
  const user = await requireUser();
  const STAGE_LABELS = stageLabelsFor(user.division);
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
    // A salesperson only ever sees their own; an owner can narrow to one person or one job type.
    const rep = company ? (query.rep && UUID.test(query.rep) ? query.rep : undefined) : user.userId;
    const track = query.type === "retail" || query.type === "insurance" ? query.type : undefined;
    const d = await dashboardSummary(tx, range, { onlyRepId: rep, track, today });
    const people = company
      ? await tx.query<{ id: string; name: string }>(
          `SELECT DISTINCT u.id, u.name FROM jobs j JOIN users u ON u.id = j.sales_rep_id ORDER BY u.name`,
        )
      : [];
    return { d, presets, preset: custom ? null : preset, today, people, rep, track };
  });
  const branding = await tenantBranding(user.tenantId);
  const { d, presets, preset, today, people, rep, track } = data;
  const b = d.books;
  const avg = b.jobs ? Math.round(b.revenueCents / b.jobs) : 0;
  const pipeline = [...d.pipeline].sort((x, y) => ORDER.indexOf(x.stage as Stage) - ORDER.indexOf(y.stage as Stage));
  const most = Math.max(1, ...pipeline.map((p) => p.jobs));
  const openJobs = pipeline.reduce((s, p) => s + p.jobs, 0);
  const keep = new URLSearchParams();
  if (rep && company) keep.set("rep", rep);
  if (track) keep.set("type", track);
  const qs = (extra: Record<string, string>) => {
    const u = new URLSearchParams(keep);
    for (const [k, v] of Object.entries(extra)) u.set(k, v);
    return `/dashboard?${u.toString()}`;
  };
  const booksLink = `/books?from=${d.range.from}&to=${d.range.to}`;
  const topMonth = Math.max(1, ...d.months.map((m) => Math.max(m.soldCents, m.cashCents)));
  const topSource = Math.max(1, ...d.sources.map((s) => s.leads));

  return (
    <Shell user={user} branding={branding} section="dashboard" title={company ? "Dashboard" : "My numbers"}>
      <form className="books-range dash-filters" action="/dashboard">
        <div className="seg" role="group" aria-label="Period">
          {(Object.keys(presets) as (keyof typeof presets)[]).map((k) => (
            <a key={k} href={qs({ p: k })} aria-current={preset === k ? "true" : undefined}>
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
        {company && people.length > 0 && (
          <label>
            Salesperson
            <select name="rep" defaultValue={rep ?? ""}>
              <option value="">Everyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Job type
          <select name="type" defaultValue={track ?? ""}>
            <option value="">All</option>
            <option value="retail">Retail</option>
            <option value="insurance">Insurance</option>
          </select>
        </label>
        <button className="btn btn-sm btn-quiet" type="submit">
          Show
        </button>
      </form>

      <h2 className="dash-h">In this period</h2>
      <div className="books-tiles">
        <Tile
          label="Sold"
          value={formatDollars(b.revenueCents)}
          sub={`${b.jobs} ${b.jobs === 1 ? "job" : "jobs"}`}
          href={company ? booksLink : undefined}
        />
        {company && (
          <Tile
            label="Profit on those jobs"
            value={formatDollars(b.profitCents)}
            sub={`${pct(b.profitCents, b.revenueCents)} margin · planned until costs are in`}
            href={booksLink}
          />
        )}
        <Tile label="Money received" value={formatDollars(d.cashInCents)} sub="Payments in, refunds out" />
        <Tile label="Average job" value={formatDollars(avg)} />
        <Tile label="New leads" value={String(d.leads)} />
        <Tile label="Closing rate" value={pct(b.jobs, b.jobs + d.lost)} sub={`${b.jobs} sold, ${d.lost} lost`} />
      </div>

      <h2 className="dash-h">Right now</h2>
      <div className="books-tiles">
        <Tile
          label="Homeowners owe"
          value={formatDollars(d.receivables.totalCents)}
          sub={`${d.receivables.jobs} ${d.receivables.jobs === 1 ? "job" : "jobs"}`}
          href="#owed"
        />
        <Tile
          label={company ? "Commission still owed" : "My commission still owed"}
          value={formatDollars(d.commissionOwedCents)}
        />
        <Tile label="Waiting for an install date" value={String(d.awaitingScheduleCount)} href="#schedule" />
        <Tile label="Installs next 14 days" value={String(d.upcoming.length)} href="#schedule" />
        {company && (
          <Tile
            label="Open material orders"
            value={String(d.openOrders.count)}
            sub={`${formatDollars(d.openOrders.totalCents)} before tax`}
          />
        )}
      </div>

      <section className="panel">
        <h2 className="section-title">
          Last 12 months <span className="muted small">sold (by sale date) and money received</span>
        </h2>
        <div className="dash-chart" role="img" aria-label="Monthly sales and money received for the last 12 months">
          {d.months.map((m) => (
            <div className="dash-col" key={m.month}>
              <div className="dash-col-bars">
                <span
                  className="dash-col-bar sold"
                  style={{ height: `${(m.soldCents / topMonth) * 100}%` }}
                  title={`${monthName(m.month)}: sold ${formatDollars(m.soldCents)} (${m.jobs} jobs)`}
                />
                <span
                  className="dash-col-bar cash"
                  style={{ height: `${(Math.max(0, m.cashCents) / topMonth) * 100}%` }}
                  title={`${monthName(m.month)}: received ${formatDollars(m.cashCents)}`}
                />
              </div>
              <span className="dash-col-num">{m.soldCents ? short(m.soldCents) : ""}</span>
              <span className="dash-col-label">{monthName(m.month)}</span>
            </div>
          ))}
        </div>
        <p className="dash-legend small muted">
          <span className="dash-key sold" /> Sold <span className="dash-key cash" /> Received
        </p>
        <details className="small">
          <summary>See the numbers</summary>
          <div className="books-table-wrap">
            <table className="lines">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num">Jobs</th>
                  <th className="num">Sold</th>
                  {company && <th className="num">Profit</th>}
                  <th className="num">Received</th>
                </tr>
              </thead>
              <tbody>
                {d.months.map((m) => (
                  <tr key={m.month}>
                    <td>
                      {monthName(m.month)} {m.month.slice(0, 4)}
                    </td>
                    <td className="num">{m.jobs}</td>
                    <td className="num">{formatDollars(m.soldCents)}</td>
                    {company && <td className="num">{formatDollars(m.profitCents)}</td>}
                    <td className="num">{formatDollars(m.cashCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <div className="dash-two">
        <section className="panel">
          <h2 className="section-title">Where leads came from</h2>
          {d.sources.length === 0 ? (
            <p className="muted">No leads in this period.</p>
          ) : (
            <ul className="dash-bars">
              {d.sources.map((s) => (
                <li key={s.source}>
                  <span className="dash-bar-label">{s.source}</span>
                  <span className="dash-bar" style={{ width: `${Math.max(4, (s.leads / topSource) * 100)}%` }} />
                  <span className="dash-bar-num">
                    {s.leads} <span className="muted">· {s.sold} sold</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" id="owed">
          <h2 className="section-title">
            Money owed by homeowners <span className="muted small">since the sale</span>
          </h2>
          <ul className="dash-aging">
            {d.receivables.buckets.map((x) => (
              <li key={x.label} className={x.label.startsWith("Over") && x.cents > 0 ? "late" : undefined}>
                <span>{x.label}</span>
                <strong>{formatDollars(x.cents)}</strong>
                <span className="muted small">
                  {x.jobs} {x.jobs === 1 ? "job" : "jobs"}
                </span>
              </li>
            ))}
          </ul>
          {company && (
            <p className="small">
              <a href="/books?p=year">Open Books for the job-by-job list</a>
            </p>
          )}
        </section>
      </div>

      <div className="dash-two" id="schedule">
        <section className="panel">
          <h2 className="section-title">
            Waiting for an install date <span className="muted small">{d.awaitingScheduleCount}</span>
          </h2>
          <JobList jobs={d.awaitingSchedule} empty="Every sold job has a date." />
        </section>
        <section className="panel">
          <h2 className="section-title">Installs in the next 14 days</h2>
          <JobList jobs={d.upcoming} empty="Nothing on the calendar yet." showDate />
        </section>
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
                      <td>
                        <a href={qs({ rep: r.repId, from: d.range.from, to: d.range.to })}>{r.name}</a>
                      </td>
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

function JobList({ jobs, empty, showDate = false }: { jobs: JobLine[]; empty: string; showDate?: boolean }) {
  if (jobs.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className="dash-stuck">
      {jobs.map((j) => (
        <li key={j.jobId}>
          <a href={`/jobs/${j.jobId}`}>
            <strong>
              {j.jobNumber ? `#${j.jobNumber} ` : ""}
              {j.customerName}
            </strong>
            <span className="muted">
              {showDate && j.date ? dayName(j.date) : (STAGE_LABELS[j.stage as Stage] ?? j.stage)}
            </span>
          </a>
        </li>
      ))}
    </ul>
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
