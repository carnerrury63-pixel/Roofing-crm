import { findRoofs, groundUnder } from "./buildings.js";
import { insidePolygon } from "./grid.js";
import {
  aerialPhoto,
  findAddress,
  groundHeight,
  houseNumbers,
  photoSquare,
  sameHouse,
  readScan,
  RoofDataError,
  surveysAt,
  type Fetch,
  type HouseNumber,
  type Scan,
  type Survey,
} from "./sources.js";
import type { PhotoShift } from "./align.js";
import { moved, type LonLat } from "./geo.js";
import type { FoundBuilding, PointCloud } from "./types.js";

/** Bump when the measuring changes, so old results can be told from new ones. */
export const ENGINE_VERSION = "0.4";

/** How far around the address to look, meters. Addresses are often placed at the street, not the house. */
const LOOK = 75;
/** Around a pin on the house itself, less is needed. */
const PIN_LOOK = 45;
/** The photo a person drops the pin on reaches farther, in case the address landed well down the street. */
export const PIN_PHOTO = 110;
/** How many of those photo squares a person can move in each direction, and how far the pin can go. */
export const PIN_TILES = 3;
export const PIN_REACH = PIN_PHOTO * (2 * PIN_TILES + 1);

export type ScanReport = {
  engine: string;
  matchedAddress: string;
  lon: number;
  lat: number;
  survey: string;
  /** YYYY-MM-DD the plane flew, or null if only the year (or nothing) is known. */
  flownOn: string | null;
  surveyYear: number | null;
  heightsWere: "meters" | "feet";
  pointsUsed: number;
  megabytes: number;
  seconds: number;
  /** Half the width of the photo square, meters. */
  photoRadius: number;
  /** How far the photo sits from the laser scan, meters. Only moves the outline drawn on the photo. */
  photoShift?: PhotoShift | null;
  buildings: FoundBuilding[];
  /** The listed address on or nearest the measured roof, when there is one close by. */
  closestAddress?: string | null;
};

/**
 * Whether a scan's heights are meters or feet, by comparing its ground with the official ground height.
 * Getting this wrong would make every pitch more than three times too steep, so if it isn't clear, stop.
 */
export function heightUnit(scanGround: number, officialMeters: number): "meters" | "feet" | null {
  const asMeters = Math.abs(scanGround - officialMeters);
  const asFeet = Math.abs(scanGround * 0.3048 - officialMeters);
  if (asMeters < 4 && asFeet > 8) return "meters";
  if (asFeet < 4 && asMeters > 8) return "feet";
  return null;
}

/** Ground points per square meter don't matter; what's on the roofs does. */
function density(cloud: PointCloud): number {
  let n = 0;
  for (let i = 0; i < cloud.last.length; i++) {
    if (cloud.last[i] === 1 && Math.abs(cloud.x[i]!) < 40 && Math.abs(cloud.y[i]!) < 40) n++;
  }
  return n / 6400;
}

type Options = { fetcher?: Fetch };
const fetcherFrom = (o: Options): Fetch => o.fetcher ?? ((url, init) => fetch(url, init));

export type Located = LonLat & {
  matched: string;
  photo: Uint8Array | null;
  photoRadius: number;
  /** One wide photo of everywhere the pin can go. */
  mapPhoto: Uint8Array | null;
  /** True when the spot is the house itself, from the address list, not a guess along the street. */
  exact: boolean;
};

/** Finds the job's house, with a photo to check it on. */
export async function locateProperty(address: string, options: Options = {}): Promise<Located> {
  const fetcher = fetcherFrom(options);
  let at = await findAddress(fetcher, address);
  const number = Number.parseInt(address, 10);
  let exact = false;
  if (Number.isFinite(number)) {
    // The street lookup guesses along the block and can be well off on long rural lots.
    const listed = (await houseNumbers(fetcher, at, 3000, number).catch(() => [])).filter((h) => sameHouse(address, h));
    const [nearest] = listed.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    if (nearest) {
      at = { ...moved(at, nearest.x, nearest.y), matched: at.matched };
      exact = true;
    }
  }
  const [photo, wide] = await Promise.all([
    aerialPhoto(fetcher, at, PIN_PHOTO, 1600),
    mapPhoto(at, options).catch(() => null),
  ]);
  return { ...at, photo, mapPhoto: wide, photoRadius: PIN_PHOTO, exact };
}

/** One photo of everywhere the pin can go, sharp enough to tell houses apart. */
export function mapPhoto(at: LonLat, options: Options = {}): Promise<Uint8Array> {
  return photoSquare(fetcherFrom(options), at, PIN_REACH, 2048);
}

/** The sharper photo square `col` squares east and `row` squares north of the first one. */
export function photoTile(at: LonLat, col: number, row: number, options: Options = {}): Promise<Uint8Array> {
  const step = 2 * PIN_PHOTO;
  return photoSquare(fetcherFrom(options), moved(at, col * step, row * step), PIN_PHOTO, 800);
}

/** House numbers to draw on the photo. */
export function nearbyHouses(at: LonLat, options: Options = {}): Promise<HouseNumber[]> {
  return houseNumbers(fetcherFrom(options), at, PIN_REACH);
}

type Measured = { report: ScanReport; photo: Uint8Array | null };

/** Measures the one roof under a pin, given in meters east and north of the address spot. */
export async function measurePinned(
  at: LonLat & { matched: string },
  pin: { x: number; y: number },
  options: Options & { address?: string } = {},
): Promise<Measured> {
  const fetcher = fetcherFrom(options);
  const spot = { ...moved(at, pin.x, pin.y), matched: at.matched };
  const [found, houses] = await Promise.all([
    measureAround(spot, true, fetcher),
    houseNumbers(fetcher, spot, 60).catch(() => []),
  ]);
  const roof = found.report.buildings[0]?.roof;
  const away = (h: HouseNumber) => (roof && insidePolygon(roof.outline, h.x, h.y) ? 0 : Math.hypot(h.x, h.y));
  const [closest] = houses.filter((h) => away(h) < 45).sort((a, b) => away(a) - away(b));
  found.report.closestAddress = closest ? `${closest.number} ${closest.street}`.trim() : null;
  if (roof && closest && options.address && !houses.some((h) => away(h) === 0 && sameHouse(options.address ?? "", h))) {
    if (!sameHouse(options.address, closest)) {
      roof.flags.unshift(
        `Check the house: the closest listed address to your pin is ${found.report.closestAddress}, not the one on this job.`,
      );
    }
  }
  return found;
}

/** Address in, every roof near it out. Throws RoofDataError with a plain-words reason when it can't. */
export async function scanProperty(address: string, options: Options = {}): Promise<Measured> {
  const fetcher = fetcherFrom(options);
  return measureAround(await findAddress(fetcher, address), false, fetcher);
}

async function measureAround(at: LonLat & { matched: string }, pinned: boolean, fetcher: Fetch): Promise<Measured> {
  const started = Date.now();
  const look = pinned ? PIN_LOOK : LOOK;
  const [surveys, official, photo] = await Promise.all([
    surveysAt(fetcher, at),
    groundHeight(fetcher, at),
    aerialPhoto(fetcher, at, look),
  ]);
  if (surveys.length === 0) throw new RoofDataError("No free government laser scan covers this address yet.");

  // Newest first; keep looking only while the points are too thin to trust.
  let best: { survey: Survey; scan: Scan; density: number } | null = null;
  let problem: unknown = null;
  for (const survey of surveys.slice(0, 3)) {
    try {
      const scan = await readScan(fetcher, survey, at, look);
      const d = density(scan.cloud);
      if (d > 0.5 && (best === null || d > best.density * 1.5)) best = { survey, scan, density: d };
      if (best !== null && best.density >= 6) break;
    } catch (e) {
      problem = e;
    }
  }
  if (best === null) {
    throw problem instanceof RoofDataError
      ? problem
      : new RoofDataError("The laser scan covering this address is too thin to measure a roof.");
  }

  const { cloud, flown, bytes } = best.scan;
  const ground = groundUnder(cloud)?.(0, 0);
  if (ground === undefined || !Number.isFinite(ground)) {
    throw new RoofDataError("The laser scan here doesn't mark the ground, so roof heights can't be worked out.");
  }
  const unit = heightUnit(ground, official);
  if (unit === null) {
    throw new RoofDataError(
      "The laser scan's heights don't match the official ground height here, so it can't be trusted.",
    );
  }
  if (unit === "feet") for (let i = 0; i < cloud.z.length; i++) cloud.z[i]! *= 0.3048;

  // A pin can land a little off the roof; more than a few steps off is a different building or none.
  const buildings = findRoofs(cloud, pinned ? { within: 6, most: 1 } : {});
  if (buildings.length === 0) {
    throw new RoofDataError(
      pinned
        ? "No roof showed up where the pin is. Tap the middle of the roof and try again."
        : "No roof showed up in the laser scan near this address.",
    );
  }
  const year = flown?.getUTCFullYear() ?? best.survey.year;
  for (const b of buildings) {
    b.roof.flags.push(
      year === null
        ? "The scan's date isn't known. Make sure the house hasn't been added to since."
        : `The scan is from ${year}. Anything built or changed after that isn't in these numbers.`,
    );
  }
  return {
    report: {
      engine: ENGINE_VERSION,
      matchedAddress: at.matched,
      lon: at.lon,
      lat: at.lat,
      survey: best.survey.name,
      flownOn: flown?.toISOString().slice(0, 10) ?? null,
      surveyYear: year,
      heightsWere: unit,
      pointsUsed: cloud.x.length,
      megabytes: Math.round((bytes / 1e6) * 10) / 10,
      seconds: Math.round((Date.now() - started) / 100) / 10,
      photoRadius: look,
      buildings,
    },
    photo,
  };
}
