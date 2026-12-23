// FieldCam markup and photo reports. A marked-up photo keeps its original; the drawing is a second picture plus
// the shapes, so it can be changed again. A report link lets someone without an account open the job's photo
// report: only a fingerprint of the link is stored, links expire, and the company can turn one off.
import { createHash, randomBytes } from "node:crypto";
import type { CrewStep, PhotoTag } from "./crew-app.js";
import { PHOTO_MAX_BYTES, PHOTO_TAGS, THUMB_MAX_BYTES } from "./crew-app.js";
import { sniffImage } from "./profile.js";
import type { PlatformTx, TenantTx } from "./tenant-db.js";

// ---------- Markup ----------

export const MARKUP_COLORS = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#ffffff", "#111111"] as const;
export const MARKUP_KINDS = ["pen", "arrow", "line", "circle", "box", "text"] as const;
export type MarkupKind = (typeof MARKUP_KINDS)[number];

/** One shape, in fractions of the photo's width and height (0 to 1), so it fits any size it's shown at. */
export type MarkupShape = {
  kind: MarkupKind;
  color: string;
  /** Line thickness as a fraction of the photo's width. */
  width: number;
  /** pen: every point; arrow and line: start and end; circle and box: two opposite corners; text: where it starts. */
  points: [number, number][];
  text?: string;
  /** Text height as a fraction of the photo's width. */
  size?: number;
};
export type Markup = { version: 1; shapes: MarkupShape[] };

const inRange = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

/** Checks shapes sent from the phone. Anything malformed is refused, never half-saved. */
export function cleanMarkup(raw: unknown): Markup | null {
  if (!raw || typeof raw !== "object") return null;
  const shapes = (raw as { shapes?: unknown }).shapes;
  if (!Array.isArray(shapes) || shapes.length > 200) return null;
  const out: MarkupShape[] = [];
  for (const s of shapes as Record<string, unknown>[]) {
    if (!s || typeof s !== "object") return null;
    const kind = s.kind;
    if (typeof kind !== "string" || !(MARKUP_KINDS as readonly string[]).includes(kind)) return null;
    if (typeof s.color !== "string" || !(MARKUP_COLORS as readonly string[]).includes(s.color)) return null;
    if (!inRange(s.width, 0.001, 0.05)) return null;
    if (!Array.isArray(s.points)) return null;
    const max = kind === "pen" ? 2000 : kind === "text" ? 1 : 2;
    const min = kind === "pen" ? 1 : kind === "text" ? 1 : 2;
    if (s.points.length < min || s.points.length > max) return null;
    const points: [number, number][] = [];
    for (const p of s.points as unknown[]) {
      if (!Array.isArray(p) || p.length !== 2 || !inRange(p[0], -0.5, 1.5) || !inRange(p[1], -0.5, 1.5)) return null;
      points.push([Math.round(p[0] * 10000) / 10000, Math.round(p[1] * 10000) / 10000]);
    }
    const shape: MarkupShape = { kind: kind as MarkupKind, color: s.color, width: s.width, points };
    if (kind === "text") {
      const text = typeof s.text === "string" ? s.text.replace(/\s+/g, " ").trim().slice(0, 120) : "";
      if (!text || !inRange(s.size, 0.01, 0.2)) return null;
      shape.text = text;
      shape.size = s.size;
    }
    out.push(shape);
  }
  return { version: 1, shapes: out };
}

const audit = (tx: TenantTx, actor: string, action: string, jobId: string, data: object) =>
  tx.query("INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, 'job', $3, $4)", [
    actor,
    action,
    jobId,
    JSON.stringify(data),
  ]);

/** Saves a marked-up copy of a photo. The original stays as it was. */
export async function saveMarkup(
  tx: TenantTx,
  input: {
    photoId: string;
    jobId: string;
    bytes: Uint8Array;
    thumb: Uint8Array | null;
    markup: unknown;
    userId: string;
  },
): Promise<string | null> {
  const markup = cleanMarkup(input.markup);
  if (!markup) return "That drawing couldn't be read. Try again.";
  if (input.bytes.length === 0 || input.bytes.length > PHOTO_MAX_BYTES) return "That picture is too big to save.";
  if (sniffImage(input.bytes) !== "image/jpeg") return "That picture couldn't be saved.";
  const thumb =
    input.thumb &&
    input.thumb.length > 0 &&
    input.thumb.length <= THUMB_MAX_BYTES &&
    sniffImage(input.thumb) === "image/jpeg"
      ? Buffer.from(input.thumb)
      : null;
  const photo = await tx.one<{ id: string }>("SELECT id FROM job_photos WHERE id = $1 AND job_id = $2", [
    input.photoId,
    input.jobId,
  ]);
  if (!photo) return "That photo wasn't found.";
  if (markup.shapes.length === 0) return clearMarkup(tx, input.photoId, input.jobId, input.userId);
  await tx.query(
    `UPDATE job_photos SET marked_bytes = $2, marked_thumb = $3, markup = $4, marked_at = now(), marked_by = $5
      WHERE id = $1`,
    [input.photoId, Buffer.from(input.bytes), thumb, JSON.stringify(markup), input.userId],
  );
  await audit(tx, input.userId, "photo.marked_up", input.jobId, { photo: input.photoId, shapes: markup.shapes.length });
  return null;
}

/** Back to the original photo. */
export async function clearMarkup(
  tx: TenantTx,
  photoId: string,
  jobId: string,
  userId: string,
): Promise<string | null> {
  const photo = await tx.one<{ id: string }>("SELECT id FROM job_photos WHERE id = $1 AND job_id = $2", [
    photoId,
    jobId,
  ]);
  if (!photo) return "That photo wasn't found.";
  await tx.query(
    "UPDATE job_photos SET marked_bytes = NULL, marked_thumb = NULL, markup = NULL, marked_at = NULL, marked_by = NULL WHERE id = $1",
    [photoId],
  );
  await audit(tx, userId, "photo.markup_cleared", jobId, { photo: photoId });
  return null;
}

/** The shapes on a photo, to keep editing them. */
export async function photoMarkup(tx: TenantTx, photoId: string): Promise<Markup | null> {
  const r = await tx.one<{ markup: Markup | null }>("SELECT markup FROM job_photos WHERE id = $1", [photoId]);
  return r?.markup ?? null;
}

// ---------- Report ----------

export type ReportPhoto = {
  id: string;
  tag: PhotoTag;
  step: CrewStep | null;
  caption: string;
  createdAt: Date;
  takenBy: string | null;
  marked: boolean;
  type: string;
  bytes: Buffer;
};

const TAG_ORDER = Object.keys(PHOTO_TAGS) as PhotoTag[];

/** The photos for a report, marked-up copies where there are some, grouped by tag and oldest first in each. */
export async function reportPhotos(tx: TenantTx, jobId: string, onlyIds: string[] = []): Promise<ReportPhoto[]> {
  const rows = await tx.query<{
    id: string;
    tag: PhotoTag;
    step: CrewStep | null;
    caption: string;
    created_at: Date;
    taken_by: string | null;
    content_type: string;
    bytes: Buffer | null;
    marked_bytes: Buffer | null;
  }>(
    `SELECT p.id, p.tag, p.step, p.caption, p.created_at, u.name AS taken_by, p.content_type, p.bytes, p.marked_bytes
       FROM job_photos p LEFT JOIN users u ON u.id = p.taken_by
      WHERE p.job_id = $1 ${onlyIds.length ? "AND p.id = ANY($2::uuid[])" : ""}
      ORDER BY p.created_at LIMIT 500`,
    onlyIds.length ? [jobId, onlyIds] : [jobId],
  );
  return rows
    .filter((r) => r.marked_bytes ?? r.bytes)
    .map((r) => ({
      id: r.id,
      tag: r.tag,
      step: r.step,
      caption: r.caption,
      createdAt: r.created_at,
      takenBy: r.taken_by,
      marked: r.marked_bytes !== null,
      type: r.marked_bytes ? "image/jpeg" : r.content_type,
      bytes: (r.marked_bytes ?? r.bytes) as Buffer,
    }))
    .sort((a, b) => TAG_ORDER.indexOf(a.tag) - TAG_ORDER.indexOf(b.tag) || +a.createdAt - +b.createdAt);
}

// ---------- Share links ----------

export const REPORT_LINK_DAYS = [7, 30, 90] as const;
const fingerprint = (token: string) => createHash("sha256").update(token).digest("hex");

export type ReportLink = {
  id: string;
  title: string;
  photoCount: number | null;
  createdAt: Date;
  createdBy: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  openedCount: number;
  lastOpenedAt: Date | null;
};

/** Makes a link to the photo report. The link itself is returned once and never stored. */
export async function createReportLink(
  tx: TenantTx,
  input: { jobId: string; photoIds: string[]; title: string; days: number; userId: string },
): Promise<{ token: string; id: string } | { problem: string }> {
  const days = (REPORT_LINK_DAYS as readonly number[]).includes(input.days) ? input.days : 30;
  const title = input.title.replace(/\s+/g, " ").trim().slice(0, 120) || "Photo report";
  const ids = [...new Set(input.photoIds)].slice(0, 500);
  const job = await tx.one<{ id: string }>("SELECT id FROM jobs WHERE id = $1", [input.jobId]);
  if (!job) return { problem: "That job wasn't found." };
  if (ids.length) {
    const found = await tx.one<{ n: number }>(
      "SELECT count(*)::int AS n FROM job_photos WHERE job_id = $1 AND id = ANY($2::uuid[])",
      [input.jobId, ids],
    );
    if ((found?.n ?? 0) !== ids.length) return { problem: "Some of those photos aren't on this job." };
  } else {
    const any = await tx.one("SELECT 1 FROM job_photos WHERE job_id = $1 LIMIT 1", [input.jobId]);
    if (!any) return { problem: "Add photos to the job first." };
  }
  const token = randomBytes(24).toString("base64url");
  const row = await tx.one<{ id: string }>(
    `INSERT INTO photo_report_links (job_id, token_sha256, photo_ids, title, created_by, expires_at)
     VALUES ($1, $2, $3::uuid[], $4, $5, now() + make_interval(days => $6)) RETURNING id`,
    [input.jobId, fingerprint(token), ids, title, input.userId, days],
  );
  if (!row) return { problem: "The link couldn't be made. Try again." };
  await audit(tx, input.userId, "photo_report.link_made", input.jobId, {
    link: row.id,
    days,
    photos: ids.length || "all",
  });
  return { token, id: row.id };
}

export async function listReportLinks(tx: TenantTx, jobId: string): Promise<ReportLink[]> {
  const rows = await tx.query<{
    id: string;
    title: string;
    photo_ids: string[];
    created_at: Date;
    created_by: string | null;
    expires_at: Date;
    revoked_at: Date | null;
    opened_count: number;
    last_opened_at: Date | null;
  }>(
    `SELECT l.id, l.title, l.photo_ids, l.created_at, u.name AS created_by, l.expires_at, l.revoked_at,
            l.opened_count, l.last_opened_at
       FROM photo_report_links l LEFT JOIN users u ON u.id = l.created_by
      WHERE l.job_id = $1 ORDER BY l.created_at DESC LIMIT 50`,
    [jobId],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    photoCount: r.photo_ids.length || null,
    createdAt: r.created_at,
    createdBy: r.created_by,
    expiresAt: r.expires_at,
    revokedAt: r.revoked_at,
    openedCount: r.opened_count,
    lastOpenedAt: r.last_opened_at,
  }));
}

/** Turns a link off for good. */
export async function revokeReportLink(
  tx: TenantTx,
  jobId: string,
  linkId: string,
  userId: string,
): Promise<string | null> {
  const l = await tx.one<{ revoked_at: Date | null }>(
    "SELECT revoked_at FROM photo_report_links WHERE id = $1 AND job_id = $2",
    [linkId, jobId],
  );
  if (!l) return "That link wasn't found.";
  if (l.revoked_at) return null;
  await tx.query("UPDATE photo_report_links SET revoked_at = now(), revoked_by = $2 WHERE id = $1", [linkId, userId]);
  await audit(tx, userId, "photo_report.link_off", jobId, { link: linkId });
  return null;
}

/**
 * Finds a live link from the link itself, for someone not signed in. Wrong, expired and turned-off links all look
 * the same: not found. Each opening is counted.
 */
export async function openReportLink(
  tx: PlatformTx,
  token: string,
): Promise<{ tenantId: string; division: string; jobId: string; photoIds: string[]; title: string } | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const r = await tx.one<{
    id: string;
    tenant_id: string;
    division: string;
    job_id: string;
    photo_ids: string[];
    title: string;
  }>(
    `UPDATE photo_report_links SET opened_count = opened_count + 1, last_opened_at = now()
      WHERE token_sha256 = $1 AND revoked_at IS NULL AND expires_at > now()
      RETURNING id, tenant_id, division, job_id, photo_ids, title`,
    [fingerprint(token)],
  );
  if (!r) return null;
  return { tenantId: r.tenant_id, division: r.division, jobId: r.job_id, photoIds: r.photo_ids, title: r.title };
}
