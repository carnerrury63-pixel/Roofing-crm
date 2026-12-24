import "server-only";
import { addressesNeedingMapPoints, saveMapPoint, type NeedsMapPoint } from "@reroof/db";
import { db } from "./server";

type Fetch = typeof fetch;
const BASE = () => (process.env.GEOCODE_BASE ?? "https://geocoding.geo.census.gov/geocoder").replace(/\/$/, "");

/** One address → a map point, from the US Census Bureau (free, US addresses). */
export async function lookUpAddress(
  a: Pick<NeedsMapPoint, "street" | "city" | "state" | "zip">,
  f: Fetch = fetch,
): Promise<{ lat: number; lon: number } | "not_found" | "error"> {
  const line = [a.street, a.city, [a.state, a.zip].filter(Boolean).join(" ")].filter((x) => x.trim()).join(", ");
  const q = new URLSearchParams({ address: line.slice(0, 200), benchmark: "Public_AR_Current", format: "json" });
  try {
    const res = await f(`${BASE()}/locations/onelineaddress?${q.toString()}`, {
      headers: { "user-agent": "RooferPrime CRM" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return "error";
    const j = (await res.json()) as { result?: { addressMatches?: { coordinates?: { x?: number; y?: number } }[] } };
    const c = j.result?.addressMatches?.[0]?.coordinates;
    if (typeof c?.x !== "number" || typeof c.y !== "number") return "not_found";
    return { lat: c.y, lon: c.x };
  } catch {
    return "error";
  }
}

/**
 * Fills in map points for addresses that don't have one, a few at a time. For one company (when someone opens
 * Weather or Home, or adds a job) or for everyone (the regular run).
 */
export async function fillMapPoints(
  opts: { tenantId?: string; limit?: number; f?: Fetch } = {},
): Promise<{ tried: number; found: number }> {
  const todo = await db().platform((tx) =>
    addressesNeedingMapPoints(tx, { ...(opts.tenantId ? { tenantId: opts.tenantId } : {}), limit: opts.limit ?? 40 }),
  );
  let found = 0;
  // Ten at a time, to be polite to the Census Bureau.
  for (let i = 0; i < todo.length; i += 10) {
    const batch = todo.slice(i, i + 10);
    const got = await Promise.all(batch.map((a) => lookUpAddress(a, opts.f)));
    await db().platform(async (tx) => {
      for (const [k, a] of batch.entries()) {
        const r = got[k] ?? "error";
        if (typeof r === "object") found++;
        await saveMapPoint(tx, a.id, r);
      }
    });
  }
  return { tried: todo.length, found };
}
