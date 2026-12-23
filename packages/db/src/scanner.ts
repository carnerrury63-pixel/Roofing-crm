import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { divisionEnabled, type Database, type TenantTx } from "./tenant-db.js";

// ---------- Scanner app keys ----------
//
// The iPhone scanner signs in with a company key instead of a password. A key looks like
// rsk_<prefix>_<secret>. Only a hash of the whole key is stored, the key is shown once when
// it's made, and it only works for the Restoration scanner (scope "scanner").

export const SCANNER_SCOPE = "scanner";
const KEY = /^rsk_([a-z0-9]{10})_([A-Za-z0-9_-]{43})$/;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export type ApiKeyInfo = {
  id: string;
  name: string;
  prefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

/** Makes a scanner key for the company. The returned key is shown once and never again. */
export async function createScannerKey(
  tx: TenantTx,
  input: { name: string; actorUserId: string },
): Promise<{ id: string; key: string }> {
  const name = input.name.trim().slice(0, 60);
  if (name.length === 0) throw new Error("Give the key a name, like the phone it's for.");
  const prefix = randomBytes(8).toString("hex").slice(0, 10);
  const key = `rsk_${prefix}_${randomBytes(32).toString("base64url")}`;
  const row = await tx.one<{ id: string }>(
    "INSERT INTO api_keys (name, prefix, key_hash, scopes) VALUES ($1, $2, $3, $4) RETURNING id",
    [name, prefix, sha256(key), [SCANNER_SCOPE]],
  );
  if (row === null) throw new Error("Key insert returned nothing.");
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'api_key.created', 'api_key', $2, $3)",
    [input.actorUserId, row.id, JSON.stringify({ name, scopes: [SCANNER_SCOPE] })],
  );
  return { id: row.id, key };
}

export async function listScannerKeys(tx: TenantTx): Promise<ApiKeyInfo[]> {
  const rows = await tx.query<{
    id: string;
    name: string;
    prefix: string;
    created_at: Date;
    last_used_at: Date | null;
    revoked_at: Date | null;
  }>(
    `SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM api_keys
      WHERE $1 = ANY (scopes) ORDER BY revoked_at IS NOT NULL, created_at DESC`,
    [SCANNER_SCOPE],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    createdAt: new Date(r.created_at),
    lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : null,
    revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
  }));
}

/** Stops a key working on its next use. */
export async function revokeScannerKey(tx: TenantTx, input: { keyId: string; actorUserId: string }): Promise<void> {
  const rows = await tx.query(
    "UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL AND $2 = ANY (scopes) RETURNING id",
    [input.keyId, SCANNER_SCOPE],
  );
  if (rows.length === 0) throw new Error("That key wasn't found or is already turned off.");
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id) VALUES ($1, 'api_key.revoked', 'api_key', $2)",
    [input.actorUserId, input.keyId],
  );
}

/**
 * Checks a key from the scanner app. Valid only if it exists, isn't turned off, has the
 * scanner scope, its company is active and has Restoration turned on.
 */
export async function verifyScannerKey(
  db: Database,
  raw: string | null | undefined,
): Promise<{ tenantId: string; keyId: string } | null> {
  // Restoration is hidden on servers that don't turn it on (RooferPrime); the scanner goes with it.
  if (!divisionEnabled("restoration")) return null;
  const match = KEY.exec(raw?.trim() ?? "");
  if (!match) return null;
  const prefix = match[1] ?? "";
  return db.platform(async (tx) => {
    const row = await tx.one<{ id: string; tenant_id: string; key_hash: string }>(
      `SELECT k.id, k.tenant_id, k.key_hash FROM api_keys k
         JOIN tenants t ON t.id = k.tenant_id AND t.status = 'active'
         JOIN tenant_divisions d ON d.tenant_id = k.tenant_id AND d.division = 'restoration' AND d.active
        WHERE k.prefix = $1 AND k.revoked_at IS NULL AND $2 = ANY (k.scopes)`,
      [prefix, SCANNER_SCOPE],
    );
    if (row === null) return null;
    const given = Buffer.from(sha256(raw?.trim() ?? ""), "hex");
    const stored = Buffer.from(row.key_hash, "hex");
    if (given.length !== stored.length || !timingSafeEqual(given, stored)) return null;
    await tx.query(
      "UPDATE api_keys SET last_used_at = now() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '5 minutes')",
      [row.id],
    );
    return { tenantId: row.tenant_id, keyId: row.id };
  });
}

// ---------- Jobs the scanner can pick ----------

export type ScannerJob = {
  id: string;
  customerName: string;
  street: string;
  city: string;
  jobNumber: number | null;
  stage: string;
  roomCount: number;
};

/** Open Restoration jobs for the phone's job list, newest first, optionally searched. */
export async function listScannerJobs(tx: TenantTx, input: { search?: string } = {}): Promise<ScannerJob[]> {
  const term = (input.search ?? "").trim().slice(0, 100).toLowerCase();
  const pattern = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await tx.query<{
    id: string;
    customer_name: string;
    street: string;
    city: string;
    job_number: number | null;
    stage: string;
    room_count: number;
  }>(
    `SELECT j.id, c.name AS customer_name, p.street, p.city, j.job_number, j.stage,
            (SELECT count(*)::int FROM room_scans r WHERE r.job_id = j.id AND r.deleted_at IS NULL) AS room_count
       FROM jobs j
       JOIN customers c ON c.id = j.customer_id
       JOIN properties p ON p.id = j.property_id
      WHERE j.stage NOT IN ('closed', 'lost')
        AND ($1 = '' OR lower(c.name) LIKE $2 OR lower(p.street) LIKE $2 OR j.job_number::text = $1)
      ORDER BY j.updated_at DESC
      LIMIT 50`,
    [term, pattern],
  );
  return rows.map((r) => ({
    id: r.id,
    customerName: r.customer_name,
    street: r.street,
    city: r.city,
    jobNumber: r.job_number,
    stage: r.stage,
    roomCount: r.room_count,
  }));
}

// ---------- Rooms ----------

export type SavedRoom<M = unknown, S = unknown> = {
  id: string;
  clientId: string;
  name: string;
  type: string;
  measurements: M;
  scopes: S;
  updatedAt: Date;
};

export type RoomToSave = {
  clientId: string;
  name: string;
  type: string;
  measurements: unknown;
  scopes: unknown;
};

/**
 * Saves rooms onto a job. A room the phone already sent (same id) is updated, even if it had
 * been removed. A room id that belongs to another job is refused, so a phone can't move rooms
 * between jobs by mistake.
 */
export async function saveRoomScans(
  tx: TenantTx,
  input: { jobId: string; rooms: RoomToSave[]; apiKeyId?: string; actorUserId?: string },
): Promise<{ saved: number }> {
  if (tx.division !== "restoration") throw new Error("Room scans are for Restoration jobs.");
  const job = await tx.one("SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) throw new Error("That job wasn't found in Restoration.");
  for (const room of input.rooms) {
    const existing = await tx.one<{ job_id: string }>("SELECT job_id FROM room_scans WHERE client_id = $1", [
      room.clientId,
    ]);
    if (existing !== null && existing.job_id !== input.jobId) {
      throw new Error(`${room.name} was already sent to a different job.`);
    }
    if (existing === null) {
      await tx.query(
        `INSERT INTO room_scans (job_id, client_id, name, room_type, measurements, scopes, api_key_id, entered_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          input.jobId,
          room.clientId,
          room.name,
          room.type,
          JSON.stringify(room.measurements),
          JSON.stringify(room.scopes),
          input.apiKeyId ?? null,
          input.actorUserId ?? null,
        ],
      );
    } else {
      await tx.query(
        `UPDATE room_scans SET name = $2, room_type = $3, measurements = $4, scopes = $5,
                api_key_id = $6, entered_by = $7, updated_at = now(), deleted_at = NULL
          WHERE client_id = $1`,
        [
          room.clientId,
          room.name,
          room.type,
          JSON.stringify(room.measurements),
          JSON.stringify(room.scopes),
          input.apiKeyId ?? null,
          input.actorUserId ?? null,
        ],
      );
    }
  }
  await tx.query("UPDATE jobs SET updated_at = now() WHERE id = $1", [input.jobId]);
  return { saved: input.rooms.length };
}

/** The rooms on a job, in the order they were first sent. */
export async function listRoomScans(tx: TenantTx, jobId: string): Promise<SavedRoom[]> {
  const rows = await tx.query<{
    id: string;
    client_id: string;
    name: string;
    room_type: string;
    measurements: unknown;
    scopes: unknown;
    updated_at: Date;
  }>(
    `SELECT id, client_id, name, room_type, measurements, scopes, updated_at FROM room_scans
      WHERE job_id = $1 AND deleted_at IS NULL ORDER BY created_at, id`,
    [jobId],
  );
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    name: r.name,
    type: r.room_type,
    measurements: r.measurements,
    scopes: r.scopes,
    updatedAt: new Date(r.updated_at),
  }));
}

/** Takes a room off the estimate. The scan is kept; sending it again brings it back. */
export async function removeRoomScan(
  tx: TenantTx,
  input: { jobId: string; roomId: string; actorUserId: string },
): Promise<void> {
  const rows = await tx.query(
    "UPDATE room_scans SET deleted_at = now(), entered_by = $3 WHERE id = $1 AND job_id = $2 AND deleted_at IS NULL RETURNING id",
    [input.roomId, input.jobId, input.actorUserId],
  );
  if (rows.length === 0) throw new Error("That room wasn't found.");
}
