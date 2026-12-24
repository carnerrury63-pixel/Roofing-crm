import { Suspense } from "react";
import { after } from "next/server";
import { HomeWeather, HomeWeatherLoading } from "@/components/home-weather";
import { fillMapPoints } from "@/lib/map-points";
import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { dashboardSummary, getSalesGoals, goalProgress, homeOverview, type Leader } from "@reroof/db";
import { MILESTONE_LABELS, milestoneOf, type Milestone, type Stage } from "@reroof/workflow";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<{ lb?: string }> };

const money = (cents: number) =>
  Math.round(cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const short = (cents: number) =>
  Math.abs(cents) >= 100_000_000
    ? `$${(cents / 100_000_000).toFixed(1).replace(".0", "")}M`
    : Math.abs(cents) >= 100_000
      ? `$${Math.round(cents / 100_000)}k`
      : money(cents);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHOWN: Milestone[] = ["lead", "prospect", "approved", "completed", "invoiced"];
const dayName = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

function Delta({ now, before, label }: { now: number; before: number; label: string }) {
  if (before <= 0) return <span className="home-delta">{now > 0 ? `New vs ${label}` : `— vs ${label}`}</span>;
  const p = Math.round(((now - before) / before) * 100);
  return (
    <span className={`home-delta ${p >= 0 ? "up" : "down"}`}>
      {p >= 0 ? "▲" : "▼"} {Math.abs(p)}% vs {label}
    </span>
  );
}

/** The first screen after signing in: revenue, the leaderboard, the week and what needs attention. */
export default async function HomePage({ searchParams }: Props) {
  const user = await requireUser();
  const company = can(user.role, "books.view");
  if (!company && user.role !== "sales") redirect("/");
  const { lb } = await searchParams;
  const period = lb === "year" ? "year" : "month";
  const data = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    const mine = company ? {} : { onlyRepId: user.userId };
    // The leaderboard always ranks the whole team; everything else is the person's own if they're in sales.
    const [home, team, dash, goals] = await Promise.all([
      homeOverview(tx, { today, ...mine }),
      company ? Promise.resolve(null) : homeOverview(tx, { today }),
      dashboardSummary(tx, { from: `${today.slice(0, 7)}-01`, to: today }, { today, stuckDays: 30, ...mine }),
      getSalesGoals(tx),
    ]);
    return { today, tz, home, leaders: (team ?? home).leaders, dash, goals };
  });
  const branding = await tenantBranding(user.tenantId);
  const { home, dash, today } = data;
  const r = home.revenue;
  const max = Math.max(1, ...home.byMonth.map((m) => Math.max(m.thisYearCents, m.lastYearCents)));
  const thisMonth = Number(today.slice(5, 7));
  const board: Leader[] = data.leaders[period];
  const top = Math.max(1, board[0]?.soldCents ?? 0);
  const myRank = board.findIndex((l) => l.repId === user.userId) + 1;
  const stand = SHOWN.map((m) => {
    const rows = dash.pipeline.filter((p) => milestoneOf(p.stage as Stage) === m);
    return { m, jobs: rows.reduce((s, p) => s + p.jobs, 0), cents: rows.reduce((s, p) => s + p.valueCents, 0) };
  });
  const standMax = Math.max(1, ...stand.map((s) => s.jobs));
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: data.tz }).format(new Date()),
  );
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = user.name.split(" ")[0] ?? user.name;
  const margin = r.yearCents > 0 ? Math.round((r.yearProfitCents / r.yearCents) * 100) : null;
  const soon = dash.upcoming.filter((u) => u.date && u.date <= addDays(today, 7));
  // The company's goal for owners and office; a salesperson sees only their own.
  const goalCents = company ? data.goals.companyCents : (data.goals.reps[user.userId] ?? null);
  const goal = goalCents ? goalProgress(r.monthCents, goalCents, today) : null;

  // Job addresses still missing a map point get looked up once this page is on its way.
  after(() => fillMapPoints({ tenantId: user.tenantId, limit: 60 }).catch(() => undefined));

  return (
    <Shell user={user} branding={branding} section="home" title={`${hello}, ${first}`}>
      <p className="home-sub">
        {dayName(today)} · {company ? "Your company at a glance" : "Your numbers at a glance"}
      </p>

      <div className="home-tiles">
        <div className="home-tile">
          <span>Sold this month</span>
          <strong>{money(r.monthCents)}</strong>
          <Delta now={r.monthCents} before={r.lastMonthCents} label="last month" />
        </div>
        <div className="home-tile">
          <span>Sold this year</span>
          <strong>{money(r.yearCents)}</strong>
          <Delta now={r.yearCents} before={r.lastYearToDateCents} label="this time last year" />
        </div>
        <div className="home-tile">
          <span>Sold all time</span>
          <strong>{money(r.allTimeCents)}</strong>
          <span className="home-delta">
            {margin === null ? "No sales yet this year" : `${margin}% margin this year`}
          </span>
        </div>
        <div className="home-tile">
          <span>Money in this month</span>
          <strong>{money(r.cashMonthCents)}</strong>
          <span className="home-delta">{money(dash.receivables.totalCents)} still owed by homeowners</span>
        </div>
      </div>

      <Suspense fallback={<HomeWeatherLoading />}>
        <HomeWeather user={user} />
      </Suspense>

      {goal && goalCents && (
        <section className="panel home-goal">
          <div className="panel-head">
            <h2 className="section-title">{company ? "This month's goal" : "My goal this month"}</h2>
            <span className={goal.onPace ? "status-ok" : "status-wait"}>
              {goal.percent >= 100 ? "Goal reached" : goal.onPace ? "On pace" : "Behind pace"}
            </span>
          </div>
          <div
            className="goal-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, goal.percent)}
            aria-label="Share of the monthly goal sold"
          >
            <span style={{ width: `${Math.min(100, goal.percent)}%` }} />
          </div>
          <p className="small">
            {money(r.monthCents)} of {money(goalCents)} ({goal.percent}%) ·{" "}
            {goal.percent >= 100
              ? `${money(r.monthCents - goalCents)} over`
              : `${money(goal.leftCents)} to go with ${goal.daysLeft} ${goal.daysLeft === 1 ? "day" : "days"} left`}{" "}
            · on pace for {money(goal.paceCents)}
          </p>
        </section>
      )}
      {!goal && can(user.role, "settings.manage") && (
        <p className="small muted">
          <a href="/settings/goals">Set a monthly sales goal</a> to see progress and pace here.
        </p>
      )}

      <div className="home-grid">
        <section className="panel home-chart-card">
          <div className="panel-head">
            <h2 className="section-title">Sales by month</h2>
            <span className="home-legend">
              <i className="k1" /> {today.slice(0, 4)} <i className="k2" /> {Number(today.slice(0, 4)) - 1}
            </span>
          </div>
          <div className="home-chart" role="img" aria-label="Sales by month, this year and last year">
            {home.byMonth.map((m) => (
              <div key={m.month} className={`home-col${m.month === thisMonth ? " now" : ""}`}>
                <div className="home-bars">
                  <span className="b2" style={{ height: `${(m.lastYearCents / max) * 100}%` }} />
                  <span className="b1" style={{ height: `${(m.thisYearCents / max) * 100}%` }} />
                </div>
                <small>{MONTHS[m.month - 1]}</small>
              </div>
            ))}
          </div>
          <details className="small">
            <summary>See the numbers</summary>
            <table className="lines">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num">{today.slice(0, 4)}</th>
                  <th className="num">{Number(today.slice(0, 4)) - 1}</th>
                </tr>
              </thead>
              <tbody>
                {home.byMonth.map((m) => (
                  <tr key={m.month}>
                    <td>{MONTHS[m.month - 1]}</td>
                    <td className="num mono">{money(m.thisYearCents)}</td>
                    <td className="num mono">{money(m.lastYearCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="section-title">Leaderboard</h2>
            <div className="seg seg-sm" role="group" aria-label="Period">
              <a href="/home" aria-current={period === "month" ? "true" : undefined}>
                Month
              </a>
              <a href="/home?lb=year" aria-current={period === "year" ? "true" : undefined}>
                Year
              </a>
            </div>
          </div>
          {!company && myRank > 0 && (
            <p className="home-rank">
              You&apos;re <strong>#{myRank}</strong> of {board.length} this {period}.
            </p>
          )}
          {board.length === 0 ? (
            <p className="muted small">No sales yet this {period}.</p>
          ) : (
            <ol className="leaders">
              {board.slice(0, 8).map((l, i) => {
                const show = company || l.repId === user.userId;
                return (
                  <li key={l.repId} className={l.repId === user.userId ? "me" : undefined}>
                    <span className="leader-rank">{i + 1}</span>
                    <span className="leader-name">
                      {l.name}
                      <span className="leader-bar">
                        <span style={{ width: `${(l.soldCents / top) * 100}%` }} />
                      </span>
                    </span>
                    <span className="leader-num">
                      <strong>{show ? short(l.soldCents) : ""}</strong>
                      <small>
                        {l.jobs} job{l.jobs === 1 ? "" : "s"}
                        {company && period === "month" && data.goals.reps[l.repId]
                          ? ` · ${Math.round((l.soldCents / (data.goals.reps[l.repId] as number)) * 100)}% of goal`
                          : ""}
                      </small>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>

      <div className="home-grid home-grid-3">
        <section className="panel">
          <h2 className="section-title">At a glance</h2>
          <table className="home-glance">
            <thead>
              <tr>
                <th />
                <th className="num">Today</th>
                <th className="num">This week</th>
                <th className="num">This month</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>New leads</th>
                <td className="num">{home.activity.leads.today}</td>
                <td className="num">{home.activity.leads.week}</td>
                <td className="num">{home.activity.leads.month}</td>
              </tr>
              <tr>
                <th>Sold</th>
                <td className="num">{home.activity.sold.today}</td>
                <td className="num">{home.activity.sold.week}</td>
                <td className="num">{home.activity.sold.month}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="section-title">Where jobs stand</h2>
            <a className="small" href="/">
              Pipeline
            </a>
          </div>
          <ul className="home-stand">
            {stand.map((s) => (
              <li key={s.m}>
                <span>{MILESTONE_LABELS[s.m]}</span>
                <span className="home-stand-bar">
                  <span style={{ width: `${(s.jobs / standMax) * 100}%` }} />
                </span>
                <span className="num">{s.jobs}</span>
                <span className="num muted">{s.cents ? short(s.cents) : ""}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <h2 className="section-title">Needs attention</h2>
          <ul className="home-attn">
            {dash.awaitingScheduleCount > 0 && (
              <li>
                <a href="/calendar">
                  {dash.awaitingScheduleCount} sold job{dash.awaitingScheduleCount === 1 ? "" : "s"} waiting for an
                  install date
                </a>
              </li>
            )}
            {soon.length > 0 && (
              <li>
                <a href="/calendar">
                  {soon.length} install{soon.length === 1 ? "" : "s"} in the next 7 days
                </a>
              </li>
            )}
            {dash.stuck.slice(0, 5).map((s) => (
              <li key={s.jobId}>
                <a href={`/jobs/${s.jobId}`}>
                  #{s.jobNumber ?? "—"} {s.customerName}
                </a>
                <span className="muted small"> · {s.days} days without moving</span>
              </li>
            ))}
            {dash.awaitingScheduleCount === 0 && soon.length === 0 && dash.stuck.length === 0 && (
              <li className="muted">Nothing needs you right now.</li>
            )}
          </ul>
        </section>
      </div>
    </Shell>
  );
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
