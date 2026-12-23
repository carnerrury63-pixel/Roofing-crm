import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { addDays, calendarDays, DAY_NAMES, getCalendar, weekday } from "@reroof/db";
import { RestorationCalendar } from "@/components/restoration-calendar";
import { Shell } from "@/components/shell";
import { todayIn } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const WEEKS = 6;
const MONTH = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" });

export default async function CalendarPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "schedule.manage")) redirect("/");
  const query = await searchParams;
  if (user.division === "restoration") {
    return <RestorationCalendar user={user} branding={await tenantBranding(user.tenantId)} query={query} />;
  }
  const offset = Math.max(0, Math.min(52, Number(query.w ?? 0) || 0));

  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
      const today = todayIn(tz?.time_zone ?? "America/Chicago");
      // Start on the Sunday of this week, then page forward by whole weeks.
      const start = addDays(today, -weekday(today) + offset * 7);
      const [settings, days, blocked] = await Promise.all([
        getCalendar(tx),
        calendarDays(tx, start, WEEKS * 7),
        tx.query<{ day: string; label: string; reason: string }>(
          `SELECT to_char(day, 'YYYY-MM-DD') AS day, to_char(day, 'Dy, Mon FMDD') AS label, reason
             FROM install_blocked_days WHERE day >= $1 AND reason <> '__open__' ORDER BY day LIMIT 30`,
          [today],
        ),
      ]);
      return { today, settings, days, blocked };
    }),
  ]);
  const { today, settings, days, blocked } = data;
  const problems = (() => {
    try {
      return query.p ? (JSON.parse(query.p) as string[]) : [];
    } catch {
      return [];
    }
  })();

  return (
    <Shell user={user} branding={branding} section="calendar" title="Install calendar">
      {query.m === "saved" && <p className="notice notice-ok">Saved. New sales get dates from these settings.</p>}
      {query.m === "blocked" && <p className="notice notice-ok">Day blocked. It won&apos;t be offered.</p>}
      {query.m === "unblocked" && <p className="notice notice-ok">Day opened back up.</p>}
      {problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {!settings.configured && (
        <p className="notice notice-warn">
          Not set up yet. Until you save these settings, sold jobs can&apos;t offer install dates to homeowners.
        </p>
      )}

      <div className="job-grid">
        <section className="panel">
          <h2 className="section-title">When you install</h2>
          <form className="stack" method="post" action="/api/calendar">
            <fieldset className="seg-field">
              <legend>Work days</legend>
              {DAY_NAMES.map((name, i) => (
                <label key={name} className="seg-option day-option">
                  <input type="checkbox" name="day" value={i} defaultChecked={settings.workDays.includes(i)} />
                  {name}
                </label>
              ))}
            </fieldset>
            <div className="pair-even">
              <label>
                Installs per day
                <input name="per_day" inputMode="numeric" defaultValue={settings.jobsPerDay} required maxLength={2} />
                <span className="hint">All crews together</span>
              </label>
              <label>
                Days before the first install
                <input name="lead" inputMode="numeric" defaultValue={settings.leadDays} required maxLength={3} />
                <span className="hint">Time for materials and permits</span>
              </label>
            </div>
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Save
              </button>
            </div>
          </form>
        </section>

        <section className="panel">
          <h2 className="section-title">Days off</h2>
          <form className="block-form" method="post" action="/api/calendar/block">
            <input type="hidden" name="action" value="block" />
            <label>
              Day
              <input type="date" name="day" min={today} required />
            </label>
            <label>
              Why <span className="hint">optional</span>
              <input name="reason" maxLength={80} placeholder="Holiday, rain, crew off…" />
            </label>
            <button className="btn btn-quiet btn-sm" type="submit">
              Block day
            </button>
          </form>
          {blocked.length > 0 ? (
            <ul className="blocked-list">
              {blocked.map((b) => (
                <li key={b.day}>
                  <span>
                    {b.label}
                    {b.reason && <span className="muted small"> · {b.reason}</span>}
                  </span>
                  <form method="post" action="/api/calendar/block">
                    <input type="hidden" name="action" value="unblock" />
                    <input type="hidden" name="day" value={b.day} />
                    <button className="link-btn" type="submit">
                      Open it
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No days blocked.</p>
          )}
        </section>

        <section className="panel span-all">
          <div className="panel-head">
            <h2 className="section-title">Next {WEEKS} weeks</h2>
            <span className="cal-nav">
              {offset > 0 && <a href={offset - WEEKS > 0 ? `/calendar?w=${offset - WEEKS}` : "/calendar"}>← Earlier</a>}
              <a href={`/calendar?w=${offset + WEEKS}`}>Later →</a>
            </span>
          </div>
          <div className="cal-legend small muted">
            <span className="key key-open" /> Open <span className="key key-full" /> Full{" "}
            <span className="key key-off" /> Off or blocked
          </div>
          <div className="cal" role="table" aria-label="Install calendar">
            {DAY_NAMES.map((d) => (
              <div key={d} className="cal-dow" role="columnheader">
                {d}
              </div>
            ))}
            {days.map((d) => {
              const past = d.day < today;
              const state = !d.workDay || d.blocked ? "off" : d.open ? "open" : "full";
              const date = Number(d.day.slice(8));
              return (
                <div
                  key={d.day}
                  role="cell"
                  className={`cal-day cal-${state}${past ? " cal-past" : ""}${d.day === today ? " cal-today" : ""}`}
                >
                  <span className="cal-date">
                    {date === 1 || d === days[0] ? `${MONTH.format(new Date(`${d.day}T00:00:00Z`))} ${date}` : date}
                  </span>
                  {d.blocked && <span className="cal-note">{d.blocked}</span>}
                  {d.booked.map((b) => (
                    <a key={b.jobId} className="cal-job" href={`/jobs/${b.jobId}`}>
                      {b.label}
                    </a>
                  ))}
                  {state === "open" && !past && settings.jobsPerDay > 1 && (
                    <span className="cal-note">{settings.jobsPerDay - d.booked.length} open</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </Shell>
  );
}
