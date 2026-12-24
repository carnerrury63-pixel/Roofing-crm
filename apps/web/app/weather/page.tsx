import { after } from "next/server";
import { getProfile } from "@reroof/db";
import { fillMapPoints } from "@/lib/map-points";
import { addressesWaiting } from "@/lib/weather-data";
import { Shell } from "@/components/shell";
import { WeatherMap, type MapDot } from "@/components/weather-map";
import { todayIn } from "@/lib/jobs";
import { canvassOpenTo } from "@/lib/product";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";
import {
  forecastAt,
  hailLabel,
  miles,
  roofRisk,
  stormReports,
  type DayForecast,
  type StormReport,
} from "@/lib/weather";

export const dynamic = "force-dynamic";

const NEAR = [25, 50, 100, 250] as const;
const SPANS = [1, 3, 7] as const;
const JOB_MILES = 3;

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const nice = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

type JobSpot = { id: string; name: string; address: string; lat: number; lon: number; installDate: string | null };

/** Weather: hail and wind reports near the company, and the forecast for upcoming install days. */
export default async function WeatherPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; days?: string; near?: string; kind?: string }>;
}) {
  const user = await requireUser();
  const q = await searchParams;
  const tab = q.tab === "installs" ? "installs" : "storms";
  const span = SPANS.find((s) => String(s) === q.days) ?? 3;
  const near = NEAR.find((s) => String(s) === q.near) ?? 50;
  const kind = q.kind === "wind" ? "wind" : q.kind === "all" ? "all" : "hail";
  const branding = await tenantBranding(user.tenantId);

  const data = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const profile = await getProfile(tx);
    // The middle of where this company works: the middle of its jobs' addresses.
    const center = await tx.one<{ lat: number | null; lon: number | null }>(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY p.latitude) AS lat,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY p.longitude) AS lon
         FROM jobs j JOIN properties p ON p.id = j.property_id
        WHERE p.latitude IS NOT NULL AND p.longitude IS NOT NULL`,
    );
    const jobs = await tx.query<{
      id: string;
      name: string;
      street: string;
      city: string;
      lat: number;
      lon: number;
      install_date: string | null;
    }>(
      `SELECT j.id, c.name, p.street, p.city, p.latitude AS lat, p.longitude AS lon, j.install_date::text AS install_date
         FROM jobs j JOIN properties p ON p.id = j.property_id JOIN customers c ON c.id = j.customer_id
        WHERE j.stage <> 'lost' AND p.latitude IS NOT NULL AND p.longitude IS NOT NULL
        ORDER BY j.created_at DESC LIMIT 5000`,
    );
    const installs = await tx.query<{
      id: string;
      name: string;
      street: string;
      city: string;
      lat: number | null;
      lon: number | null;
      install_date: string;
    }>(
      `SELECT j.id, c.name, p.street, p.city, p.latitude AS lat, p.longitude AS lon, j.install_date::text AS install_date
         FROM jobs j JOIN properties p ON p.id = j.property_id JOIN customers c ON c.id = j.customer_id
        WHERE j.stage <> 'lost' AND j.install_date BETWEEN $1::date AND $1::date + 6
        ORDER BY j.install_date, c.name LIMIT 200`,
      [todayIn(tz)],
    );
    const waiting = await addressesWaiting(tx);
    return {
      tz,
      profile,
      waiting,
      center: center?.lat != null && center.lon != null ? { lat: center.lat, lon: center.lon } : null,
      jobs,
      installs,
    };
  });
  const today = todayIn(data.tz);
  // Job addresses still missing a map point get looked up once this page is on its way.
  if (data.waiting > 0) after(() => fillMapPoints({ tenantId: user.tenantId, limit: 60 }).catch(() => undefined));
  const spots: JobSpot[] = data.jobs.map((j) => ({
    id: j.id,
    name: j.name,
    address: [j.street, j.city].filter(Boolean).join(", "),
    lat: j.lat,
    lon: j.lon,
    installDate: j.install_date,
  }));

  let storms: (StormReport & { away: number | null; jobsNear: JobSpot[] })[] = [];
  let reached = 1;
  if (tab === "storms") {
    const days = Array.from({ length: span }, (_, i) => addDays(today, -i));
    const got = await stormReports(days, { today });
    reached = got.reached;
    storms = got.reports
      .filter((r) => kind === "all" || r.kind === kind)
      .map((r) => ({
        ...r,
        away: data.center ? miles(data.center.lat, data.center.lon, r.lat, r.lon) : null,
        jobsNear: [] as JobSpot[],
      }))
      .filter((r) => (r.away === null ? !!data.profile.state && r.state === data.profile.state : r.away <= near))
      .slice(0, 300);
    for (const r of storms) {
      const box = JOB_MILES / 69;
      r.jobsNear = spots
        .filter(
          (j) =>
            Math.abs(j.lat - r.lat) < box &&
            Math.abs(j.lon - r.lon) < box * 1.6 &&
            miles(j.lat, j.lon, r.lat, r.lon) <= JOB_MILES,
        )
        .slice(0, 50);
    }
  }
  const hail = storms.filter((r) => r.kind === "hail");
  const biggest = [...hail].sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];
  const jobsHit = new Set(storms.flatMap((r) => r.jobsNear.map((j) => j.id)));

  // Install days: one forecast per area (about 7 miles), at most 25 areas.
  const forecasts = new Map<string, DayForecast[] | null>();
  const installRows: {
    id: string;
    name: string;
    address: string;
    date: string;
    day: DayForecast | null;
    risk: string | null;
  }[] = [];
  if (tab === "installs") {
    const where = (lat: number | null, lon: number | null) =>
      lat !== null && lon !== null ? { lat, lon } : data.center;
    const keyOf = (p: { lat: number; lon: number }) => `${p.lat.toFixed(1)},${p.lon.toFixed(1)}`;
    const areas = new Map<string, { lat: number; lon: number }>();
    for (const i of data.installs) {
      const p = where(i.lat, i.lon);
      if (p && areas.size < 25) areas.set(keyOf(p), p);
    }
    await Promise.all([...areas].map(async ([k, p]) => forecasts.set(k, await forecastAt(p.lat, p.lon))));
    for (const i of data.installs) {
      const p = where(i.lat, i.lon);
      const day = p ? ((forecasts.get(keyOf(p)) ?? null)?.find((d) => d.date === i.install_date) ?? null) : null;
      installRows.push({
        id: i.id,
        name: i.name,
        address: [i.street, i.city].filter(Boolean).join(", "),
        date: i.install_date,
        day,
        risk: day ? roofRisk(day) : null,
      });
    }
  }

  const dots: MapDot[] = [
    ...storms.map((r) => ({
      lat: r.lat,
      lon: r.lon,
      kind: r.kind,
      size: r.size,
      label: `${r.kind === "hail" ? `Hail ${hailLabel(r.size)}` : `Wind ${r.size ? `${r.size} mph` : ""}`} · ${r.place}, ${r.state} · ${nice(r.day)}${r.jobsNear.length ? ` · ${r.jobsNear.length} of your jobs within ${JOB_MILES} mi` : ""}`,
    })),
    ...(tab === "storms"
      ? spots
          .slice(0, 2000)
          .map((j) => ({ lat: j.lat, lon: j.lon, kind: "job" as const, size: null, label: `${j.name} · ${j.address}` }))
      : []),
  ];
  const link = (o: Record<string, string>) => {
    const s = new URLSearchParams({ tab, days: String(span), near: String(near), kind, ...o });
    return `/weather?${s.toString()}`;
  };
  const canCanvass = canvassOpenTo(user);

  return (
    <Shell user={user} branding={branding} section="weather" title="Weather">
      <nav className="seg seg-scroll" aria-label="Weather views">
        <a href={link({ tab: "storms" })} aria-current={tab === "storms" ? "true" : undefined}>
          Hail &amp; storms
        </a>
        <a href={link({ tab: "installs" })} aria-current={tab === "installs" ? "true" : undefined}>
          Install days
        </a>
      </nav>

      {tab === "storms" ? (
        <>
          <div className="wx-filters">
            <nav className="seg" aria-label="How far back">
              {SPANS.map((s) => (
                <a key={s} href={link({ days: String(s) })} aria-current={span === s ? "true" : undefined}>
                  {s === 1 ? "Today" : `${s} days`}
                </a>
              ))}
            </nav>
            <nav className="seg" aria-label="How far away">
              {NEAR.map((s) => (
                <a key={s} href={link({ near: String(s) })} aria-current={near === s ? "true" : undefined}>
                  {s} mi
                </a>
              ))}
            </nav>
            <nav className="seg" aria-label="Which storms">
              <a href={link({ kind: "hail" })} aria-current={kind === "hail" ? "true" : undefined}>
                Hail
              </a>
              <a href={link({ kind: "wind" })} aria-current={kind === "wind" ? "true" : undefined}>
                Wind
              </a>
              <a href={link({ kind: "all" })} aria-current={kind === "all" ? "true" : undefined}>
                Both
              </a>
            </nav>
          </div>
          <section className="panel">
            {reached === 0 ? (
              <p className="notice notice-warn">
                NOAA&apos;s storm reports couldn&apos;t be reached just now. Try again in a few minutes.
              </p>
            ) : storms.length === 0 ? (
              <p className="muted">
                No {kind === "all" ? "hail or wind" : kind} reports{" "}
                {data.center ? `within ${near} miles` : `in ${data.profile.state || "your state"}`}{" "}
                {span === 1 ? "today" : `in the last ${span} days`}.
              </p>
            ) : (
              <p className="wx-summary">
                <strong>{storms.length}</strong> {kind === "all" ? "storm" : kind} report
                {storms.length === 1 ? "" : "s"} {data.center ? `within ${near} miles` : `in ${data.profile.state}`}{" "}
                {span === 1 ? "today" : `in the last ${span} days`}.
                {biggest && ` Biggest hail: ${hailLabel(biggest.size)} near ${biggest.place}, ${biggest.state}.`}
                {jobsHit.size > 0 && ` ${jobsHit.size} of your jobs are within ${JOB_MILES} miles of a report.`}
              </p>
            )}
            {data.waiting > 0 ? (
              <p className="small muted">
                Putting {data.waiting} job address{data.waiting === 1 ? "" : "es"} on the map so storms show by distance
                from your jobs. Check back in a minute.
              </p>
            ) : (
              !data.center && (
                <p className="small muted">Add addresses to jobs to see storms by distance from where you work.</p>
              )
            )}
            <WeatherMap dots={dots} center={data.center} radiusMiles={near} />
            <p className="small muted wx-key">
              <span className="wx-dot" style={{ background: "#eab308" }} /> under 1&quot;{" "}
              <span className="wx-dot" style={{ background: "#f97316" }} /> 1&quot;+{" "}
              <span className="wx-dot" style={{ background: "#dc2626" }} /> 1.75&quot;+{" "}
              <span className="wx-dot" style={{ background: "#7c3aed" }} /> wind{" "}
              <span className="wx-dot" style={{ background: "#2563eb" }} /> your jobs
            </p>
          </section>
          {storms.length > 0 && (
            <ul className="wx-list">
              {storms.slice(0, 150).map((r, i) => (
                <li key={`${r.day}-${r.time}-${r.lat}-${r.lon}-${i}`} className="panel wx-item">
                  <div className="wx-head">
                    <strong>
                      {r.kind === "hail" ? `Hail ${hailLabel(r.size)}` : `Wind${r.size ? ` ${r.size} mph` : ""}`}
                    </strong>
                    <span className="muted small">
                      {nice(r.day)}
                      {r.time ? ` · ${r.time}` : ""}
                    </span>
                  </div>
                  <p className="wx-place">
                    {r.place}, {r.county} County, {r.state}
                    {r.away !== null && <span className="muted"> · {r.away.toFixed(1)} mi away</span>}
                  </p>
                  {r.note && <p className="small muted">{r.note}</p>}
                  {r.jobsNear.length > 0 && (
                    <details className="wx-jobs">
                      <summary>
                        {r.jobsNear.length} of your job{r.jobsNear.length === 1 ? "" : "s"} within {JOB_MILES} miles
                      </summary>
                      <ul>
                        {r.jobsNear.slice(0, 20).map((j) => (
                          <li key={j.id}>
                            <a href={`/jobs/${j.id}`}>{j.name}</a> <span className="muted small">{j.address}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <div className="wx-actions">
                    {canCanvass && (
                      <a
                        className="btn btn-sm btn-primary"
                        href={`/canvass?at=${r.lat.toFixed(4)},${r.lon.toFixed(4)}&label=${encodeURIComponent(`${r.kind === "hail" ? "Hail" : "Wind"} ${nice(r.day)}: ${r.place}`)}`}
                      >
                        Canvass here
                      </a>
                    )}
                    <a
                      className="btn btn-sm btn-quiet"
                      href={`https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lon}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Directions
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="small muted">
            Storm reports come from NOAA&apos;s Storm Prediction Center. They&apos;re early reports from trained
            spotters and the public, so a few may be corrected later. Days run 6am to 6am Central.
          </p>
        </>
      ) : (
        <>
          <section className="panel">
            <h2 className="section-title">Installs in the next 7 days</h2>
            {installRows.length === 0 ? (
              <p className="muted">No installs are scheduled in the next 7 days.</p>
            ) : (
              <ul className="wx-installs">
                {installRows.map((i) => (
                  <li key={i.id} className={i.risk ? "is-risky" : ""}>
                    <div>
                      <a href={`/jobs/${i.id}`}>
                        <strong>{i.name}</strong>
                      </a>
                      <span className="muted small"> {i.address}</span>
                      <p className="small">{nice(i.date)}</p>
                    </div>
                    <div className="wx-fc">
                      {i.day ? (
                        <>
                          <span>
                            {i.day.high !== null ? `${i.day.high}° · ` : ""}
                            {i.day.short}
                          </span>
                          <span className="muted small">
                            Rain {i.day.rain ?? 0}% · Wind {i.day.wind || "calm"}
                          </span>
                          {i.risk && <span className="wx-risk">Heads up: {i.risk}</span>}
                        </>
                      ) : (
                        <span className="muted small">No forecast for this day yet</span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="small muted">Forecasts come from the National Weather Service and update every hour.</p>
        </>
      )}
    </Shell>
  );
}
