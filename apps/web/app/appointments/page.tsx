import { redirect } from "next/navigation";
import { APPOINTMENT_KINDS, listAppointments, listTeam, type Appointment } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { clock, seesAllAppointments } from "@/lib/appointments";
import { todayIn, UUID } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<{ view?: string; date?: string; rep?: string; m?: string; e?: string }> };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const monday = (iso: string) => addDays(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));
const fmt = (iso: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

/** Appointment calendars: each salesperson's, or everyone's, by week, month or day. */
export default async function AppointmentsPage({ searchParams }: Props) {
  const user = await requireUser();
  const q = await searchParams;
  const all = seesAllAppointments(user);
  const view = q.view === "month" || q.view === "day" ? q.view : "week";
  const data = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    const anchor = q.date && DATE.test(q.date) ? q.date : today;
    const rep = all ? (q.rep && UUID.test(q.rep) ? q.rep : null) : user.userId;
    let from = anchor;
    let to = anchor;
    if (view === "week") {
      from = monday(anchor);
      to = addDays(from, 6);
    } else if (view === "month") {
      from = monday(`${anchor.slice(0, 7)}-01`);
      to = addDays(from, 41);
    }
    const appts = await listAppointments(tx, { from, to, ...(rep ? { userId: rep } : {}) });
    const team = all ? (await listTeam(tx)).filter((t) => t.status !== "disabled") : [];
    return { today, anchor, rep, from, to, appts, team };
  });
  if (!data) redirect("/");
  const branding = await tenantBranding(user.tenantId);
  const { today, anchor, rep, from, appts, team } = data;
  const errors = readErrors(q.e);
  const byDay = new Map<string, Appointment[]>();
  for (const a of appts) byDay.set(a.date, [...(byDay.get(a.date) ?? []), a]);
  const link = (o: { view?: string; date?: string }) => {
    const p = new URLSearchParams({ view: o.view ?? view, date: o.date ?? anchor });
    if (rep && all) p.set("rep", rep);
    return `/appointments?${p.toString()}`;
  };
  const step = view === "day" ? 1 : view === "week" ? 7 : 0;
  const prev =
    view === "month"
      ? (() => {
          const d = new Date(`${anchor.slice(0, 7)}-01T12:00:00Z`);
          d.setUTCMonth(d.getUTCMonth() - 1);
          return d.toISOString().slice(0, 10);
        })()
      : addDays(anchor, -step);
  const next =
    view === "month"
      ? (() => {
          const d = new Date(`${anchor.slice(0, 7)}-01T12:00:00Z`);
          d.setUTCMonth(d.getUTCMonth() + 1);
          return d.toISOString().slice(0, 10);
        })()
      : addDays(anchor, step);
  const heading =
    view === "month"
      ? fmt(anchor, { month: "long", year: "numeric" })
      : view === "week"
        ? `${fmt(from, { month: "short", day: "numeric" })} – ${fmt(addDays(from, 6), { month: "short", day: "numeric", year: "numeric" })}`
        : fmt(anchor, { weekday: "long", month: "long", day: "numeric" });
  const who = all && rep ? team.find((t) => t.userId === rep)?.name : null;

  const chip = (a: Appointment, full = false) => (
    <a key={a.id} href={`/appointments/${a.id}`} className={`appt-chip k-${a.kind} s-${a.status}`}>
      <span className="appt-time">{clock(a.start)}</span>
      <span className="appt-what">
        {a.customerName ?? a.title}
        {full && <small> · {APPOINTMENT_KINDS[a.kind]}</small>}
      </span>
      {all && !rep && <span className="appt-rep">{a.repName.split(" ")[0]}</span>}
      {full && a.location && <small className="appt-where">{a.location}</small>}
    </a>
  );

  return (
    <Shell
      user={user}
      branding={branding}
      section="appointments"
      title={all ? (who ? `${who}'s appointments` : "Appointments") : "My appointments"}
      actions={
        <a className="btn btn-primary btn-sm" href={`/appointments/new?date=${view === "day" ? anchor : today}`}>
          New appointment
        </a>
      }
    >
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {q.m === "appt_saved" && <p className="notice notice-ok">Appointment saved.</p>}
      {q.m?.startsWith("appt_") && q.m !== "appt_saved" && <p className="notice notice-ok">Appointment updated.</p>}

      <div className="appt-bar">
        <div className="appt-nav">
          <a className="btn btn-quiet btn-sm" href={link({ date: prev })} aria-label="Previous">
            ‹
          </a>
          <a className="btn btn-quiet btn-sm" href={link({ date: today })}>
            Today
          </a>
          <a className="btn btn-quiet btn-sm" href={link({ date: next })} aria-label="Next">
            ›
          </a>
          <strong className="appt-heading">{heading}</strong>
        </div>
        <div className="appt-tools">
          {all && (
            <form action="/appointments" className="appt-rep-pick">
              <input type="hidden" name="view" value={view} />
              <input type="hidden" name="date" value={anchor} />
              <select name="rep" defaultValue={rep ?? ""} aria-label="Whose calendar">
                <option value="">Everyone</option>
                {team.map((t) => (
                  <option key={t.userId} value={t.userId}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button className="btn btn-quiet btn-sm" type="submit">
                Show
              </button>
            </form>
          )}
          <div className="seg seg-sm" role="group" aria-label="View">
            {(["day", "week", "month"] as const).map((v) => (
              <a key={v} href={link({ view: v })} aria-current={view === v ? "true" : undefined}>
                {v === "day" ? "Day" : v === "week" ? "Week" : "Month"}
              </a>
            ))}
          </div>
        </div>
      </div>

      {view === "week" && (
        <div className="appt-week">
          {WEEKDAYS.map((w, i) => {
            const day = addDays(from, i);
            const list = byDay.get(day) ?? [];
            return (
              <section key={day} className={`appt-day${day === today ? " today" : ""}`}>
                <a className="appt-day-head" href={link({ view: "day", date: day })}>
                  <span>{w}</span>
                  <strong>{Number(day.slice(8))}</strong>
                </a>
                <div className="appt-day-list">
                  {list.length === 0 ? <span className="appt-empty">—</span> : list.map((a) => chip(a))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {view === "month" && (
        <div className="appt-month">
          {WEEKDAYS.map((w) => (
            <div key={w} className="appt-month-head">
              {w}
            </div>
          ))}
          {Array.from({ length: 42 }, (_, i) => {
            const day = addDays(from, i);
            const list = byDay.get(day) ?? [];
            const out = day.slice(0, 7) !== anchor.slice(0, 7);
            return (
              <div key={day} className={`appt-cell${out ? " out" : ""}${day === today ? " today" : ""}`}>
                <a className="appt-cell-day" href={link({ view: "day", date: day })}>
                  {Number(day.slice(8))}
                </a>
                {list.slice(0, 3).map((a) => chip(a))}
                {list.length > 3 && (
                  <a className="appt-more" href={link({ view: "day", date: day })}>
                    +{list.length - 3} more
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}

      {view === "day" && (
        <section className="panel">
          {(byDay.get(anchor) ?? []).length === 0 ? (
            <p className="muted">
              Nothing booked. <a href={`/appointments/new?date=${anchor}`}>Book an appointment</a>
            </p>
          ) : (
            <div className="appt-agenda">{(byDay.get(anchor) ?? []).map((a) => chip(a, true))}</div>
          )}
        </section>
      )}

      <p className="appt-legend small">
        {Object.entries(APPOINTMENT_KINDS).map(([k, label]) => (
          <span key={k} className={`k-${k}`}>
            <i /> {label}
          </span>
        ))}
      </p>
    </Shell>
  );
}
