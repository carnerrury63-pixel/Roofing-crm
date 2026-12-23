import type { CrewStep, PhotoTag } from "./crew-app.js";
import type { TenantTx } from "./tenant-db.js";

export type JobPhoto = {
  id: string;
  jobId: string;
  tag: PhotoTag;
  step: CrewStep | null;
  caption: string;
  isCover: boolean;
  createdAt: string;
  takenBy: string | null;
  /** When it was last marked up, or null if it shows the original. */
  markedAt: string | null;
};

export type FeedPhoto = JobPhoto & { jobNumber: number | null; customerName: string; street: string; city: string };

type Row = {
  id: string;
  job_id: string;
  tag: PhotoTag;
  step: CrewStep | null;
  caption: string;
  is_cover: boolean;
  created_at: Date;
  taken_by: string | null;
  marked_at: Date | null;
};
const COLS = `p.id, p.job_id, p.tag, p.step, p.caption, p.is_cover, p.created_at, u.name AS taken_by, p.marked_at`;
const toPhoto = (r: Row): JobPhoto => ({
  id: r.id,
  jobId: r.job_id,
  tag: r.tag,
  step: r.step,
  caption: r.caption,
  isCover: r.is_cover,
  createdAt: new Date(r.created_at).toISOString(),
  takenBy: r.taken_by,
  markedAt: r.marked_at ? new Date(r.marked_at).toISOString() : null,
});

/** A job's photos, newest first. */
export async function listJobPhotos(tx: TenantTx, jobId: string): Promise<JobPhoto[]> {
  const rows = await tx.query<Row>(
    `SELECT ${COLS} FROM job_photos p LEFT JOIN users u ON u.id = p.taken_by
      WHERE p.job_id = $1 ORDER BY p.created_at DESC LIMIT 500`,
    [jobId],
  );
  return rows.map(toPhoto);
}

/** Every job's photos, newest first: the FieldCam feed. */
export async function recentPhotos(
  tx: TenantTx,
  options: { tag?: PhotoTag; search?: string; onlyRepId?: string; limit?: number } = {},
): Promise<FeedPhoto[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (options.tag) {
    params.push(options.tag);
    where.push(`p.tag = $${params.length}`);
  }
  if (options.onlyRepId) {
    params.push(options.onlyRepId);
    where.push(`j.sales_rep_id = $${params.length}`);
  }
  const search = options.search?.trim();
  if (search) {
    params.push(`%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    const n = params.length;
    where.push(
      `(c.name ILIKE $${n} OR pr.street ILIKE $${n} OR pr.city ILIKE $${n} OR j.job_number::text ILIKE $${n})`,
    );
  }
  params.push(Math.min(Math.max(options.limit ?? 120, 1), 500));
  const rows = await tx.query<Row & { job_number: number | null; customer_name: string; street: string; city: string }>(
    `SELECT ${COLS}, j.job_number, c.name AS customer_name, pr.street, pr.city
       FROM job_photos p
       JOIN jobs j ON j.id = p.job_id JOIN customers c ON c.id = j.customer_id JOIN properties pr ON pr.id = j.property_id
       LEFT JOIN users u ON u.id = p.taken_by
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY p.created_at DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map((r) => ({
    ...toPhoto(r),
    jobNumber: r.job_number,
    customerName: r.customer_name,
    street: r.street,
    city: r.city,
  }));
}

/** Changes a photo's tag or caption. Tagging it "Front of house" doesn't by itself make it the cover. */
export async function updatePhoto(
  tx: TenantTx,
  input: { id: string; tag: PhotoTag; caption: string; actorUserId?: string },
): Promise<void> {
  await tx.query("UPDATE job_photos SET tag = $2, caption = $3 WHERE id = $1", [
    input.id,
    input.tag,
    input.caption.trim().slice(0, 200),
  ]);
}

/** Makes a photo the job's front-of-house picture (the first slide of the presentation). */
export async function setCoverPhoto(tx: TenantTx, photoId: string): Promise<string | null> {
  const photo = await tx.one<{ job_id: string }>("SELECT job_id FROM job_photos WHERE id = $1", [photoId]);
  if (photo === null) return null;
  await tx.query("UPDATE job_photos SET is_cover = false WHERE job_id = $1 AND is_cover", [photo.job_id]);
  await tx.query("UPDATE job_photos SET is_cover = true, tag = 'front' WHERE id = $1", [photoId]);
  return photo.job_id;
}

/** Deletes a photo for good, with a note in the history of who did it. */
export async function deletePhoto(tx: TenantTx, photoId: string, actorUserId: string): Promise<string | null> {
  const row = await tx.one<{ job_id: string }>("DELETE FROM job_photos WHERE id = $1 RETURNING job_id", [photoId]);
  if (row === null) return null;
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'photo.deleted', 'job', $2, $3)",
    [actorUserId, row.job_id, JSON.stringify({ photoId })],
  );
  return row.job_id;
}

/**
 * The job's front-of-house photo for the presentation: the one marked as the cover, else the
 * newest photo tagged "Front of house". Null when there's none.
 */
export async function coverPhotoId(tx: TenantTx, jobId: string): Promise<string | null> {
  const row = await tx.one<{ id: string }>(
    `SELECT id FROM job_photos WHERE job_id = $1 AND (is_cover OR tag = 'front')
      ORDER BY is_cover DESC, created_at DESC LIMIT 1`,
    [jobId],
  );
  return row?.id ?? null;
}
