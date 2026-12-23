import type { FoundBuilding, ScanReport } from "@reroof/roof";
import type { MeasurementFields, SavedMeasurement } from "./quotes.js";
import type { TenantTx } from "./tenant-db.js";

/** A run that hasn't finished in this long died with its server; the person can start another. */
const GAVE_UP_AFTER = "6 minutes";
/** Runs per company per day. Keeps one stuck browser from flooding the free government services. */
export const ROOF_SCANS_PER_DAY = 100;

/** The farthest a pin can sit from where the address was found, meters (the map's edge). */
const PIN_LIMIT = 770;

export type RoofScan = {
  id: string;
  /** "pin" waits for a person to tap the house on the photo. */
  status: "working" | "pin" | "done" | "failed";
  problem: string | null;
  address: string;
  report: ScanReport | null;
  hasPhoto: boolean;
  picked: number | null;
  /** Set once the address was found. */
  located: { lon: number; lat: number; matched: string; photoRadius: number } | null;
  pin: { x: number; y: number } | null;
  createdAt: Date;
  createdByName: string | null;
};

export type StartedScan =
  { ok: true; id: string; address: string } | { ok: false; reason: "busy" | "limit" | "address" | "not_found" };

/** Starts a run for the job's address. Two taps start one run. */
export async function startRoofScan(tx: TenantTx, input: { jobId: string; actorUserId: string }): Promise<StartedScan> {
  const job = await tx.one<{ street: string; city: string; state: string; zip: string }>(
    `SELECT p.street, p.city, p.state, p.zip FROM jobs j JOIN properties p ON p.id = j.property_id
      WHERE j.id = $1 FOR UPDATE OF j`,
    [input.jobId],
  );
  if (job === null) return { ok: false, reason: "not_found" };
  if (!job.street?.trim() || !(job.zip?.trim() || (job.city?.trim() && job.state?.trim()))) {
    return { ok: false, reason: "address" };
  }
  const busy = await tx.one(
    `SELECT 1 FROM roof_scans WHERE job_id = $1 AND status = 'working' AND coalesce(working_since, created_at) > now() - interval '${GAVE_UP_AFTER}'`,
    [input.jobId],
  );
  if (busy !== null) return { ok: false, reason: "busy" };
  const today = await tx.one<{ n: string }>(
    "SELECT count(*) AS n FROM roof_scans WHERE created_at > now() - interval '1 day'",
  );
  if (Number(today?.n ?? 0) >= ROOF_SCANS_PER_DAY) return { ok: false, reason: "limit" };
  const address = `${job.street}, ${job.city}, ${job.state} ${job.zip}`.replace(/\s+/g, " ").trim().slice(0, 300);
  const row = await tx.one<{ id: string }>(
    "INSERT INTO roof_scans (job_id, address, created_by) VALUES ($1, $2, $3) RETURNING id",
    [input.jobId, address, input.actorUserId],
  );
  if (row === null) throw new Error("Roof scan insert returned nothing.");
  return { ok: true, id: row.id, address };
}

/** The address was found: show the photo and wait for the pin. An exact spot starts with the pin on it. */
export async function askForPin(
  tx: TenantTx,
  input: {
    id: string;
    lon: number;
    lat: number;
    matched: string;
    photo: Uint8Array;
    mapPhoto: Uint8Array | null;
    photoRadius: number;
    exact: boolean;
  },
): Promise<void> {
  await tx.query(
    `UPDATE roof_scans SET status = 'pin', lon = $2, lat = $3, matched_address = $4, photo = $5, photo_radius = $6,
            pin_x = CASE WHEN $7 THEN 0 END, pin_y = CASE WHEN $7 THEN 0 END, map_photo = $8
      WHERE id = $1 AND status = 'working'`,
    [
      input.id,
      input.lon,
      input.lat,
      input.matched.slice(0, 300),
      Buffer.from(input.photo),
      input.photoRadius,
      input.exact,
      input.mapPhoto ? Buffer.from(input.mapPhoto) : null,
    ],
  );
}

/**
 * A person tapped the house: measuring starts. Also allowed after a failed try, to move the pin.
 * Returns null if it's already measuring or done, so two taps start one run.
 */
export async function placeRoofPin(
  tx: TenantTx,
  input: { jobId: string; scanId: string; x: number; y: number; actorUserId: string },
): Promise<{ lon: number; lat: number; matched: string; address: string } | null> {
  const row = await tx.one<{ lon: number; lat: number; matched: string; address: string }>(
    `UPDATE roof_scans SET status = 'working', pin_x = $3, pin_y = $4, pinned_by = $5, working_since = now(),
            problem = NULL, finished_at = NULL
      WHERE job_id = $1 AND id = $2 AND lon IS NOT NULL
        AND abs($3::real) <= $6 AND abs($4::real) <= $6
        AND (status IN ('pin', 'failed') OR (status = 'working' AND working_since <= now() - interval '${GAVE_UP_AFTER}'))
      RETURNING lon, lat, coalesce(matched_address, address) AS matched, address`,
    [input.jobId, input.scanId, input.x, input.y, input.actorUserId, PIN_LIMIT],
  );
  return row;
}

export async function finishRoofScan(
  tx: TenantTx,
  input: { id: string; report: ScanReport; photo: Uint8Array | null },
): Promise<void> {
  await tx.query(
    `UPDATE roof_scans SET status = 'done', report = $2, photo = coalesce($3, photo), map_photo = NULL, finished_at = now()
      WHERE id = $1 AND status = 'working'`,
    [input.id, JSON.stringify(input.report), input.photo ? Buffer.from(input.photo) : null],
  );
}

export async function failRoofScan(tx: TenantTx, input: { id: string; problem: string }): Promise<void> {
  await tx.query(
    "UPDATE roof_scans SET status = 'failed', problem = $2, finished_at = now() WHERE id = $1 AND status = 'working'",
    [input.id, input.problem.slice(0, 300)],
  );
}

type Row = {
  id: string;
  status: RoofScan["status"];
  problem: string | null;
  address: string;
  report: ScanReport | null;
  has_photo: boolean;
  picked: number | null;
  lon: number | null;
  lat: number | null;
  matched_address: string | null;
  photo_radius: number | null;
  pin_x: number | null;
  pin_y: number | null;
  created_at: Date;
  created_by_name: string | null;
  stale: boolean;
};

const SELECT = `SELECT s.id, s.status, s.problem, s.address, s.report, s.photo IS NOT NULL AS has_photo, s.picked,
        s.lon, s.lat, s.matched_address, s.photo_radius, s.pin_x, s.pin_y,
        s.created_at, u.name AS created_by_name,
        s.status = 'working' AND coalesce(s.working_since, s.created_at) <= now() - interval '${GAVE_UP_AFTER}' AS stale
   FROM roof_scans s LEFT JOIN users u ON u.id = s.created_by`;

function toScan(r: Row): RoofScan {
  return {
    id: r.id,
    status: r.stale ? "failed" : r.status,
    problem: r.stale ? "The measurement stopped before it finished. Try again." : r.problem,
    address: r.address,
    report: r.report,
    hasPhoto: r.has_photo,
    picked: r.picked,
    located:
      r.lon !== null && r.lat !== null && r.photo_radius !== null
        ? { lon: r.lon, lat: r.lat, matched: r.matched_address ?? r.address, photoRadius: r.photo_radius }
        : null,
    pin: r.pin_x !== null && r.pin_y !== null ? { x: r.pin_x, y: r.pin_y } : null,
    createdAt: r.created_at,
    createdByName: r.created_by_name,
  };
}

/** The job's most recent run. */
export async function latestRoofScan(tx: TenantTx, jobId: string): Promise<RoofScan | null> {
  const r = await tx.one<Row>(`${SELECT} WHERE s.job_id = $1 ORDER BY s.created_at DESC, s.id DESC LIMIT 1`, [jobId]);
  return r === null ? null : toScan(r);
}

export async function getRoofScan(tx: TenantTx, jobId: string, scanId: string): Promise<RoofScan | null> {
  const r = await tx.one<Row>(`${SELECT} WHERE s.job_id = $1 AND s.id = $2`, [jobId, scanId]);
  return r === null ? null : toScan(r);
}

export async function roofScanPhoto(tx: TenantTx, jobId: string, scanId: string): Promise<Buffer | null> {
  const r = await tx.one<{ photo: Buffer | null }>("SELECT photo FROM roof_scans WHERE job_id = $1 AND id = $2", [
    jobId,
    scanId,
  ]);
  return r?.photo ?? null;
}

/** The wide photo behind the pin map, while a house is still being picked. */
export async function roofScanMap(tx: TenantTx, jobId: string, scanId: string): Promise<Buffer | null> {
  const r = await tx.one<{ map_photo: Buffer | null }>(
    "SELECT map_photo FROM roof_scans WHERE job_id = $1 AND id = $2",
    [jobId, scanId],
  );
  return r?.map_photo ?? null;
}

/** A person says which building is theirs. Kept with who and when. */
export async function pickRoof(
  tx: TenantTx,
  input: { jobId: string; scanId: string; building: number; actorUserId: string },
): Promise<{ scan: RoofScan; building: FoundBuilding } | null> {
  const scan = await getRoofScan(tx, input.jobId, input.scanId);
  const building = scan?.report?.buildings.find((b) => b.number === input.building);
  if (!scan || !building || building.roof.grade === "insufficient") return null;
  await tx.query("UPDATE roof_scans SET picked = $2, picked_by = $3, picked_at = now() WHERE id = $1", [
    input.scanId,
    input.building,
    input.actorUserId,
  ]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'roof_scan.pick', 'roof_scans', $2, $3)",
    [
      input.actorUserId,
      input.scanId,
      JSON.stringify({ jobId: input.jobId, building: input.building, areaSqFt: building.roof.areaSqFt }),
    ],
  );
  return { scan: { ...scan, picked: input.building }, building };
}

/**
 * The scan's numbers, ready for the measurement form. Pipes, layers and decking can't be seen from
 * the air, so they keep what the office typed before, or stay blank for a person to fill in.
 */
export function roofScanToForm(
  scan: Pick<RoofScan, "id" | "report">,
  building: FoundBuilding,
  before: SavedMeasurement | null,
): Partial<MeasurementFields> {
  const { roof } = building;
  const ft = (n: number) => String(Math.round(n));
  return {
    squares: String(Math.round(roof.areaSqFt) / 100),
    pitch: `${Math.min(24, roof.mainPitch)}/12`,
    eave: ft(roof.lengthsFt.eave),
    rake: ft(roof.lengthsFt.rake),
    ridge: ft(roof.lengthsFt.ridge),
    hip: ft(roof.lengthsFt.hip),
    valley: ft(roof.lengthsFt.valley),
    penetrations: before ? String(before.penetrations) : "",
    layers: before ? String(before.layers) : "",
    decking: before ? String(before.deckingSheets) : "",
    source: `Laser scan ${scan.report?.surveyYear ?? "(year unknown)"}, no. ${scan.id.slice(0, 8)}, building ${building.number}`,
  };
}
