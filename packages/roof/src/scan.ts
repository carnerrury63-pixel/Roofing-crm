import { findRoofs, groundUnder } from "./buildings.js";
import {
  aerialPhoto,
  findAddress,
  groundHeight,
  readScan,
  RoofDataError,
  surveysAt,
  type Fetch,
  type Scan,
  type Survey,
} from "./sources.js";
import type { FoundBuilding, PointCloud } from "./types.js";

/** Bump when the measuring changes, so old results can be told from new ones. */
export const ENGINE_VERSION = "0.2";

/** How far around the address to look, meters. Addresses are often placed at the street, not the house. */
const LOOK = 75;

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
  buildings: FoundBuilding[];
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

/** Address in, measured roofs out. Throws RoofDataError with a plain-words reason when it can't. */
export async function scanProperty(
  address: string,
  options: { fetcher?: Fetch } = {},
): Promise<{ report: ScanReport; photo: Uint8Array | null }> {
  const started = Date.now();
  const fetcher: Fetch = options.fetcher ?? ((url, init) => fetch(url, init));
  const at = await findAddress(fetcher, address);
  const [surveys, official, photo] = await Promise.all([
    surveysAt(fetcher, at),
    groundHeight(fetcher, at),
    aerialPhoto(fetcher, at, LOOK),
  ]);
  if (surveys.length === 0) throw new RoofDataError("No free government laser scan covers this address yet.");

  // Newest first; keep looking only while the points are too thin to trust.
  let best: { survey: Survey; scan: Scan; density: number } | null = null;
  let problem: unknown = null;
  for (const survey of surveys.slice(0, 3)) {
    try {
      const scan = await readScan(fetcher, survey, at, LOOK);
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

  const buildings = findRoofs(cloud);
  if (buildings.length === 0) throw new RoofDataError("No roof showed up in the laser scan near this address.");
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
      photoRadius: LOOK,
      buildings,
    },
    photo,
  };
}
