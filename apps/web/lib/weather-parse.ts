// The parts of Weather that only read and judge data (no network), so they can be tested on their own.

export type StormReport = {
  kind: "hail" | "wind";
  /** The storm-report day (NOAA runs 6am to 6am Central). */
  day: string;
  time: string;
  /** Hail size in inches, or wind gust in mph. Null when not measured. */
  size: number | null;
  place: string;
  county: string;
  state: string;
  lat: number;
  lon: number;
  note: string;
};

/** "2026-12-23" → "261223", NOAA's file names. */
export const spcDay = (d: string) => d.slice(2).replace(/-/g, "");

/** Reads one NOAA storm-report file. Their comments can hold commas, so the rest of the line is the comment. */
export function parseStormCsv(text: string, kind: "hail" | "wind", day: string): StormReport[] {
  const out: StormReport[] = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    const f = line.split(",");
    if (f.length < 7) continue;
    const lat = Number(f[5]);
    const lon = Number(f[6]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const raw = Number(f[1]);
    const size = !Number.isFinite(raw) || raw <= 0 ? null : kind === "hail" ? raw / 100 : raw;
    const t = (f[0] ?? "").padStart(4, "0");
    out.push({
      kind,
      day,
      time: /^\d{4}$/.test(t) ? `${t.slice(0, 2)}:${t.slice(2)} UTC` : "",
      size,
      place: (f[2] ?? "").trim().slice(0, 80),
      county: (f[3] ?? "").trim().slice(0, 60),
      state: (f[4] ?? "").trim().slice(0, 2),
      lat,
      lon,
      note: f.slice(7).join(",").trim().slice(0, 300),
    });
  }
  return out;
}

/** Miles between two points. */
export function miles(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type DayForecast = {
  date: string;
  name: string;
  high: number | null;
  /** Overnight low (and the only temperature when the forecast starts tonight). */
  low: number | null;
  rain: number | null;
  wind: string;
  windMph: number | null;
  short: string;
};

/** Whether a forecast day is a bad day to be on a roof, and why. */
export function roofRisk(d: DayForecast): string | null {
  const why: string[] = [];
  if ((d.rain ?? 0) >= 50) why.push(`${d.rain}% chance of rain`);
  if ((d.windMph ?? 0) >= 25) why.push(`wind to ${d.windMph} mph`);
  if (/thunder|storm/i.test(d.short)) why.push("storms");
  if (d.high !== null && d.high < 40) why.push(`high of ${d.high}°`);
  return why.length ? why.join(", ") : null;
}

export const hailLabel = (inches: number | null) => {
  if (inches === null) return "Size not given";
  const names: [number, string][] = [
    [4.5, "softball"],
    [2.75, "baseball"],
    [2.5, "tennis ball"],
    [1.75, "golf ball"],
    [1.5, "ping pong ball"],
    [1.25, "half dollar"],
    [1, "quarter"],
    [0.88, "nickel"],
    [0.75, "penny"],
  ];
  const name = names.find(([min]) => inches >= min)?.[1];
  return `${inches.toFixed(2)}"${name ? ` (${name})` : ""}`;
};
