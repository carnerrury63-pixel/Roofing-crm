// Files kept on a job: insurance scopes, paper contracts, supplements, permits, checks, letters — any document.
// Kept exactly as uploaded. What a file really is comes from its first bytes, not its name, and only plain,
// harmless kinds (PDF, pictures, plain text) ever open in the browser; everything else downloads.
import { createHash } from "node:crypto";
import type { TenantTx } from "./tenant-db.js";

/** One upload rides in one request, and hosting caps a request near 4.5 MB. */
export const JOB_FILE_MAX_BYTES = 4 * 1024 * 1024;
export const JOB_FILE_LIMIT = 300;

export const FILE_CATEGORIES = [
  "insurance_scope",
  "supplement",
  "contract",
  "change_order",
  "estimate",
  "invoice",
  "insurance_check",
  "permit",
  "inspection",
  "warranty",
  "certificate",
  "measurement",
  "letter",
  "other",
] as const;
export type FileCategory = (typeof FILE_CATEGORIES)[number];
export const FILE_CATEGORY_LABELS: Record<FileCategory, string> = {
  insurance_scope: "Insurance scope",
  supplement: "Supplement",
  contract: "Signed contract",
  change_order: "Change order",
  estimate: "Estimate or quote",
  invoice: "Invoice or receipt",
  insurance_check: "Insurance or mortgage check",
  permit: "Permit",
  inspection: "Inspection report",
  warranty: "Warranty",
  certificate: "Certificate of completion",
  measurement: "Measurement report",
  letter: "Letter or email",
  other: "Other",
};
export const isFileCategory = (v: unknown): v is FileCategory =>
  typeof v === "string" && (FILE_CATEGORIES as readonly string[]).includes(v);

/** Programs and scripts that could run on someone's computer. Never kept. */
const BLOCKED_ENDINGS = new Set([
  "exe", "msi", "bat", "cmd", "com", "scr", "pif", "cpl", "vbs", "vbe", "js", "jse", "wsf", "wsh", "ps1", "psm1",
  "sh", "bash", "jar", "app", "dmg", "pkg", "apk", "ipa", "deb", "rpm", "lnk", "reg", "hta", "dll", "sys", "iso",
  "docm", "xlsm", "pptm", "dotm", "xltm", "html", "htm", "xhtml", "svg", "svgz", "php", "py", "rb", "pl",
]); // prettier-ignore

export type FileLook = {
  /** The type the file is sent back as. */
  contentType: string;
  /** Opens in the browser (PDF, pictures, plain text); everything else downloads. */
  opens: boolean;
  /** A short word for the list: PDF, Photo, Word, Excel… */
  label: string;
};

const ending = (name: string) => {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name);
  return m?.[1]?.toLowerCase() ?? "";
};
const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

/** Plain text a person could read: no zero bytes in the first part. */
function looksLikeText(b: Uint8Array) {
  const n = Math.min(b.length, 4096);
  for (let i = 0; i < n; i++) if (b[i] === 0) return false;
  return true;
}

/** What the file really is, judged from its first bytes, with its name used only for office files and text. */
export function lookAtFile(name: string, bytes: Uint8Array): FileLook {
  const end = ending(name);
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]))
    return { contentType: "application/pdf", opens: true, label: "PDF" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { contentType: "image/jpeg", opens: true, label: "Photo" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { contentType: "image/png", opens: true, label: "Picture" };
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return { contentType: "image/gif", opens: true, label: "Picture" };
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return { contentType: "image/webp", opens: true, label: "Picture" };
  }
  // iPhone photos (HEIC): only some browsers show them, so they download.
  if (
    startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4) &&
    /^(heic|heix|hevc|mif1|msf1|heif)$/.test(String.fromCharCode(...bytes.slice(8, 12)))
  ) {
    return { contentType: "image/heic", opens: false, label: "iPhone photo" };
  }
  const zip = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
  const oldOffice = startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const office: Record<string, [string, string]> = {
    docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Word"],
    xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Excel"],
    pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "PowerPoint"],
    doc: ["application/msword", "Word"],
    xls: ["application/vnd.ms-excel", "Excel"],
    ppt: ["application/vnd.ms-powerpoint", "PowerPoint"],
    esx: ["application/octet-stream", "Xactimate"],
    zip: ["application/zip", "Zip"],
  };
  const known = office[end];
  if (known && (zip || oldOffice)) return { contentType: known[0], opens: false, label: known[1] };
  if (looksLikeText(bytes) && ["txt", "csv", "eml", ""].includes(end)) {
    return {
      contentType: "text/plain; charset=utf-8",
      opens: true,
      label: end === "csv" ? "Spreadsheet (CSV)" : "Text",
    };
  }
  if (zip) return { contentType: "application/zip", opens: false, label: "Zip" };
  return { contentType: "application/octet-stream", opens: false, label: end ? end.toUpperCase() : "File" };
}

/** A file's name, cleaned: no folders, no control characters, 1 to 300 characters. */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = [...base]
    .filter((ch) => ch.charCodeAt(0) > 31 && ch.charCodeAt(0) !== 127 && !'"<>|'.includes(ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean || /^\.+$/.test(clean)) return "File";
  if (clean.length <= 300) return clean;
  const end = ending(clean);
  return end ? `${clean.slice(0, 299 - end.length)}.${end}` : clean.slice(0, 300);
}

export type JobFile = {
  id: string;
  jobId: string;
  category: FileCategory;
  name: string;
  note: string;
  contentType: string;
  sizeBytes: number;
  uploadedBy: string | null;
  uploadedByName: string | null;
  createdAt: Date;
  removedAt: Date | null;
  removedByName: string | null;
  removedWhy: string | null;
};

type Row = {
  id: string;
  job_id: string;
  category: FileCategory;
  name: string;
  note: string;
  content_type: string;
  size_bytes: number;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: Date;
  removed_at: Date | null;
  removed_by_name: string | null;
  removed_why: string | null;
};
const COLS = `f.id, f.job_id, f.category, f.name, f.note, f.content_type, f.size_bytes, f.uploaded_by,
  u.name AS uploaded_by_name, f.created_at, f.removed_at, r.name AS removed_by_name, f.removed_why`;
const FROM = `job_files f LEFT JOIN users u ON u.id = f.uploaded_by LEFT JOIN users r ON r.id = f.removed_by`;
const toFile = (r: Row): JobFile => ({
  id: r.id,
  jobId: r.job_id,
  category: r.category,
  name: r.name,
  note: r.note,
  contentType: r.content_type,
  sizeBytes: Number(r.size_bytes),
  uploadedBy: r.uploaded_by,
  uploadedByName: r.uploaded_by_name,
  createdAt: r.created_at,
  removedAt: r.removed_at,
  removedByName: r.removed_by_name,
  removedWhy: r.removed_why,
});

const audit = (tx: TenantTx, actor: string, action: string, jobId: string, data: object) =>
  tx.query("INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, 'job', $3, $4)", [
    actor,
    action,
    jobId,
    JSON.stringify(data),
  ]);

/** Keeps a file on a job. Returns the new file's id, or a plain-language problem. */
export async function addJobFile(
  tx: TenantTx,
  input: { jobId: string; category: string; name: string; note?: string; bytes: Uint8Array; userId: string },
): Promise<{ id: string } | { problem: string }> {
  const name = cleanFileName(input.name);
  if (input.bytes.length === 0) return { problem: "That file is empty." };
  if (input.bytes.length > JOB_FILE_MAX_BYTES)
    return { problem: "That file is over 4 MB. Save a smaller copy and try again." };
  if (BLOCKED_ENDINGS.has(ending(name))) return { problem: "Programs, scripts and web pages can't be kept on a job." };
  const look = lookAtFile(name, input.bytes);
  // A file named like a PDF or picture that isn't one is turned away instead of being kept under a false name.
  if (/^(pdf|jpe?g|png|gif|webp)$/.test(ending(name)) && !look.opens) {
    return { problem: "That file isn't the kind its name says. Save it again and try once more." };
  }
  const category = isFileCategory(input.category) ? input.category : "other";
  const job = await tx.one<{ id: string }>("SELECT id FROM jobs WHERE id = $1", [input.jobId]);
  if (!job) return { problem: "That job wasn't found." };
  const count = await tx.one<{ n: number }>(
    "SELECT count(*)::int AS n FROM job_files WHERE job_id = $1 AND removed_at IS NULL",
    [input.jobId],
  );
  if ((count?.n ?? 0) >= JOB_FILE_LIMIT)
    return { problem: `A job can hold ${JOB_FILE_LIMIT} files. Remove some first.` };
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const same = await tx.one<{ name: string }>(
    "SELECT name FROM job_files WHERE job_id = $1 AND sha256 = $2 AND removed_at IS NULL",
    [input.jobId, sha256],
  );
  if (same) return { problem: `That file is already on this job (${same.name}).` };
  const note = (input.note ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
  const row = await tx.one<{ id: string }>(
    `INSERT INTO job_files (job_id, category, name, note, content_type, size_bytes, bytes, sha256, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      input.jobId,
      category,
      name,
      note,
      look.contentType,
      input.bytes.length,
      Buffer.from(input.bytes),
      sha256,
      input.userId,
    ],
  );
  if (!row) return { problem: "That file couldn't be saved. Try again." };
  await audit(tx, input.userId, "job.file_added", input.jobId, {
    file: row.id,
    name,
    category,
    bytes: input.bytes.length,
  });
  return { id: row.id };
}

export async function listJobFiles(tx: TenantTx, jobId: string, opts: { removed?: boolean } = {}): Promise<JobFile[]> {
  const rows = await tx.query<Row>(
    `SELECT ${COLS} FROM ${FROM} WHERE f.job_id = $1 ${opts.removed ? "" : "AND f.removed_at IS NULL"}
      ORDER BY f.removed_at IS NOT NULL, f.created_at DESC`,
    [jobId],
  );
  return rows.map(toFile);
}

export async function jobFile(tx: TenantTx, id: string): Promise<JobFile | null> {
  const r = await tx.one<Row>(`SELECT ${COLS} FROM ${FROM} WHERE f.id = $1`, [id]);
  return r ? toFile(r) : null;
}

/** The file itself, for viewing or download. */
export async function jobFileBytes(
  tx: TenantTx,
  id: string,
): Promise<{ file: JobFile; bytes: Buffer; look: FileLook } | null> {
  const r = await tx.one<Row & { bytes: Buffer }>(`SELECT ${COLS}, f.bytes FROM ${FROM} WHERE f.id = $1`, [id]);
  if (!r) return null;
  const bytes = Buffer.from(r.bytes);
  return { file: toFile(r), bytes, look: lookAtFile(r.name, new Uint8Array(bytes)) };
}

/** Renames a file, changes its type, or its note. */
export async function updateJobFile(
  tx: TenantTx,
  id: string,
  input: { name: string; category: string; note: string },
  actor: string,
): Promise<string | null> {
  const f = await jobFile(tx, id);
  if (!f || f.removedAt) return "That file wasn't found.";
  let name = cleanFileName(input.name);
  // Keep the file's own ending so it still opens in the right program.
  const oldEnd = ending(f.name);
  if (oldEnd && ending(name) !== oldEnd) name = cleanFileName(`${name}.${oldEnd}`);
  if (BLOCKED_ENDINGS.has(ending(name))) return "That name isn't allowed.";
  const category = isFileCategory(input.category) ? input.category : f.category;
  const note = input.note.replace(/\s+/g, " ").trim().slice(0, 600);
  await tx.query("UPDATE job_files SET name = $2, category = $3, note = $4 WHERE id = $1", [id, name, category, note]);
  await audit(tx, actor, "job.file_changed", f.jobId, { file: id, name, category });
  return null;
}

/** Hides a file. It stays kept, with who removed it and why, and can be put back. */
export async function removeJobFile(tx: TenantTx, id: string, why: string, actor: string): Promise<string | null> {
  const f = await jobFile(tx, id);
  if (!f || f.removedAt) return "That file wasn't found.";
  const reason = why.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!reason) return "Say why the file is being removed.";
  await tx.query("UPDATE job_files SET removed_at = now(), removed_by = $2, removed_why = $3 WHERE id = $1", [
    id,
    actor,
    reason,
  ]);
  await audit(tx, actor, "job.file_removed", f.jobId, { file: id, name: f.name, why: reason });
  return null;
}

export async function restoreJobFile(tx: TenantTx, id: string, actor: string): Promise<string | null> {
  const f = await jobFile(tx, id);
  if (!f || !f.removedAt) return "That file wasn't found.";
  await tx.query("UPDATE job_files SET removed_at = NULL, removed_by = NULL, removed_why = NULL WHERE id = $1", [id]);
  await audit(tx, actor, "job.file_restored", f.jobId, { file: id, name: f.name });
  return null;
}

export type FileHit = JobFile & {
  jobNumber: number | null;
  customerName: string;
  street: string;
  city: string;
};

/** Every kept file in the company, newest first, by type and words in the file, customer, address or job number. */
export async function searchJobFiles(
  tx: TenantTx,
  input: { term?: string; category?: string; onlyRep?: string | null; limit?: number; offset?: number },
): Promise<{ hits: FileHit[]; more: boolean }> {
  const limit = Math.max(1, Math.min(100, input.limit ?? 50));
  const offset = Math.max(0, Math.min(10_000, input.offset ?? 0));
  const args: unknown[] = [];
  const where = ["f.removed_at IS NULL"];
  if (isFileCategory(input.category)) {
    args.push(input.category);
    where.push(`f.category = $${args.length}`);
  }
  if (input.onlyRep) {
    args.push(input.onlyRep);
    where.push(`j.sales_rep_id = $${args.length}`);
  }
  const term = (input.term ?? "").trim().slice(0, 100);
  if (term) {
    args.push(`%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    const p = `$${args.length}`;
    const n = /^#?\d{1,9}$/.test(term) ? Number(term.replace("#", "")) : null;
    let num = "";
    if (n !== null) {
      args.push(n);
      num = ` OR j.job_number = $${args.length}`;
    }
    where.push(
      `(f.name ILIKE ${p} OR f.note ILIKE ${p} OR c.name ILIKE ${p} OR p.street ILIKE ${p} OR p.city ILIKE ${p}${num})`,
    );
  }
  args.push(limit + 1, offset);
  const rows = await tx.query<Row & { job_number: number | null; customer_name: string; street: string; city: string }>(
    `SELECT ${COLS}, j.job_number, c.name AS customer_name, p.street, p.city
       FROM ${FROM} JOIN jobs j ON j.id = f.job_id
       JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
      WHERE ${where.join(" AND ")}
      ORDER BY f.created_at DESC, f.id
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  return {
    hits: rows.slice(0, limit).map((r) => ({
      ...toFile(r),
      jobNumber: r.job_number,
      customerName: r.customer_name,
      street: r.street,
      city: r.city,
    })),
    more: rows.length > limit,
  };
}

/** How much the company keeps, for the Integrations page. */
export async function jobFileUsage(tx: TenantTx): Promise<{ files: number; bytes: number; last: Date | null }> {
  const r = await tx.one<{ files: number; bytes: string | null; last: Date | null }>(
    "SELECT count(*)::int AS files, sum(size_bytes)::text AS bytes, max(created_at) AS last FROM job_files WHERE removed_at IS NULL",
  );
  return { files: r?.files ?? 0, bytes: Number(r?.bytes ?? 0), last: r?.last ?? null };
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The short label and whether a kept file opens in the browser, from what was recorded when it was kept. */
export function fileLookFromType(contentType: string, name: string): { opens: boolean; label: string } {
  const end = ending(name);
  const labels: Record<string, string> = {
    "application/pdf": "PDF",
    "image/jpeg": "Photo",
    "image/png": "Picture",
    "image/gif": "Picture",
    "image/webp": "Picture",
    "image/heic": "iPhone photo",
    "application/zip": "Zip",
    "application/msword": "Word",
    "application/vnd.ms-excel": "Excel",
    "application/vnd.ms-powerpoint": "PowerPoint",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint",
  };
  const opens = /^(application\/pdf|image\/(jpeg|png|gif|webp)|text\/plain)/.test(contentType);
  if (contentType.startsWith("text/plain")) return { opens, label: end === "csv" ? "CSV" : "Text" };
  if (end === "esx") return { opens, label: "Xactimate" };
  return { opens, label: labels[contentType] ?? (end ? end.toUpperCase() : "File") };
}
