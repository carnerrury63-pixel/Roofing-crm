import "server-only";
import type { TenantTx } from "@reroof/db";
import { forecastAt, miles, roofRisk, stormReports, type DayForecast, type StormReport } from "./weather";

/** The middle of where this company works: the middle of its jobs' map points. */
export async function companyCenter(tx: TenantTx): Promise<{ lat: number; lon: number } | null> {
  const c = await tx.one<{ lat: number | null; lon: number | null }>(
    `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY p.latitude) AS lat,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY p.longitude) AS lon
       FROM jobs j JOIN properties p ON p.id = j.property_id
      WHERE p.latitude IS NOT NULL AND p.longitude IS NOT NULL`,
  );
  return c?.lat != null && c.lon != null ? { lat: c.lat, lon: c.lon } : null;
}

/** How many of this company's job addresses still need a map point (and could get one). */
export async function addressesWaiting(tx: TenantTx): Promise<number> {
  const r = await tx.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM jobs j JOIN properties p ON p.id = j.property_id
      WHERE p.latitude IS NULL AND p.map_point_result IS DISTINCT FROM 'not_found'`,
  );
  return r?.n ?? 0;
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Storm reports near the company (or in its state, until its jobs have map points). */
export async function stormsNear(input: {
  center: { lat: number; lon: number } | null;
  state: string;
  today: string;
  days: number;
  near: number;
  kind: "hail" | "wind" | "all";
}): Promise<{ reports: (StormReport & { away: number | null })[]; reached: number }> {
  const days = Array.from({ length: input.days }, (_, i) => addDays(input.today, -i));
  const got = await stormReports(days, { today: input.today });
  const reports = got.reports
    .filter((r) => input.kind === "all" || r.kind === input.kind)
    .map((r) => ({ ...r, away: input.center ? miles(input.center.lat, input.center.lon, r.lat, r.lon) : null }))
    .filter((r) => (r.away === null ? !!input.state && r.state === input.state : r.away <= input.near));
  return { reports, reached: got.reached };
}

export type InstallDay = {
  id: string;
  name: string;
  address: string;
  date: string;
  day: DayForecast | null;
  risk: string | null;
};

type InstallRow = {
  id: string;
  name: string;
  street: string;
  city: string;
  lat: number | null;
  lon: number | null;
  install_date: string;
};

/** Installs in the next 7 days (database only). */
export async function upcomingInstalls(tx: TenantTx, today: string): Promise<InstallRow[]> {
  return tx.query<InstallRow>(
    `SELECT j.id, c.name, p.street, p.city, p.latitude AS lat, p.longitude AS lon, j.install_date::text AS install_date
       FROM jobs j JOIN properties p ON p.id = j.property_id JOIN customers c ON c.id = j.customer_id
      WHERE j.stage <> 'lost' AND j.install_date BETWEEN $1::date AND $1::date + 6
      ORDER BY j.install_date, c.name LIMIT 200`,
    [today],
  );
}

/**
 * The forecast at each install (one forecast per ~7-mile area, at most 25). Called after the database work is
 * done, so no database connection waits on the weather service.
 */
export async function installForecasts(
  rows: InstallRow[],
  center: { lat: number; lon: number } | null,
): Promise<InstallDay[]> {
  const where = (lat: number | null, lon: number | null) => (lat !== null && lon !== null ? { lat, lon } : center);
  const keyOf = (p: { lat: number; lon: number }) => `${p.lat.toFixed(1)},${p.lon.toFixed(1)}`;
  const areas = new Map<string, { lat: number; lon: number }>();
  for (const r of rows) {
    const p = where(r.lat, r.lon);
    if (p && areas.size < 25) areas.set(keyOf(p), p);
  }
  const forecasts = new Map<string, DayForecast[] | null>();
  await Promise.all([...areas].map(async ([k, p]) => forecasts.set(k, await forecastAt(p.lat, p.lon))));
  return rows.map((r) => {
    const p = where(r.lat, r.lon);
    const day = p ? ((forecasts.get(keyOf(p)) ?? null)?.find((d) => d.date === r.install_date) ?? null) : null;
    return {
      id: r.id,
      name: r.name,
      address: [r.street, r.city].filter(Boolean).join(", "),
      date: r.install_date,
      day,
      risk: day ? roofRisk(day) : null,
    };
  });
}
