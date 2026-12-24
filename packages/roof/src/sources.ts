import { Las } from "copc";
import { mercatorScale, toMercator, type LonLat } from "./geo.js";
import type { PointCloud } from "./types.js";

/**
 * Free US government data only, none of it behind a login. Every address the engine talks to is listed here;
 * nothing a user types can point it anywhere else. Terms for each are in docs/roof-engine.md.
 */
export const SOURCES = {
  /** US Census Bureau address lookup. */
  geocoder: "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress",
  /** USGS ground height at a point, used to tell whether a scan's heights are in meters or feet. */
  elevation: "https://epqs.nationalmap.gov/v1/json",
  /** Which laser surveys cover which places. */
  surveys: "https://raw.githubusercontent.com/hobuinc/usgs-lidar/master/boundaries/resources.geojson",
  /** USGS 3DEP laser scans. */
  scans: "https://s3-us-west-2.amazonaws.com/usgs-lidar-public/",
  /** USGS / USDA aerial photos. */
  photo: "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage",
} as const;

/**
 * Public lists of house numbers, by state. There is no open nationwide one: the federal list now asks for
 * a login. `box` is west, south, east, north; it only decides which list to ask.
 */
export const ADDRESS_LISTS: readonly { name: string; box: readonly [number, number, number, number]; url: string }[] = [
  {
    // Tennessee Emergency Communications Board, from the local 911 districts.
    name: "Tennessee",
    box: [-90.32, 34.98, -81.64, 36.69],
    url: "https://services1.arcgis.com/YuVBSS7Y1of2Qud1/arcgis/rest/services/Tennessee_NG911_Address_Points/FeatureServer/0/query",
  },
];

/** A problem worth telling the user about, in plain words. */
export class RoofDataError extends Error {
  override readonly name = "RoofDataError";
}

export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export async function get(fetcher: Fetch, url: string, what: string, tries = 3): Promise<Response> {
  let last = "";
  for (let n = 0; n < tries; n++) {
    if (n > 0) await new Promise((r) => setTimeout(r, 400 * 3 ** (n - 1)));
    try {
      const res = await fetcher(url, { signal: AbortSignal.timeout(30_000) });
      if (res.ok) return res;
      last = `status ${res.status}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) break;
    } catch (e) {
      last = e instanceof Error ? e.message : "no answer";
    }
  }
  throw new RoofDataError(`${what} didn't answer (${last}). Try again in a few minutes.`);
}

export async function findAddress(fetcher: Fetch, address: string): Promise<LonLat & { matched: string }> {
  const q = new URLSearchParams({ address, benchmark: "Public_AR_Current", format: "json" });
  const res = await get(fetcher, `${SOURCES.geocoder}?${q}`, "The government address lookup");
  const body = (await res.json()) as {
    result?: { addressMatches?: { matchedAddress?: string; coordinates?: { x?: number; y?: number } }[] };
  };
  const hit = body.result?.addressMatches?.[0];
  const lon = Number(hit?.coordinates?.x);
  const lat = Number(hit?.coordinates?.y);
  if (!hit || !Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw new RoofDataError("The address wasn't found. Check the street, city, state and ZIP on this job.");
  }
  return { lon, lat, matched: hit.matchedAddress ?? address };
}

/** A house and its number, in meters east and north of the spot asked about. */
export type HouseNumber = { number: string; street: string; x: number; y: number };

type AddressRow = {
  attributes?: { Add_Number?: number | null; AddNo_Full?: string | null; StNam_Full?: string | null };
  geometry?: { x?: number; y?: number };
};

/** The most the list gives in one answer. */
const PAGE = 2000;

/** House numbers within a square around a spot. Throws RoofDataError when there's no list for the place or it's down. */
export async function houseNumbers(fetcher: Fetch, at: LonLat, radius: number, only?: number): Promise<HouseNumber[]> {
  const list = ADDRESS_LISTS.find(({ box: [w, s, e, n] }) => at.lon >= w && at.lon <= e && at.lat >= s && at.lat <= n);
  if (!list) throw new RoofDataError("We don't have a house number list for this state yet.");
  const [mx, my] = toMercator(at);
  const { east, north } = mercatorScale(at.lat);
  const q = new URLSearchParams({
    where: only === undefined ? "1=1" : `Add_Number=${Math.trunc(only)}`,
    geometry: [mx - radius / east, my - radius / north, mx + radius / east, my + radius / north].join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "3857",
    outSR: "3857",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "Add_Number,AddNo_Full,StNam_Full",
    returnGeometry: "true",
    orderByFields: "OBJECTID",
    resultRecordCount: String(PAGE),
    f: "json",
  });
  const rows: AddressRow[] = [];
  for (let page = 0; page < 4; page++) {
    q.set("resultOffset", String(page * PAGE));
    const res = await get(fetcher, `${list.url}?${q}`, "The house number list", 2);
    // A refusal can come back with a success status.
    const body = (await res.json().catch(() => ({}))) as { features?: AddressRow[]; error?: { code?: number } };
    if (!Array.isArray(body.features)) {
      throw new RoofDataError(`The house number list refused the request (${body.error?.code ?? "no reason given"}).`);
    }
    rows.push(...body.features);
    if (body.features.length < PAGE) break;
  }
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    const number = String(r.attributes?.AddNo_Full?.trim() || (r.attributes?.Add_Number ?? "")).slice(0, 12);
    const street = String(r.attributes?.StNam_Full ?? "")
      .trim()
      .slice(0, 80);
    const [gx, gy] = [Number(r.geometry?.x), Number(r.geometry?.y)];
    if (number === "" || !Number.isFinite(gx) || !Number.isFinite(gy)) return [];
    const [x, y] = [Math.round((gx - mx) * east * 10) / 10, Math.round((gy - my) * north * 10) / 10];
    // Apartments repeat one number many times at one spot.
    const key = `${number}|${street}|${Math.round(x / 5)}|${Math.round(y / 5)}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ number, street, x, y }];
  });
}

const words = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
/** Direction and type words are written too many ways ("Cres", "Crescent") to compare. */
const LOOSE = new Set(
  "N S E W NE NW SE SW NORTH SOUTH EAST WEST ST STREET RD ROAD AVE AVENUE DR DRIVE LN LANE CT COURT CIR CIRCLE BLVD BOULEVARD PL PLACE CRES CRESCENT TRL TRAIL TER TERRACE PKWY PARKWAY HWY HIGHWAY WAY PIKE LOOP CV COVE SQ SQUARE PT POINT".split(
    " ",
  ),
);

/** Whether a listed house is the one on a job: same number, same street name. */
export function sameHouse(address: string, house: Pick<HouseNumber, "number" | "street">): boolean {
  const [number, ...rest] = words(address.split(",")[0] ?? "");
  if (number === undefined || words(house.number)[0] !== number) return false;
  const names = (list: string[]) => {
    const kept = list.filter((w) => !LOOSE.has(w));
    return kept.length > 0 ? kept : list;
  };
  const wanted = names(rest);
  const listed = names(words(house.street));
  return listed.length > 0 && listed.every((w) => wanted.includes(w));
}

export async function groundHeight(fetcher: Fetch, at: LonLat): Promise<number> {
  const q = new URLSearchParams({
    x: String(at.lon),
    y: String(at.lat),
    wkid: "4326",
    units: "Meters",
    includeDate: "false",
  });
  const res = await get(fetcher, `${SOURCES.elevation}?${q}`, "The government elevation service");
  const value = Number(((await res.json()) as { value?: unknown }).value);
  if (!Number.isFinite(value) || value < -500) {
    throw new RoofDataError(
      "The government elevation service has no ground height here, so the scan can't be checked.",
    );
  }
  return value;
}

export type Survey = { name: string; url: string; year: number | null };

type Ring = [number, number][];
type Feature = {
  properties?: Record<string, unknown> | null;
  geometry?: { type: string; coordinates: unknown } | null;
};

function inRings(rings: Ring[], lon: number, lat: number): boolean {
  let inside = false;
  for (const p of rings) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i]!;
      const [xj, yj] = p[j]!;
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** The survey year from its name, like TN_Middle_B1_2018 or IN_Statewide_D20. Null if it isn't there. */
export function surveyYear(name: string): number | null {
  // "2015_LAS_2017" was flown for 2015 and published in 2017; the flight is what matters.
  const flown = name.replace(/_LAS_\d{4}/g, "");
  const full = [...flown.matchAll(/(?<!\d)(20[0-3]\d)(?!\d)/g)].map((m) => Number(m[1]));
  if (full.length > 0) return Math.max(...full);
  const short = /_[A-D](\d{2})(?:_|$)/.exec(flown);
  return short ? 2000 + Number(short[1]) : null;
}

let surveyList: { at: number; features: Feature[] } | null = null;

/** Laser surveys covering a spot, newest first. The list is kept for a day. */
export async function surveysAt(fetcher: Fetch, at: LonLat, now = Date.now()): Promise<Survey[]> {
  if (surveyList === null || now - surveyList.at > 86_400_000) {
    const res = await get(fetcher, SOURCES.surveys, "The list of laser surveys");
    surveyList = { at: now, features: ((await res.json()) as { features?: Feature[] }).features ?? [] };
  }
  const out: Survey[] = [];
  for (const f of surveyList.features) {
    if (!f.geometry) continue;
    const polygons = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as Ring[][];
    if (!polygons.some((rings) => inRings(rings, at.lon, at.lat))) continue;
    const name = String(f.properties?.name ?? "");
    const listed = String(f.properties?.url ?? "");
    const url = listed.startsWith(SOURCES.scans) ? listed : `${SOURCES.scans}${encodeURIComponent(name)}/ept.json`;
    if (name) out.push({ name, url, year: surveyYear(name) });
  }
  return out.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
}

/** For tests. */
export function forgetSurveys(): void {
  surveyList = null;
}

type EptInfo = { bounds: [number, number, number, number, number, number]; dataType: string };

const MOST_POINTS = 4_000_000;
const MOST_FILES = 400;

export type Scan = {
  cloud: PointCloud;
  /** Middle date the plane flew over, when the points carry one. */
  flown: Date | null;
  bytes: number;
};

/** Runs jobs a few at a time. */
async function pooled<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/**
 * Downloads only the pieces of a survey that touch a square around the address, and turns them into
 * true meters east and north of it.
 */
export async function readScan(fetcher: Fetch, survey: Survey, at: LonLat, radius: number): Promise<Scan> {
  const root = survey.url.replace(/ept\.json$/, "");
  const info = (await (await get(fetcher, survey.url, "The laser scan storage")).json()) as EptInfo;
  if (info.dataType !== "laszip") throw new RoofDataError("This survey is stored in a format we don't read.");
  const [mx, my] = toMercator(at);
  const scale = mercatorScale(at.lat);
  const [rx, ry] = [radius / scale.east, radius / scale.north];
  const [bx0, by0, , bx1] = info.bounds;
  const edge = bx1 - bx0;

  const touches = (d: number, x: number, y: number) => {
    const s = edge / 2 ** d;
    const [x0, y0] = [bx0 + x * s, by0 + y * s];
    return x0 < mx + rx && x0 + s > mx - rx && y0 < my + ry && y0 + s > my - ry;
  };

  // Walk the tree of pieces, following only branches over the property.
  const keys: string[] = [];
  const pages = ["0-0-0-0"];
  const seenPages = new Set(pages);
  while (pages.length > 0) {
    const page = pages.pop()!;
    const res = await get(fetcher, `${root}ept-hierarchy/${page}.json`, "The laser scan storage");
    const tree = (await res.json()) as Record<string, number>;
    const queue = [page];
    while (queue.length > 0) {
      const key = queue.shift()!;
      const count = tree[key];
      if (count === undefined || count === 0) continue;
      const [d, x, y, z] = key.split("-").map(Number) as [number, number, number, number];
      if (!touches(d, x, y)) continue;
      if (count === -1) {
        if (!seenPages.has(key)) {
          seenPages.add(key);
          pages.push(key);
        }
        continue;
      }
      keys.push(key);
      for (let n = 0; n < 8; n++) {
        queue.push(`${d + 1}-${2 * x + (n & 1)}-${2 * y + ((n >> 1) & 1)}-${2 * z + ((n >> 2) & 1)}`);
      }
    }
  }
  if (keys.length > MOST_FILES) throw new RoofDataError("This spot has more laser data than one measurement can use.");

  let bytes = 0;
  let kept = 0;
  const pieces = await pooled(keys, 8, async (key) => {
    const res = await get(fetcher, `${root}ept-data/${key}.laz`, "The laser scan storage");
    const file = new Uint8Array(await res.arrayBuffer());
    bytes += file.byteLength;
    const header = Las.Header.parse(file);
    const view = Las.View.create(await Las.PointData.decompressFile(file), header);
    const read = (name: string) => (view.dimensions[name] ? view.getter(name) : null);
    const [X, Y, Z] = [view.getter("X"), view.getter("Y"), view.getter("Z")];
    const [cls, ret, rets, held, time] = [
      read("Classification"),
      read("ReturnNumber"),
      read("NumberOfReturns"),
      read("Withheld"),
      read("GpsTime"),
    ];
    const rows: number[] = [];
    for (let i = 0; i < view.pointCount; i++) {
      const dx = X(i) - mx;
      const dy = Y(i) - my;
      if (Math.abs(dx) > rx || Math.abs(dy) > ry || held?.(i) === 1) continue;
      const lastHit = !ret || !rets || ret(i) >= rets(i) ? 1 : 0;
      rows.push(dx * scale.east, dy * scale.north, Z(i), cls?.(i) ?? 1, lastHit, time?.(i) ?? 0);
    }
    kept += rows.length / 6;
    if (kept > MOST_POINTS) throw new RoofDataError("This spot has more laser data than one measurement can use.");
    return rows;
  });

  const n = pieces.reduce((s, p) => s + p.length / 6, 0);
  const cloud: PointCloud = {
    x: new Float64Array(n),
    y: new Float64Array(n),
    z: new Float64Array(n),
    cls: new Uint8Array(n),
    last: new Uint8Array(n),
  };
  const times: number[] = [];
  let k = 0;
  for (const p of pieces) {
    for (let i = 0; i < p.length; i += 6, k++) {
      cloud.x[k] = p[i]!;
      cloud.y[k] = p[i + 1]!;
      cloud.z[k] = p[i + 2]!;
      cloud.cls[k] = p[i + 3]!;
      cloud.last[k] = p[i + 4]!;
      if (k % 50 === 0) times.push(p[i + 5]!);
    }
  }
  return { cloud, flown: flightDate(times), bytes };
}

/** Survey times count seconds from January 6, 1980, less a billion. Older ones only say the second of the week. */
export function flightDate(times: readonly number[]): Date | null {
  const t = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
  if (t === undefined || Math.abs(t) <= 604_800) return null;
  const date = new Date(Date.UTC(1980, 0, 6) + (t + 1e9) * 1000);
  return date.getUTCFullYear() >= 2000 && date.getTime() < Date.now() ? date : null;
}

/** An aerial photo square around a spot, `radius` meters each way. Throws RoofDataError if the service is down. */
export async function photoSquare(fetcher: Fetch, at: LonLat, radius: number, pixels: number): Promise<Uint8Array> {
  const [mx, my] = toMercator(at);
  const { east, north } = mercatorScale(at.lat);
  const q = new URLSearchParams({
    bbox: [mx - radius / east, my - radius / north, mx + radius / east, my + radius / north].join(","),
    bboxSR: "3857",
    imageSR: "3857",
    size: `${pixels},${pixels}`,
    format: "jpg",
    f: "image",
  });
  const res = await get(fetcher, `${SOURCES.photo}?${q}`, "The aerial photo service", 2);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // An error can come back as a page with a success status; only keep a real JPEG.
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new RoofDataError("The aerial photo service sent no photo.");
  if (bytes.length >= 4_000_000) throw new RoofDataError("The aerial photo was too large.");
  return bytes;
}

/** The same, or null: for photos a run can do without. */
export function aerialPhoto(fetcher: Fetch, at: LonLat, radius: number, pixels = 900): Promise<Uint8Array | null> {
  return photoSquare(fetcher, at, radius, pixels).catch(() => null);
}
