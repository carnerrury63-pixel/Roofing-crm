import { getChecklists } from "./checklists.js";
import { createHash, randomBytes } from "node:crypto";
import { recordStageChange } from "./jobs.js";
import { sniffImage } from "./profile.js";
import type { Database, TenantTx } from "./tenant-db.js";

// ---------- Sign-in links ----------

/** How long a crew sign-in link works before it's used. */
export const CREW_LINK_HOURS = 72;

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Makes a one-time sign-in link for a crew member. The office copies it and sends it
 * themselves. Earlier unused links for the same person stop working.
 */
export async function createCrewSigninLink(
  db: Database,
  input: { tenantId: string; userId: string; createdBy: string; baseUrl: string; now?: Date },
): Promise<{ url: string; expiresAt: Date; name: string }> {
  const now = input.now ?? new Date();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + CREW_LINK_HOURS * 3_600_000);
  const name = await db.platform(async (tx) => {
    const member = await tx.one<{ name: string }>(
      `SELECT u.name FROM memberships m JOIN users u ON u.id = m.user_id
        WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.role = 'crew' AND m.status <> 'disabled'`,
      [input.tenantId, input.userId],
    );
    if (member === null) throw new Error("That crew member wasn't found.");
    await tx.query(
      "UPDATE crew_signin_links SET used_at = $3 WHERE tenant_id = $1 AND user_id = $2 AND used_at IS NULL",
      [input.tenantId, input.userId, now],
    );
    await tx.query(
      `INSERT INTO crew_signin_links (token_hash, tenant_id, user_id, created_by, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [hash(token), input.tenantId, input.userId, input.createdBy, expiresAt, now],
    );
    await tx.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
       VALUES ($1, $2, 'crew_member.link', 'user', $3, '{}')`,
      [input.tenantId, input.createdBy, input.userId],
    );
    return member.name;
  });
  return { url: `${input.baseUrl.replace(/\/$/, "")}/c/${token}`, expiresAt, name };
}

/** Uses a crew sign-in link, once. Turns an invited crew member active. Null if expired or used. */
export async function redeemCrewSigninLink(
  db: Database,
  token: string,
  now = new Date(),
): Promise<{ userId: string; tenantId: string } | null> {
  if (token.length < 40 || token.length > 60) return null;
  return db.platform(async (tx) => {
    const row = await tx.one<{ user_id: string; tenant_id: string }>(
      `UPDATE crew_signin_links SET used_at = $2
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2
        RETURNING user_id, tenant_id`,
      [hash(token), now],
    );
    if (row === null) return null;
    const member = await tx.one<{ status: string }>(
      `UPDATE memberships SET status = 'active'
        WHERE tenant_id = $1 AND user_id = $2 AND role = 'crew' AND status IN ('invited', 'active')
        RETURNING status`,
      [row.tenant_id, row.user_id],
    );
    if (member === null) return null;
    return { userId: row.user_id, tenantId: row.tenant_id };
  });
}

// ---------- Steps ----------

export const CREW_STEPS = ["tear_off", "dry_in", "shingles", "flashing", "cleanup", "final_walk"] as const;
/** An item id on the company's install checklist (the original six keys, or the company's own). */
export type CrewStep = string;
export function isCrewStep(v: unknown): v is CrewStep {
  return typeof v === "string" && /^[a-z0-9_]{1,40}$/.test(v);
}

// ---------- What a crew member sees ----------

export type CrewJobCard = {
  id: string;
  jobNumber: number | null;
  installDate: string;
  stage: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  customerName: string;
  crewName: string;
  stepsDone: number;
};

const cardSql = (extra = "") => `
  SELECT j.id, j.job_number, j.install_date::text AS install_date, j.stage,${extra}
         p.street, p.city, p.state, p.zip, c.name AS customer_name, cr.name AS crew_name,
         (SELECT count(*)::int FROM job_steps s WHERE s.job_id = j.id AND s.kind = 'install') AS steps_done
    FROM jobs j
    JOIN crew_members cm ON cm.crew_id = j.crew_id AND cm.user_id = $1
    JOIN crews cr ON cr.id = j.crew_id
    JOIN properties p ON p.id = j.property_id
    JOIN customers c ON c.id = j.customer_id`;

type CardRow = {
  id: string;
  job_number: number | null;
  install_date: string;
  stage: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  customer_name: string;
  crew_name: string;
  steps_done: number;
};

function card(r: CardRow): CrewJobCard {
  return {
    id: r.id,
    jobNumber: r.job_number,
    installDate: r.install_date,
    stage: r.stage,
    street: r.street,
    city: r.city,
    state: r.state,
    zip: r.zip,
    customerName: r.customer_name,
    crewName: r.crew_name,
    stepsDone: r.steps_done,
  };
}

/**
 * Jobs on any crew this person is on: scheduled or underway, from three days back to a
 * month out, plus anything still in progress. No prices ever leave this function.
 */
export async function crewJobs(tx: TenantTx, userId: string, today: string): Promise<CrewJobCard[]> {
  const rows = await tx.query<CardRow>(
    `${cardSql()}
      WHERE j.install_date IS NOT NULL
        AND (j.stage = 'in_progress'
             OR (j.stage IN ('scheduled', 'complete') AND j.install_date BETWEEN $2::date - 3 AND $2::date + 30))
      ORDER BY j.install_date, j.job_number`,
    [userId, today],
  );
  return rows.map(card);
}

export type CrewJobDetail = CrewJobCard & {
  customerPhone: string | null;
  squares: number | null;
  pitch: string | null;
  layers: number | null;
  deckingSheets: number | null;
  shingle: string | null;
  materials: { description: string; quantity: number; unit: string }[];
  steps: { step: CrewStep; doneAt: string; doneBy: string | null }[];
  /** The company's install checklist, in order. */
  checklist: { id: string; label: string }[];
  notes: FieldNote[];
  photos: { id: string; step: CrewStep | null; caption: string; createdAt: string }[];
};

export type FieldNote = {
  id: string;
  kind: "note" | "decking" | "extra_sheets" | "other";
  sheets: number | null;
  body: string;
  createdAt: string;
  createdBy: string | null;
  seen: boolean;
};

/** True when this person is on the crew assigned to the job. */
export async function crewCanOpen(tx: TenantTx, userId: string, jobId: string): Promise<boolean> {
  const row = await tx.one(
    `SELECT 1 FROM jobs j JOIN crew_members cm ON cm.crew_id = j.crew_id AND cm.user_id = $1
      WHERE j.id = $2 AND j.stage IN ('scheduled', 'in_progress', 'complete')`,
    [userId, jobId],
  );
  return row !== null;
}

/** One job for the crew screen, or null when it isn't theirs. */
export async function crewJob(tx: TenantTx, userId: string, jobId: string): Promise<CrewJobDetail | null> {
  const row = await tx.one<CardRow & { customer_phone: string | null; option_label: string | null }>(
    `${cardSql(" c.phone AS customer_phone, (SELECT o.label FROM shingle_options o WHERE o.key = j.selected_option_key) AS option_label,")}
      WHERE j.id = $2 AND j.stage IN ('scheduled', 'in_progress', 'complete')`,
    [userId, jobId],
  );
  if (row === null) return null;
  const m = await tx.one<{ squares: string; pitch: string; layers: number; decking_sheets: number }>(
    "SELECT squares, pitch, layers, decking_sheets FROM roof_measurements WHERE job_id = $1 ORDER BY entered_at DESC LIMIT 1",
    [jobId],
  );
  const po = await tx.one<{ lines: { description?: unknown; quantity?: unknown; uom?: unknown }[] }>(
    "SELECT lines FROM purchase_orders WHERE job_id = $1 AND status = 'open' ORDER BY created_at DESC LIMIT 1",
    [jobId],
  );
  const steps = await tx.query<{ step: CrewStep; done_at: Date; name: string | null }>(
    `SELECT s.step, s.done_at, u.name FROM job_steps s LEFT JOIN users u ON u.id = s.done_by WHERE s.job_id = $1 AND s.kind = 'install'`,
    [jobId],
  );
  const photos = await tx.query<{ id: string; step: CrewStep | null; caption: string; created_at: Date }>(
    "SELECT id, step, caption, created_at FROM job_photos WHERE job_id = $1 ORDER BY created_at DESC LIMIT 60",
    [jobId],
  );
  return {
    ...card(row),
    customerPhone: row.customer_phone,
    squares: m ? Number(m.squares) : null,
    pitch: m?.pitch ?? null,
    layers: m?.layers ?? null,
    deckingSheets: m?.decking_sheets ?? null,
    shingle: row.option_label,
    // Description, count and unit only: what's on the truck, never what it cost.
    materials: (Array.isArray(po?.lines) ? po.lines : []).map((l) => ({
      description: String(l.description ?? ""),
      quantity: Number(l.quantity ?? 0),
      unit: String(l.uom ?? ""),
    })),
    steps: steps.map((s) => ({ step: s.step, doneAt: new Date(s.done_at).toISOString(), doneBy: s.name })),
    checklist: (await getChecklists(tx)).install,
    notes: await fieldNotes(tx, jobId),
    photos: photos.map((p) => ({
      id: p.id,
      step: p.step,
      caption: p.caption,
      createdAt: new Date(p.created_at).toISOString(),
    })),
  };
}

// ---------- Crew actions ----------

/**
 * Checks or unchecks a step. The first step checked on a scheduled job moves it to In progress.
 */
export async function setCrewStep(
  tx: TenantTx,
  input: { jobId: string; step: CrewStep; done: boolean; userId: string },
): Promise<{ started: boolean }> {
  // Locked so two crew members checking steps at once take turns (neither check-off is lost).
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) throw new Error("That job wasn't found.");
  if (job.stage === "complete") throw new Error("This job is marked complete. Ask the office to reopen it.");
  if (input.done) {
    const item = (await getChecklists(tx)).install.find((i) => i.id === input.step);
    if (!item) throw new Error("That step isn't on the install checklist.");
    await tx.query(
      `INSERT INTO job_steps (job_id, kind, step, label, done_by) VALUES ($1, 'install', $2, $3, $4)
       ON CONFLICT (tenant_id, job_id, kind, step) DO NOTHING`,
      [input.jobId, input.step, item.label, input.userId],
    );
  } else {
    await tx.query("DELETE FROM job_steps WHERE job_id = $1 AND kind = 'install' AND step = $2", [
      input.jobId,
      input.step,
    ]);
  }
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.step', 'job', $2, $3)",
    [input.userId, input.jobId, JSON.stringify({ step: input.step, done: input.done })],
  );
  if (input.done && job.stage === "scheduled") {
    await recordStageChange(tx, {
      jobId: input.jobId,
      from: "scheduled",
      to: "in_progress",
      actorUserId: input.userId,
    });
    return { started: true };
  }
  return { started: false };
}

export type FieldNoteInput = { jobId: string; kind: FieldNote["kind"]; sheets: string; body: string; userId: string };

/** Saves a note or issue. Returns a problem in plain words, or null when saved. */
export async function addFieldNote(tx: TenantTx, input: FieldNoteInput): Promise<string | null> {
  const body = input.body.trim().slice(0, 1000);
  let sheets: number | null = null;
  if (input.kind === "extra_sheets") {
    sheets = Number.parseInt(input.sheets, 10);
    if (!Number.isInteger(sheets) || sheets < 1 || sheets > 500) return "sheets";
  }
  if ((input.kind === "note" || input.kind === "other") && body.length === 0) return "body";
  await tx.query("INSERT INTO job_field_notes (job_id, kind, sheets, body, created_by) VALUES ($1, $2, $3, $4, $5)", [
    input.jobId,
    input.kind,
    sheets,
    body,
    input.userId,
  ]);
  return null;
}

export const PHOTO_MAX_BYTES = 1_572_864;

export const THUMB_MAX_BYTES = 131_072;
export const PHOTO_TAGS = {
  front: "Front of house",
  before: "Before",
  damage: "Damage",
  progress: "Progress",
  after: "After",
  other: "Other",
} as const;
export type PhotoTag = keyof typeof PHOTO_TAGS;
export function isPhotoTag(v: unknown): v is PhotoTag {
  return typeof v === "string" && v in PHOTO_TAGS;
}

/**
 * Saves a photo after checking it really is an image. Returns a problem key, or null.
 * Photos are stored in the database for now. When a company connects Google Drive, the
 * full-size file goes there instead (storage 'google_drive', external_id) and the small
 * preview stays here so browsing stays fast.
 */
export async function addJobPhoto(
  tx: TenantTx,
  input: {
    jobId: string;
    step: CrewStep | null;
    caption: string;
    bytes: Uint8Array;
    userId: string;
    tag?: PhotoTag;
    thumb?: Uint8Array | null;
  },
): Promise<"empty" | "large" | "type" | null> {
  if (input.bytes.length === 0) return "empty";
  if (input.bytes.length > PHOTO_MAX_BYTES) return "large";
  const type = sniffImage(input.bytes);
  if (type === null) return "type";
  // A preview that isn't a real, small image is dropped; the full photo is used instead.
  const thumb =
    input.thumb &&
    input.thumb.length > 0 &&
    input.thumb.length <= THUMB_MAX_BYTES &&
    sniffImage(input.thumb) === "image/jpeg"
      ? Buffer.from(input.thumb)
      : null;
  const tag: PhotoTag =
    input.tag ?? (input.step === null ? "progress" : input.step === "final_walk" ? "after" : "progress");
  await tx.query(
    `INSERT INTO job_photos (job_id, step, caption, content_type, bytes, thumb, tag, taken_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.jobId,
      input.step,
      input.caption.trim().slice(0, 200),
      type,
      Buffer.from(input.bytes),
      thumb,
      tag,
      input.userId,
    ],
  );
  return null;
}

/**
 * A photo's bytes (or its small preview when asked and there is one), inside the caller's division.
 * A marked-up photo comes back with its markup unless the original is asked for.
 */
export async function jobPhoto(
  tx: TenantTx,
  id: string,
  size: "full" | "thumb" = "full",
  opts: { original?: boolean } = {},
): Promise<{ jobId: string; type: string; bytes: Buffer } | null> {
  const thumb = size === "thumb";
  const row = await tx.one<{
    job_id: string;
    content_type: string;
    bytes: Buffer | null;
    thumb: Buffer | null;
    marked: Buffer | null;
  }>(
    `SELECT job_id, content_type, ${thumb ? "NULL::bytea AS bytes, thumb" : "bytes, NULL::bytea AS thumb"},
            ${opts.original ? "NULL::bytea" : thumb ? "coalesce(marked_thumb, CASE WHEN marked_bytes IS NOT NULL THEN marked_bytes END)" : "marked_bytes"} AS marked
       FROM job_photos WHERE id = $1`,
    [id],
  );
  if (row === null) return null;
  if (row.marked !== null) return { jobId: row.job_id, type: "image/jpeg", bytes: row.marked };
  if (thumb && row.thumb !== null) return { jobId: row.job_id, type: "image/jpeg", bytes: row.thumb };
  if (thumb) {
    const full = await tx.one<{ bytes: Buffer | null }>("SELECT bytes FROM job_photos WHERE id = $1", [id]);
    return full?.bytes ? { jobId: row.job_id, type: row.content_type, bytes: full.bytes } : null;
  }
  // Photos kept in a company's Drive are fetched from there once that connection exists.
  if (row.bytes === null) return null;
  return { jobId: row.job_id, type: row.content_type, bytes: row.bytes };
}

// ---------- Office side ----------

export async function fieldNotes(tx: TenantTx, jobId: string): Promise<FieldNote[]> {
  const rows = await tx.query<{
    id: string;
    kind: FieldNote["kind"];
    sheets: number | null;
    body: string;
    created_at: Date;
    name: string | null;
    seen_at: Date | null;
  }>(
    `SELECT n.id, n.kind, n.sheets, n.body, n.created_at, u.name, n.seen_at
       FROM job_field_notes n LEFT JOIN users u ON u.id = n.created_by
      WHERE n.job_id = $1 ORDER BY n.created_at DESC LIMIT 100`,
    [jobId],
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    sheets: r.sheets,
    body: r.body,
    createdAt: new Date(r.created_at).toISOString(),
    createdBy: r.name,
    seen: r.seen_at !== null,
  }));
}

/** What the office sees from the field on the job page. */
export async function fieldActivity(tx: TenantTx, jobId: string) {
  const steps = await tx.query<{ step: CrewStep; done_at: Date; name: string | null }>(
    "SELECT s.step, s.done_at, u.name FROM job_steps s LEFT JOIN users u ON u.id = s.done_by WHERE s.job_id = $1 AND s.kind = 'install'",
    [jobId],
  );
  const photos = await tx.query<{
    id: string;
    step: CrewStep | null;
    caption: string;
    created_at: Date;
    name: string | null;
  }>(
    `SELECT p.id, p.step, p.caption, p.created_at, u.name FROM job_photos p LEFT JOIN users u ON u.id = p.taken_by
      WHERE p.job_id = $1 ORDER BY p.created_at DESC LIMIT 60`,
    [jobId],
  );
  return {
    steps: steps.map((s) => ({ step: s.step, doneAt: new Date(s.done_at).toISOString(), doneBy: s.name })),
    notes: await fieldNotes(tx, jobId),
    photos: photos.map((p) => ({
      id: p.id,
      step: p.step,
      caption: p.caption,
      createdAt: new Date(p.created_at).toISOString(),
      takenBy: p.name,
    })),
  };
}

export async function markFieldNotesSeen(tx: TenantTx, jobId: string, userId: string): Promise<void> {
  await tx.query("UPDATE job_field_notes SET seen_at = now(), seen_by = $2 WHERE job_id = $1 AND seen_at IS NULL", [
    jobId,
    userId,
  ]);
}
