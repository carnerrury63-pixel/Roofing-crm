import "server-only";
import { parseStormCsv, spcDay, type DayForecast, type StormReport } from "./weather-parse";

export { hailLabel, miles, roofRisk, type DayForecast, type StormReport } from "./weather-parse";

/**
 * Free US government weather data: storm reports (hail and damaging wind) from NOAA's Storm Prediction Center, and
 * forecasts from the National Weather Service. No keys, no cost. Results are cached so a busy office doesn't ask
 * NOAA for the same thing over and over.
 */

type Fetch = typeof fetch;
const SPC = () => (process.env.WEATHER_SPC_BASE ?? "https://www.spc.noaa.gov/climo/reports").replace(/\/$/, "");
const NWS = () => (process.env.WEATHER_NWS_BASE ?? "https://api.weather.gov").replace(/\/$/, "");
const AGENT = "RooferPrime CRM (roofing-crm-sigma.vercel.app)";

async function getText(url: string, f: Fetch, revalidate: number): Promise<string | null> {
  try {
    const res = await f(url, {
      headers: { "user-agent": AGENT },
      signal: AbortSignal.timeout(10000),
      next: { revalidate },
    } as RequestInit);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/** Hail and wind reports for these storm days (newest first). A day NOAA hasn't posted is skipped. */
export async function stormReports(days: string[], opts: { today: string; f?: Fetch } = { today: "" }) {
  const f = opts.f ?? fetch;
  const out: StormReport[] = [];
  let reached = 0;
  await Promise.all(
    days.slice(0, 14).flatMap((day) =>
      (["hail", "wind"] as const).map(async (kind) => {
        const name = day === opts.today ? `today_filtered_${kind}.csv` : `${spcDay(day)}_rpts_filtered_${kind}.csv`;
        // Today's reports change all day; past days are settled.
        const text = await getText(`${SPC()}/${name}`, f, day === opts.today ? 900 : 21600);
        if (text === null) return;
        reached++;
        out.push(...parseStormCsv(text, kind, day));
      }),
    ),
  );
  out.sort((a, b) => (a.day === b.day ? b.time.localeCompare(a.time) : b.day.localeCompare(a.day)));
  return { reports: out, reached };
}

/** The National Weather Service's 7-day forecast for a spot. Null if it can't be reached. */
export async function forecastAt(lat: number, lon: number, f: Fetch = fetch): Promise<DayForecast[] | null> {
  const point = await getText(`${NWS()}/points/${lat.toFixed(4)},${lon.toFixed(4)}`, f, 86400);
  if (point === null) return null;
  let url = "";
  try {
    url = String((JSON.parse(point) as { properties?: { forecast?: string } }).properties?.forecast ?? "");
  } catch {
    return null;
  }
  // Only follow the forecast link back to the same weather service.
  if (!url.startsWith(`${NWS()}/`)) return null;
  const text = await getText(url, f, 3600);
  if (text === null) return null;
  let periods: {
    name?: string;
    startTime?: string;
    isDaytime?: boolean;
    temperature?: number;
    windSpeed?: string;
    shortForecast?: string;
    probabilityOfPrecipitation?: { value?: number | null };
  }[] = [];
  try {
    periods = (JSON.parse(text) as { properties?: { periods?: typeof periods } }).properties?.periods ?? [];
  } catch {
    return null;
  }
  const byDay = new Map<string, DayForecast>();
  for (const p of periods.slice(0, 16)) {
    const date = (p.startTime ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const mph = Math.max(0, ...((p.windSpeed ?? "").match(/\d+/g)?.map(Number) ?? [0])) || null;
    const rain = typeof p.probabilityOfPrecipitation?.value === "number" ? p.probabilityOfPrecipitation.value : null;
    const had = byDay.get(date);
    if (!had) {
      byDay.set(date, {
        date,
        name: (p.name ?? "").slice(0, 30),
        high: p.isDaytime && typeof p.temperature === "number" ? p.temperature : null,
        low: !p.isDaytime && typeof p.temperature === "number" ? p.temperature : null,
        rain,
        wind: (p.windSpeed ?? "").slice(0, 30),
        windMph: mph,
        short: (p.shortForecast ?? "").slice(0, 80),
      });
    } else {
      if (!p.isDaytime && typeof p.temperature === "number") had.low = p.temperature;
      // Keep the worst of day and night for rain and wind.
      had.rain = Math.max(had.rain ?? 0, rain ?? 0) || had.rain;
      had.windMph = Math.max(had.windMph ?? 0, mph ?? 0) || had.windMph;
    }
  }
  return [...byDay.values()];
}
