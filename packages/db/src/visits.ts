import type { TenantTx } from "./tenant-db.js";

export const TRACKING_POLICY_VERSION = "2026-12-21";
export const DEFAULT_CHECK_IN_RADIUS_M = 150;
export const POINT_RETENTION_DAYS = 90;

export type GeoPoint = { latitude: number; longitude: number; accuracyM: number };

/** Meters between two points on the earth (haversine). */
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function validPoint(p: GeoPoint): boolean {
  return (
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180 &&
    Number.isFinite(p.accuracyM) &&
    p.accuracyM >= 0
  );
}

export type DepartureReport = {
  stepsCompleted: string[];
  photoIds: string[];
  notes: string;
  /** "none" must be chosen on purpose; an empty list is not accepted. */
  issues: { kind: "rotten_decking" | "extra_sheets" | "other"; detail: string; sheets?: number }[] | "none";
};

/** Every problem with a departure report, in plain words. Empty list = OK to check out. */
export function reportProblems(report: DepartureReport): string[] {
  const problems: string[] = [];
  if (report.stepsCompleted.length === 0)
    problems.push('Mark which steps were done today, or choose "No steps finished".');
  if (report.photoIds.length === 0) problems.push("Add at least one photo.");
  if (report.notes.trim().length < 3) problems.push("Add a short note on today's progress.");
  if (report.issues !== "none") {
    if (report.issues.length === 0) problems.push('Report issues and extras, or choose "No issues".');
    for (const issue of report.issues) {
      if (issue.detail.trim() === "") problems.push("Describe each issue.");
      if (issue.kind === "extra_sheets" && !(issue.sheets && issue.sheets > 0))
        problems.push("Say how many extra sheets.");
    }
  }
  return problems;
}

export async function acceptTrackingPolicy(tx: TenantTx, userId: string): Promise<void> {
  await tx.query("INSERT INTO tracking_consents (user_id, policy_version) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
    userId,
    TRACKING_POLICY_VERSION,
  ]);
}

/** Starting a shift turns tracking on. It needs the current policy accepted first. */
export async function clockIn(tx: TenantTx, userId: string, at = new Date()): Promise<{ shiftId: string }> {
  const consent = await tx.one("SELECT 1 FROM tracking_consents WHERE user_id = $1 AND policy_version = $2", [
    userId,
    TRACKING_POLICY_VERSION,
  ]);
  if (consent === null) throw new Error("Read and accept the location policy before your first shift.");
  const open = await tx.one<{ id: string }>("SELECT id FROM shifts WHERE user_id = $1 AND ended_at IS NULL", [userId]);
  if (open) return { shiftId: open.id };
  const row = await tx.one<{ id: string }>("INSERT INTO shifts (user_id, started_at) VALUES ($1, $2) RETURNING id", [
    userId,
    at,
  ]);
  if (row === null) throw new Error("Shift insert returned nothing.");
  return { shiftId: row.id };
}

/** Location points are refused unless the person is on shift. */
export async function recordLocation(tx: TenantTx, userId: string, p: GeoPoint, at = new Date()): Promise<boolean> {
  if (!validPoint(p)) throw new Error("That location isn't valid.");
  const shift = await tx.one<{ id: string }>("SELECT id FROM shifts WHERE user_id = $1 AND ended_at IS NULL", [userId]);
  if (shift === null) return false;
  await tx.query(
    "INSERT INTO location_points (user_id, shift_id, at, latitude, longitude, accuracy_m) VALUES ($1, $2, $3, $4, $5, $6)",
    [userId, shift.id, at, p.latitude, p.longitude, p.accuracyM],
  );
  return true;
}

/**
 * Checks in at a job. The phone's position is compared with the job address; farther than
 * the allowed radius (plus the GPS accuracy) is recorded and flagged for the office.
 */
export async function checkIn(
  tx: TenantTx,
  input: { userId: string; jobId: string; at?: Date; position: GeoPoint; radiusM?: number },
): Promise<{ visitId: string; distanceM: number; flagged: boolean }> {
  if (!validPoint(input.position)) throw new Error("Turn on location to check in.");
  const shift = await tx.one<{ id: string }>("SELECT id FROM shifts WHERE user_id = $1 AND ended_at IS NULL", [
    input.userId,
  ]);
  if (shift === null) throw new Error("Clock in for your shift first.");
  const open = await tx.one("SELECT 1 FROM site_visits WHERE user_id = $1 AND checked_out_at IS NULL", [input.userId]);
  if (open) throw new Error("Check out of your current job first, with its progress report.");
  const job = await tx.one<{ latitude: number | null; longitude: number | null }>(
    "SELECT p.latitude, p.longitude FROM jobs j JOIN properties p ON p.id = j.property_id WHERE j.id = $1",
    [input.jobId],
  );
  if (job === null) throw new Error("That job wasn't found.");
  if (job.latitude === null || job.longitude === null)
    throw new Error("This job's address hasn't been located on the map yet.");
  const distanceM = Math.round(distanceMeters(input.position, { latitude: job.latitude, longitude: job.longitude }));
  const allowed = (input.radiusM ?? DEFAULT_CHECK_IN_RADIUS_M) + Math.min(input.position.accuracyM, 100);
  const flagged = distanceM > allowed;
  const row = await tx.one<{ id: string }>(
    `INSERT INTO site_visits (job_id, user_id, shift_id, checked_in_at, in_latitude, in_longitude, in_accuracy_m, in_distance_m, in_flagged)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      input.jobId,
      input.userId,
      shift.id,
      input.at ?? new Date(),
      input.position.latitude,
      input.position.longitude,
      input.position.accuracyM,
      distanceM,
      flagged,
    ],
  );
  if (row === null) throw new Error("Visit insert returned nothing.");
  return { visitId: row.id, distanceM, flagged };
}

/** Checks out of the current job. A complete departure report is required. */
export async function checkOut(
  tx: TenantTx,
  input: { userId: string; at?: Date; position: GeoPoint; report: DepartureReport },
): Promise<{ visitId: string; minutesOnSite: number }> {
  const problems = reportProblems(input.report);
  if (problems.length > 0) throw new Error(problems.join(" "));
  const visit = await tx.one<{ id: string; checked_in_at: Date; latitude: number; longitude: number }>(
    `SELECT v.id, v.checked_in_at, p.latitude, p.longitude
       FROM site_visits v JOIN jobs j ON j.id = v.job_id JOIN properties p ON p.id = j.property_id
      WHERE v.user_id = $1 AND v.checked_out_at IS NULL FOR UPDATE OF v`,
    [input.userId],
  );
  if (visit === null) throw new Error("You aren't checked in at a job.");
  const at = input.at ?? new Date();
  const outDistance = validPoint(input.position)
    ? Math.round(distanceMeters(input.position, { latitude: visit.latitude, longitude: visit.longitude }))
    : null;
  await tx.query(
    `UPDATE site_visits SET checked_out_at = $2, out_latitude = $3, out_longitude = $4, out_distance_m = $5,
       outcome = 'reported', report = $6 WHERE id = $1`,
    [visit.id, at, input.position.latitude, input.position.longitude, outDistance, JSON.stringify(input.report)],
  );
  const minutesOnSite = Math.round((at.getTime() - new Date(visit.checked_in_at).getTime()) / 60_000);
  return { visitId: visit.id, minutesOnSite };
}

/** Ends the shift. A job left open is closed as "no report" so the office is alerted. */
export async function clockOut(
  tx: TenantTx,
  userId: string,
  at = new Date(),
): Promise<{ visitsWithoutReport: number }> {
  const missed = await tx.query(
    `UPDATE site_visits SET checked_out_at = $2, outcome = 'no_report'
      WHERE user_id = $1 AND checked_out_at IS NULL RETURNING id`,
    [userId, at],
  );
  await tx.query("UPDATE shifts SET ended_at = $2 WHERE user_id = $1 AND ended_at IS NULL", [userId, at]);
  return { visitsWithoutReport: missed.length };
}

/** Last known position of each person on shift now, for the live map. */
export async function livePositions(tx: TenantTx) {
  return tx.query<{ user_id: string; at: Date; latitude: number; longitude: number; job_id: string | null }>(
    `SELECT DISTINCT ON (l.user_id) l.user_id, l.at, l.latitude, l.longitude, v.job_id
       FROM location_points l
       JOIN shifts s ON s.id = l.shift_id AND s.ended_at IS NULL
       LEFT JOIN site_visits v ON v.user_id = l.user_id AND v.checked_out_at IS NULL
      ORDER BY l.user_id, l.at DESC`,
  );
}

/** Deletes location points older than the retention period. Run daily. */
export async function sweepOldLocations(tx: TenantTx, now = new Date()): Promise<number> {
  const rows = await tx.query("DELETE FROM location_points WHERE at < $1 RETURNING id", [
    new Date(now.getTime() - POINT_RETENTION_DAYS * 86_400_000),
  ]);
  return rows.length;
}
