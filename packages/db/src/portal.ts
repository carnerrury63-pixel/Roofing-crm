// The homeowner portal: one private link per job. Only a fingerprint of the link is stored, links expire, and
// the company can turn one off. Wrong, expired and turned-off links all look the same: not found.
import { createHash, randomBytes } from "node:crypto";
import type { PlatformTx, TenantTx } from "./tenant-db.js";

export const PORTAL_DAYS = 120;
const fingerprint = (token: string) => createHash("sha256").update(token).digest("hex");
export const isPortalToken = (t: string) => /^[A-Za-z0-9_-]{30,64}$/.test(t);

export type PortalLink = {
  id: string;
  createdAt: Date;
  createdBy: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  openedCount: number;
  lastOpenedAt: Date | null;
};

const audit = (tx: TenantTx, actor: string | null, action: string, jobId: string, data: object) =>
  tx.query("INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, 'job', $3, $4)", [
    actor,
    action,
    jobId,
    JSON.stringify(data),
  ]);

/** A new portal link. The link itself comes back once and is never stored. */
export async function createPortalLink(
  tx: TenantTx,
  input: { jobId: string; userId: string; days?: number },
): Promise<{ token: string; id: string } | { problem: string }> {
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1", [input.jobId]);
  if (!job) return { problem: "That job wasn't found." };
  if (job.stage === "lost") return { problem: "This job was marked lost." };
  const days = Math.max(7, Math.min(365, Math.round(input.days ?? PORTAL_DAYS)));
  const token = randomBytes(24).toString("base64url");
  const row = await tx.one<{ id: string }>(
    `INSERT INTO portal_links (job_id, token_sha256, created_by, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(days => $4)) RETURNING id`,
    [input.jobId, fingerprint(token), input.userId, days],
  );
  if (!row) return { problem: "The link couldn't be made. Try again." };
  await audit(tx, input.userId, "portal.link_made", input.jobId, { link: row.id, days });
  return { token, id: row.id };
}

export async function listPortalLinks(tx: TenantTx, jobId: string): Promise<PortalLink[]> {
  const rows = await tx.query<{
    id: string;
    created_at: Date;
    created_by: string | null;
    expires_at: Date;
    revoked_at: Date | null;
    opened_count: number;
    last_opened_at: Date | null;
  }>(
    `SELECT l.id, l.created_at, u.name AS created_by, l.expires_at, l.revoked_at, l.opened_count, l.last_opened_at
       FROM portal_links l LEFT JOIN users u ON u.id = l.created_by WHERE l.job_id = $1 ORDER BY l.created_at DESC LIMIT 20`,
    [jobId],
  );
  return rows.map((r) => ({
    id: r.id,
    createdAt: r.created_at,
    createdBy: r.created_by,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
    openedCount: r.opened_count,
    lastOpenedAt: r.last_opened_at,
  }));
}

export async function revokePortalLink(
  tx: TenantTx,
  jobId: string,
  linkId: string,
  userId: string,
): Promise<string | null> {
  const l = await tx.one<{ revoked_at: Date | null }>(
    "SELECT revoked_at FROM portal_links WHERE id = $1 AND job_id = $2",
    [linkId, jobId],
  );
  if (!l) return "That link wasn't found.";
  if (!l.revoked_at) {
    await tx.query("UPDATE portal_links SET revoked_at = now(), revoked_by = $2 WHERE id = $1", [linkId, userId]);
    await audit(tx, userId, "portal.link_off", jobId, { link: linkId });
  }
  return null;
}

/** Turns off every live link on a job (when it's lost, for example). */
export async function revokeJobPortalLinks(tx: TenantTx, jobId: string, userId: string | null): Promise<number> {
  const rows = await tx.query(
    "UPDATE portal_links SET revoked_at = now(), revoked_by = $2 WHERE job_id = $1 AND revoked_at IS NULL RETURNING id",
    [jobId, userId],
  );
  return rows.length;
}

/** Which company, division and job a live link opens, for someone not signed in. Counts the opening if asked. */
export async function findPortalLink(
  tx: PlatformTx,
  token: string,
  count: boolean,
): Promise<{ tenantId: string; division: string; jobId: string; linkId: string } | null> {
  if (!isPortalToken(token)) return null;
  const sql = count
    ? `UPDATE portal_links SET opened_count = opened_count + 1, last_opened_at = now()
        WHERE token_sha256 = $1 AND revoked_at IS NULL AND expires_at > now()
        RETURNING id, tenant_id, division, job_id`
    : `SELECT id, tenant_id, division, job_id FROM portal_links
        WHERE token_sha256 = $1 AND revoked_at IS NULL AND expires_at > now()`;
  const r = await tx.one<{ id: string; tenant_id: string; division: string; job_id: string }>(sql, [
    fingerprint(token),
  ]);
  return r ? { tenantId: r.tenant_id, division: r.division, jobId: r.job_id, linkId: r.id } : null;
}
