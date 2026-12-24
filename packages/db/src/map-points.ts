// Map points (latitude and longitude) for job addresses. The lookup itself happens in the web app; this is the
// bookkeeping: which addresses still need one, and saving what came back. Platform-level (runs for any company).
import type { PlatformTx } from "./tenant-db.js";

export type NeedsMapPoint = { id: string; street: string; city: string; state: string; zip: string };

/**
 * Addresses with no map point that are worth trying: never tried, or the last try hit an error over a day ago.
 * Addresses the lookup couldn't find aren't tried again until someone edits them.
 */
export async function addressesNeedingMapPoints(
  tx: PlatformTx,
  opts: { tenantId?: string; limit?: number } = {},
): Promise<NeedsMapPoint[]> {
  return tx.query<NeedsMapPoint>(
    `SELECT id, street, coalesce(city, '') AS city, coalesce(state, '') AS state, coalesce(zip, '') AS zip
       FROM properties
      WHERE latitude IS NULL AND length(trim(coalesce(street, ''))) > 2
        AND (map_point_result IS NULL OR (map_point_result = 'error' AND map_point_tried_at < now() - interval '1 day'))
        AND ($1::uuid IS NULL OR tenant_id = $1::uuid)
      ORDER BY map_point_tried_at NULLS FIRST, created_at DESC
      LIMIT $2`,
    [opts.tenantId ?? null, Math.min(200, opts.limit ?? 50)],
  );
}

/** Saves what the lookup said. Never overwrites a map point that was set another way in the meantime. */
export async function saveMapPoint(
  tx: PlatformTx,
  id: string,
  found: { lat: number; lon: number } | "not_found" | "error",
): Promise<void> {
  if (typeof found === "object") {
    if (!(Math.abs(found.lat) <= 90 && Math.abs(found.lon) <= 180)) return;
    await tx.query(
      `UPDATE properties SET latitude = $2, longitude = $3, map_point_tried_at = now(), map_point_result = 'found'
        WHERE id = $1 AND latitude IS NULL`,
      [id, found.lat, found.lon],
    );
    return;
  }
  await tx.query("UPDATE properties SET map_point_tried_at = now(), map_point_result = $2 WHERE id = $1", [id, found]);
}
