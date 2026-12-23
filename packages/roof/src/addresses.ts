import { fromMercator, toMercator } from "./geo.js";
import { ADDRESS_LISTS, get, RoofDataError, type Fetch } from "./sources.js";

/** A listed home, with its whole address. */
export type ListedAddress = { street: string; city: string; state: string; zip: string; lon: number; lat: number };

export type Tile = { z: number; x: number; y: number };
const HALF = 20037508.342789244;
/** Map squares of homes are asked for at this zoom, about 500 m across in Tennessee. */
export const HOMES_ZOOM = 16;

/** A map square's edges in map meters: west, south, east, north. */
export function tileEdges({ z, x, y }: Tile): [number, number, number, number] {
  const s = (2 * HALF) / 2 ** z;
  return [-HALF + x * s, HALF - (y + 1) * s, -HALF + (x + 1) * s, HALF - y * s];
}

export function realTile(t: Tile, deepest: number): boolean {
  const n = 2 ** t.z;
  return (
    [t.z, t.x, t.y].every(Number.isInteger) && t.z >= 0 && t.z <= deepest && t.x >= 0 && t.y >= 0 && t.x < n && t.y < n
  );
}

/** Units at one number and street before it's shown as one building instead of separate doors. */
const MOST_UNITS = 4;
const PAGE = 2000;
const title = (s: string) => s.toLowerCase().replace(/(^|[\s-])[a-z]/g, (m) => m.toUpperCase());

type Row = { attributes?: Record<string, string | number | null>; geometry?: { x?: number; y?: number } };

/**
 * Every listed home in an area given in map meters. Null when there's no public list for the place, which isn't
 * the same as no homes. Throws RoofDataError when the list doesn't answer.
 */
export async function addressesIn(
  fetcher: Fetch,
  [west, south, east, north]: readonly [number, number, number, number],
  pages = 4,
): Promise<ListedAddress[] | null> {
  const mid = fromMercator((west + east) / 2, (south + north) / 2);
  const list = ADDRESS_LISTS.find(
    ({ box: [w, s, e, n] }) => mid.lon >= w && mid.lon <= e && mid.lat >= s && mid.lat <= n,
  );
  if (!list) return null;
  const q = new URLSearchParams({
    where: "1=1",
    geometry: [west, south, east, north].join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "3857",
    outSR: "3857",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "Add_Number,AddNo_Full,StNam_Full,Unit,Post_City,State,Zip_Code",
    returnGeometry: "true",
    orderByFields: "OBJECTID",
    resultRecordCount: String(PAGE),
    f: "json",
  });
  const rows: Row[] = [];
  for (let page = 0; ; page++) {
    if (page === pages) throw new RoofDataError("That area has too many homes to list at once.");
    q.set("resultOffset", String(page * PAGE));
    const res = await get(fetcher, `${list.url}?${q}`, "The house number list", 2);
    const body = (await res.json().catch(() => ({}))) as { features?: Row[]; error?: { code?: number } };
    if (!Array.isArray(body.features))
      throw new RoofDataError(`The house number list refused the request (${body.error?.code ?? "no reason given"}).`);
    rows.push(...body.features);
    if (body.features.length < PAGE) break;
  }
  const at = (r: Row, k: string, max: number) =>
    String(r.attributes?.[k] ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, max);
  const homes = new Map<string, (ListedAddress & { unit: string })[]>();
  for (const r of rows) {
    const number = at(r, "AddNo_Full", 12) || at(r, "Add_Number", 12);
    const name = at(r, "StNam_Full", 80);
    const [x, y] = [Number(r.geometry?.x), Number(r.geometry?.y)];
    if (!number || number === "0" || !name || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    // A spot right on the line between two squares belongs to one of them.
    if (x < west || x >= east || y < south || y >= north) continue;
    const { lon, lat } = fromMercator(x, y);
    const street = title(`${number} ${name}`);
    const zip = at(r, "Zip_Code", 5);
    const state = at(r, "State", 2).toUpperCase();
    const home = {
      street,
      city: title(at(r, "Post_City", 80)),
      state: /^[A-Z]{2}$/.test(state) ? state : "",
      zip: /^\d{5}$/.test(zip) ? zip : "",
      lon: Math.round(lon * 1e6) / 1e6,
      lat: Math.round(lat * 1e6) / 1e6,
      unit: at(r, "Unit", 12).replace(/^(unit|apt|ste|#)\s*/i, ""),
    };
    const key = `${street}|${zip}`;
    const same = homes.get(key);
    if (!same) homes.set(key, [home]);
    else if (!same.some((h) => h.unit === home.unit)) same.push(home);
  }
  return [...homes.values()].flatMap((group) => {
    const units = group.filter((h) => h.unit);
    const doors = units.length >= 2 && units.length <= MOST_UNITS ? units : group.slice(0, 1);
    return doors.map(({ unit, ...h }) => (doors.length > 1 ? { ...h, street: `${h.street} Unit ${unit}` } : h));
  });
}

/** Listed homes in an area given by its west, south, east and north in degrees. */
export function addressesBetween(fetcher: Fetch, w: number, s: number, e: number, n: number, pages?: number) {
  const [x0, y0] = toMercator({ lon: w, lat: s });
  const [x1, y1] = toMercator({ lon: e, lat: n });
  return addressesIn(fetcher, [x0, y0, x1, y1], pages);
}

/**
 * The sharpest square each map has; closer than this the app enlarges it. "photo" is ready-made squares: quick,
 * steady and nationwide, but soft up close. "satellite" is cut to order from the sharpest photos, only makes sense
 * close in, and is down now and then, so it's drawn over "photo" and never instead of it.
 */
export const MAP_LAYERS = { photo: 16, satellite: 17, street: 16 } as const;
/** Farther out than this, "satellite" isn't asked for. */
export const SHARP_FROM = 16;
export type MapLayer = keyof typeof MAP_LAYERS;

/** One square of the government aerial photo or street map. */
export async function mapSquare(
  fetcher: Fetch,
  layer: MapLayer,
  t: Tile,
): Promise<{ bytes: Uint8Array; type: string }> {
  const url =
    layer !== "satellite"
      ? `https://basemap.nationalmap.gov/arcgis/rest/services/${layer === "street" ? "USGSTopo" : "USGSImageryOnly"}/MapServer/tile/${t.z}/${t.y}/${t.x}`
      : `https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?${new URLSearchParams(
          {
            bbox: tileEdges(t).join(","),
            bboxSR: "3857",
            imageSR: "3857",
            size: "512,512",
            format: "jpg",
            f: "image",
          },
        )}`;
  const res = await get(fetcher, url, layer === "street" ? "The street map" : "The aerial photo service", 2);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const type =
    bytes[0] === 0xff && bytes[1] === 0xd8 ? "image/jpeg" : bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : null;
  // An error can come back as a page with a success status.
  if (type === null || bytes.length > 2_000_000) throw new RoofDataError("The map service sent no picture.");
  return { bytes, type };
}
