import { getProfile } from "@reroof/db";
import type { WorkingUser } from "@/lib/server";
import { todayIn } from "@/lib/jobs";
import { forecastAt, hailLabel } from "@/lib/weather";
import { addressesWaiting, companyCenter, installForecasts, stormsNear, upcomingInstalls } from "@/lib/weather-data";
import { inDivision } from "@/lib/server";

const day = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

/** The Weather panel on Home: today's weather where you work, install days to watch, and recent hail nearby. */
export async function HomeWeather({ user }: { user: WorkingUser }) {
  // Database first, one question at a time, then let the connection go before asking the weather service.
  const base = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    const center = await companyCenter(tx);
    const profile = await getProfile(tx);
    const waiting = await addressesWaiting(tx);
    const rows = await upcomingInstalls(tx, today);
    return { today, center, state: profile.state ?? "", waiting, rows };
  });
  const [week, storms, installs] = await Promise.all([
    base.center ? forecastAt(base.center.lat, base.center.lon) : Promise.resolve(null),
    stormsNear({ center: base.center, state: base.state, today: base.today, days: 3, near: 50, kind: "hail" }),
    installForecasts(base.rows, base.center),
  ]);
  const now = week?.[0] ?? null;
  const risky = installs.filter((i) => i.risk);
  const hail = storms.reports;
  const biggest = [...hail].sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];

  return (
    <section className="panel home-wx">
      <div className="home-wx-head">
        <h2 className="section-title">Weather</h2>
        <a className="small" href="/weather">
          Open Weather ›
        </a>
      </div>
      {now ? (
        <div className="home-wx-now">
          <strong>{now.high !== null ? `${now.high}°` : now.low !== null ? `${now.low}°` : "—"}</strong>
          <span>
            {now.high === null && now.low !== null ? "Tonight: " : ""}
            {now.short}
            <span className="muted small">
              {" "}
              · Rain {now.rain ?? 0}% · Wind {now.wind || "calm"}
            </span>
          </span>
        </div>
      ) : (
        <p className="muted small">
          {base.center
            ? "The forecast couldn't be reached just now."
            : base.waiting > 0
              ? "The forecast shows up once your job addresses are on the map. They're being looked up now."
              : "Add addresses to jobs to see the forecast where you work."}
        </p>
      )}
      {week && week.length > 1 && (
        <ol className="home-wx-days">
          {week.slice(1, 6).map((d) => (
            <li key={d.date}>
              <span className="muted small">{day(d.date)}</span>
              <strong>{d.high !== null ? `${d.high}°` : "—"}</strong>
              <span className={`small ${(d.rain ?? 0) >= 50 ? "home-wx-wet" : "muted"}`}>{d.rain ?? 0}%</span>
            </li>
          ))}
        </ol>
      )}
      <ul className="home-wx-list">
        <li>
          {installs.length === 0 ? (
            <span className="muted">No installs in the next 7 days.</span>
          ) : risky.length === 0 ? (
            <span>
              {installs.length} install{installs.length === 1 ? "" : "s"} this week, no weather worries.
            </span>
          ) : (
            <span className="home-wx-warn">
              {risky.length} of {installs.length} install{installs.length === 1 ? "" : "s"} this week{" "}
              {risky.length === 1 ? "has" : "have"} a weather heads-up:{" "}
              {risky.slice(0, 2).map((r, i) => (
                <span key={r.id}>
                  {i > 0 ? ", " : ""}
                  <a href={`/jobs/${r.id}`}>{r.name}</a> ({day(r.date)}, {r.risk})
                </span>
              ))}
              {risky.length > 2 ? "…" : ""}
            </span>
          )}
        </li>
        <li>
          {storms.reached === 0 ? (
            <span className="muted">Storm reports couldn&apos;t be reached just now.</span>
          ) : hail.length === 0 ? (
            <span className="muted">
              No hail {base.center ? "within 50 miles" : `in ${base.state || "your state"}`} in the last 3 days.
            </span>
          ) : (
            <a href="/weather?days=3&near=50&kind=hail">
              {hail.length} hail report{hail.length === 1 ? "" : "s"}{" "}
              {base.center ? "within 50 miles" : `in ${base.state}`} in the last 3 days
              {biggest ? `, biggest ${hailLabel(biggest.size)}` : ""}
            </a>
          )}
        </li>
      </ul>
    </section>
  );
}

export function HomeWeatherLoading() {
  return (
    <section className="panel home-wx" aria-busy="true">
      <h2 className="section-title">Weather</h2>
      <p className="muted small">Getting the forecast…</p>
    </section>
  );
}
