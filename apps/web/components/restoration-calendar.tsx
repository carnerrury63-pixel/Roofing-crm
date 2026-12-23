import { addDays, APPOINTMENT_KINDS, listAppointments, weekday, workDaysBetween, WORK_TRADES } from "@reroof/db";
import type { Branding } from "@reroof/theme";
import { Shell } from "@/components/shell";
import { dayLabel, timeLabel } from "@/components/restoration-panels";
import { todayIn } from "@/lib/jobs";
import { inDivision, type WorkingUser } from "@/lib/server";

const DAYS = 14;

/**
 * Restoration calendar: appointments (scope walks, adjuster meetings, final walkthroughs) and
 * the multi-day put-back work, day by day for two weeks.
 */
export async function RestorationCalendar({
  user,
  branding,
  query,
}: {
  user: WorkingUser;
  branding: Branding;
  query: Record<string, string | undefined>;
}) {
  const offset = Math.max(0, Math.min(26, Number(query.w ?? 0) || 0));
  const data = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    const start = addDays(today, -((weekday(today) + 6) % 7) + offset * 14); // Monday
    const end = addDays(start, DAYS - 1);
    const [work, appts] = await Promise.all([
      workDaysBetween(tx, start, end),
      listAppointments(tx, { from: start, to: end }),
    ]);
    return { today, start, work, appts };
  });
  const { today, start, work, appts } = data;
  const tomorrow = addDays(today, 1);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(start, i));

  return (
    <Shell user={user} branding={branding} section="calendar" title="Calendar">
      {query.m === "texts" && (
        <p className="notice notice-ok">
          {query.n === "0"
            ? "Nobody has work tomorrow, so there were no texts to write."
            : `${query.n} text${query.n === "1" ? "" : "s"} for tomorrow waiting in the Outbox for your OK.`}
        </p>
      )}
      <div className="toolbar">
        <div className="cal-nav">
          {offset > 0 && <a href={`/calendar?w=${offset - 1}`}>← Earlier</a>}
          {offset > 0 && <a href="/calendar">This week</a>}
          <a href={`/calendar?w=${offset + 1}`}>Later →</a>
        </div>
        <form method="post" action="/api/restoration/tomorrow-texts">
          <button className="btn btn-quiet btn-sm" type="submit">
            Write tomorrow&apos;s homeowner texts ({dayLabel(tomorrow)})
          </button>
        </form>
      </div>
      <ol className="rcal">
        {days.map((d) => {
          const dayWork = work.filter((w) => w.day === d);
          const dayAppts = appts.filter((a) => a.date === d);
          const weekend = [0, 6].includes(weekday(d));
          if (weekend && dayWork.length === 0 && dayAppts.length === 0) return null;
          return (
            <li key={d} className={`rcal-day${d === today ? " rcal-today" : ""}`}>
              <h3 className="rcal-date">
                {dayLabel(d)}
                {d === today && <span className="pill">Today</span>}
              </h3>
              {dayWork.length === 0 && dayAppts.length === 0 ? (
                <p className="muted small">Nothing scheduled</p>
              ) : (
                <ul className="rcal-items">
                  {dayAppts.map((a) => (
                    <li key={a.id} className="rcal-item rcal-appt">
                      <span className="rcal-time">{timeLabel(a.start)}</span>
                      <span className="rcal-kind">{APPOINTMENT_KINDS[a.kind]}</span>
                      {a.jobId ? (
                        <a href={`/jobs/${a.jobId}#appointments`}>{a.customerName}</a>
                      ) : (
                        <span>{a.title}</span>
                      )}
                      <span className="muted small">{a.repName}</span>
                    </li>
                  ))}
                  {dayWork.map((w) => (
                    <li key={w.id} className="rcal-item rcal-work">
                      <span className="rcal-time">
                        {timeLabel(w.arriveFrom)}–{timeLabel(w.arriveTo)}
                      </span>
                      <span className="tag-plain">{WORK_TRADES[w.trade]}</span>
                      <a href={`/jobs/${w.jobId}#schedule`}>{w.customerName}</a>
                      <span className="muted small">
                        {w.street}, {w.city}
                        {w.crewName ? ` · ${w.crewName}` : ""}
                      </span>
                      {w.status === "done" && <span className="pill">Done</span>}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </Shell>
  );
}
