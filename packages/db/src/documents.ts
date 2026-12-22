import { signatureProblem } from "./claims.js";
import { money } from "./sale.js";
import type { TenantTx } from "./tenant-db.js";

/** Uploads ride in one request, and hosting caps a request near 4.5 MB. */
export const DOCUMENT_PDF_MAX_BYTES = 4 * 1024 * 1024;

/** Fields a company can put in its own text, filled in from the job when the document is written up. */
export const MERGE_FIELDS: { key: string; about: string }[] = [
  { key: "customer", about: "Homeowner's name" },
  { key: "address", about: "Job address" },
  { key: "phone", about: "Homeowner's phone" },
  { key: "email", about: "Homeowner's email" },
  { key: "job_number", about: "Job number" },
  { key: "price", about: "Contract price" },
  { key: "deposit", about: "Deposit (company's deposit %)" },
  { key: "balance", about: "Price minus deposit" },
  { key: "shingle", about: "Roof system picked" },
  { key: "rep", about: "Salesperson" },
  { key: "company", about: "Your company name" },
  { key: "company_phone", about: "Your company phone" },
  { key: "date", about: "Today's date" },
];

export type DocumentTemplate = {
  id: string;
  title: string;
  kind: "text" | "pdf";
  body: string | null;
  pdfName: string | null;
  pdfPages: number | null;
  pdfBytes: number | null;
  companySigns: boolean;
  isContract: boolean;
  createdAt: Date;
  archivedAt: Date | null;
};

export type JobDocument = {
  id: string;
  jobId: string;
  templateId: string;
  title: string;
  kind: "text" | "pdf";
  body: string | null;
  companySigns: boolean;
  homeownerName: string;
  homeownerSignedName: string | null;
  homeownerSignedAt: Date | null;
  companySignedName: string | null;
  companySignedAt: Date | null;
  createdAt: Date;
  voidedAt: Date | null;
  voidReason: string | null;
};

const TEMPLATE_COLS = `id, title, kind, body, pdf_name, pdf_pages, octet_length(pdf) AS pdf_bytes, company_signs,
  is_contract, created_at, archived_at`;
type TemplateRow = {
  id: string;
  title: string;
  kind: "text" | "pdf";
  body: string | null;
  pdf_name: string | null;
  pdf_pages: number | null;
  pdf_bytes: number | null;
  company_signs: boolean;
  is_contract: boolean;
  created_at: Date;
  archived_at: Date | null;
};
const toTemplate = (r: TemplateRow): DocumentTemplate => ({
  id: r.id,
  title: r.title,
  kind: r.kind,
  body: r.body,
  pdfName: r.pdf_name,
  pdfPages: r.pdf_pages,
  pdfBytes: r.pdf_bytes,
  companySigns: r.company_signs,
  isContract: r.is_contract,
  createdAt: r.created_at,
  archivedAt: r.archived_at,
});

const DOC_COLS = `id, job_id, template_id, title, kind, body, company_signs, homeowner_name, homeowner_signed_name,
  homeowner_signed_at, company_signed_name, company_signed_at, created_at, voided_at, void_reason`;
type DocRow = {
  id: string;
  job_id: string;
  template_id: string;
  title: string;
  kind: "text" | "pdf";
  body: string | null;
  company_signs: boolean;
  homeowner_name: string;
  homeowner_signed_name: string | null;
  homeowner_signed_at: Date | null;
  company_signed_name: string | null;
  company_signed_at: Date | null;
  created_at: Date;
  voided_at: Date | null;
  void_reason: string | null;
};
const toDoc = (r: DocRow): JobDocument => ({
  id: r.id,
  jobId: r.job_id,
  templateId: r.template_id,
  title: r.title,
  kind: r.kind,
  body: r.body,
  companySigns: r.company_signs,
  homeownerName: r.homeowner_name,
  homeownerSignedName: r.homeowner_signed_name,
  homeownerSignedAt: r.homeowner_signed_at,
  companySignedName: r.company_signed_name,
  companySignedAt: r.company_signed_at,
  createdAt: r.created_at,
  voidedAt: r.voided_at,
  voidReason: r.void_reason,
});

const isId = (v: string) => /^[0-9a-f-]{36}$/i.test(v);
const cleanTitle = (t: string) => t.trim().replace(/\s+/g, " ").slice(0, 120);
const cleanBody = (b: string) => b.replace(/\r\n/g, "\n").trim();

async function audit(
  tx: TenantTx,
  actor: string | null,
  action: string,
  entity: string,
  id: string | null,
  data: unknown,
) {
  await tx.query("INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, $3, $4, $5)", [
    actor,
    action,
    entity,
    id,
    JSON.stringify(data),
  ]);
}

/** The company's documents, newest first. No limit on how many. */
export async function listDocumentTemplates(
  tx: TenantTx,
  options: { includeArchived?: boolean } = {},
): Promise<DocumentTemplate[]> {
  const rows = await tx.query<TemplateRow>(
    `SELECT ${TEMPLATE_COLS} FROM document_templates
      ${options.includeArchived ? "" : "WHERE archived_at IS NULL"}
      ORDER BY is_contract DESC, lower(title), created_at DESC`,
  );
  return rows.map(toTemplate);
}

export async function documentTemplate(tx: TenantTx, id: string): Promise<DocumentTemplate | null> {
  if (!isId(id)) return null;
  const r = await tx.one<TemplateRow>(`SELECT ${TEMPLATE_COLS} FROM document_templates WHERE id = $1`, [id]);
  return r ? toTemplate(r) : null;
}

export async function documentTemplatePdf(tx: TenantTx, id: string): Promise<{ bytes: Buffer; name: string } | null> {
  if (!isId(id)) return null;
  const r = await tx.one<{ pdf: Buffer | null; pdf_name: string | null; title: string }>(
    "SELECT pdf, pdf_name, title FROM document_templates WHERE id = $1",
    [id],
  );
  return r?.pdf ? { bytes: r.pdf, name: r.pdf_name ?? `${r.title}.pdf` } : null;
}

async function clearContract(tx: TenantTx, exceptId: string | null) {
  await tx.query(
    "UPDATE document_templates SET is_contract = false, updated_at = now() WHERE is_contract AND ($1::uuid IS NULL OR id <> $1)",
    [exceptId],
  );
}

/** Adds a document: either text the company pasted in, or a PDF they uploaded (already checked and counted). */
export async function createDocumentTemplate(
  tx: TenantTx,
  input: {
    title: string;
    body?: string;
    pdf?: { bytes: Uint8Array; name: string; pages: number };
    companySigns: boolean;
    isContract: boolean;
    actorUserId: string;
  },
): Promise<{ ok: true; id: string } | { ok: false; problems: string[] }> {
  const title = cleanTitle(input.title);
  const problems: string[] = [];
  if (title.length < 2) problems.push("Give the document a name, like “Work authorization”.");
  let body: string | null = null;
  if (input.pdf) {
    const b = input.pdf.bytes;
    if (b.byteLength > DOCUMENT_PDF_MAX_BYTES)
      problems.push("That PDF is over 4 MB. Save it smaller and upload again.");
    if (b.byteLength < 100 || Buffer.from(b.subarray(0, 5)).toString("latin1") !== "%PDF-")
      problems.push("That file isn't a PDF.");
    if (!(input.pdf.pages >= 1 && input.pdf.pages <= 500)) problems.push("That PDF has no pages we can read.");
  } else {
    body = cleanBody(input.body ?? "");
    if (body.length < 20) problems.push("Paste the document's text, or upload it as a PDF.");
    if (body.length > 50000) problems.push("That text is too long (50,000 characters at most). Upload it as a PDF.");
  }
  if (problems.length) return { ok: false, problems };
  if (input.isContract) await clearContract(tx, null);
  const row = await tx.one<{ id: string }>(
    `INSERT INTO document_templates (title, kind, body, pdf, pdf_name, pdf_pages, company_signs, is_contract, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      title,
      input.pdf ? "pdf" : "text",
      body,
      input.pdf ? Buffer.from(input.pdf.bytes) : null,
      input.pdf ? input.pdf.name.slice(0, 200) : null,
      input.pdf ? input.pdf.pages : null,
      input.companySigns,
      input.isContract,
      input.actorUserId,
    ],
  );
  if (row === null) throw new Error("Document insert returned nothing.");
  await audit(tx, input.actorUserId, "document.added", "document_template", row.id, {
    title,
    kind: input.pdf ? "pdf" : "text",
  });
  return { ok: true, id: row.id };
}

/** Rename, change text (text documents only), who signs, or whether it's the contract. Signed copies never change. */
export async function updateDocumentTemplate(
  tx: TenantTx,
  input: { id: string; title: string; body?: string; companySigns: boolean; isContract: boolean; actorUserId: string },
): Promise<string | null> {
  const t = await documentTemplate(tx, input.id);
  if (t === null || t.archivedAt) return "That document wasn't found.";
  const title = cleanTitle(input.title);
  if (title.length < 2) return "Give the document a name.";
  let body = t.body;
  if (t.kind === "text" && input.body !== undefined) {
    body = cleanBody(input.body);
    if (body.length < 20 || body.length > 50000) return "The text should be between 20 and 50,000 characters.";
  }
  if (input.isContract) await clearContract(tx, t.id);
  await tx.query(
    "UPDATE document_templates SET title = $2, body = $3, company_signs = $4, is_contract = $5, updated_at = now() WHERE id = $1",
    [t.id, title, body, input.companySigns, input.isContract],
  );
  await audit(tx, input.actorUserId, "document.updated", "document_template", t.id, { title });
  return null;
}

/** Takes a document off the list. Copies already written up or signed on jobs stay. */
export async function archiveDocumentTemplate(tx: TenantTx, id: string, actorUserId: string): Promise<boolean> {
  if (!isId(id)) return false;
  const r = await tx.one(
    "UPDATE document_templates SET archived_at = now(), is_contract = false, updated_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING id",
    [id],
  );
  if (r) await audit(tx, actorUserId, "document.archived", "document_template", id, {});
  return r !== null;
}

/** The company's own contract, if it set one. */
export async function contractTemplate(tx: TenantTx): Promise<DocumentTemplate | null> {
  const r = await tx.one<TemplateRow>(
    `SELECT ${TEMPLATE_COLS} FROM document_templates WHERE is_contract AND archived_at IS NULL LIMIT 1`,
  );
  return r ? toTemplate(r) : null;
}

/** Fills {{fields}} in a company's text. Unknown fields are left as typed so nothing silently disappears. */
export function fillFields(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (whole: string, key: string) => {
    const v = values[key.toLowerCase()];
    return v === undefined || v === "" ? whole : v;
  });
}

/** The values for {{fields}} on a job. */
export async function jobFieldValues(tx: TenantTx, jobId: string, today: string, depositRate = 0.5) {
  const j = await tx.one<{
    customer: string;
    phone: string | null;
    email: string | null;
    street: string;
    city: string;
    state: string;
    zip: string;
    job_number: number | null;
    price_cents: number | null;
    option_label: string | null;
    rep: string | null;
    company_name: string;
    company_phone: string | null;
  }>(
    `SELECT c.name AS customer, c.phone, c.email, p.street, p.city, p.state, p.zip, j.job_number, j.price_cents,
            (SELECT o->>'label' FROM quotes q, jsonb_array_elements(q.options) o
              WHERE q.job_id = j.id AND o->>'key' = j.selected_option_key ORDER BY q.created_at DESC LIMIT 1) AS option_label,
            u.name AS rep, t.company_name, t.profile->>'phone' AS company_phone
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
       LEFT JOIN users u ON u.id = j.sales_rep_id CROSS JOIN tenant_settings t WHERE j.id = $1`,
    [jobId],
  );
  if (j === null) return null;
  const deposit = j.price_cents === null ? null : Math.round((j.price_cents * depositRate) / 100) * 100;
  const long = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${today}T12:00:00Z`));
  return {
    customer: j.customer,
    address: `${j.street}, ${j.city}, ${j.state} ${j.zip}`,
    phone: j.phone ?? "",
    email: j.email ?? "",
    job_number: j.job_number === null ? "" : String(j.job_number),
    price: j.price_cents === null ? "" : money(j.price_cents),
    deposit: deposit === null ? "" : money(deposit),
    balance: j.price_cents === null || deposit === null ? "" : money(j.price_cents - deposit),
    shingle: j.option_label ?? "",
    rep: j.rep ?? "",
    company: j.company_name,
    company_phone: j.company_phone ?? "",
    date: long,
  } satisfies Record<string, string>;
}

export async function listJobDocuments(tx: TenantTx, jobId: string): Promise<JobDocument[]> {
  const rows = await tx.query<DocRow>(
    `SELECT ${DOC_COLS} FROM job_documents WHERE job_id = $1 ORDER BY created_at DESC`,
    [jobId],
  );
  return rows.map(toDoc);
}

export async function jobDocument(tx: TenantTx, id: string): Promise<JobDocument | null> {
  if (!isId(id)) return null;
  const r = await tx.one<DocRow>(`SELECT ${DOC_COLS} FROM job_documents WHERE id = $1`, [id]);
  return r ? toDoc(r) : null;
}

/** Writes up one of the company's documents for a job, filled in and frozen, ready to sign. Any number per job. */
export async function prepareJobDocument(
  tx: TenantTx,
  input: { jobId: string; templateId: string; today: string; depositRate: number; actorUserId: string },
): Promise<{ ok: true; id: string } | { ok: false; problems: string[] }> {
  const t = await documentTemplate(tx, input.templateId);
  if (t === null || t.archivedAt) return { ok: false, problems: ["That document wasn't found."] };
  const values = await jobFieldValues(tx, input.jobId, input.today, input.depositRate);
  if (values === null) return { ok: false, problems: ["That job wasn't found."] };
  const row = await tx.one<{ id: string }>(
    `INSERT INTO job_documents (job_id, template_id, title, kind, body, company_signs, homeowner_name, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      input.jobId,
      t.id,
      t.title,
      t.kind,
      t.kind === "text" ? fillFields(t.body ?? "", values) : null,
      t.companySigns,
      values.customer,
      input.actorUserId,
    ],
  );
  if (row === null) throw new Error("Job document insert returned nothing.");
  await audit(tx, input.actorUserId, "document.prepared", "job", input.jobId, { title: t.title, documentId: row.id });
  return { ok: true, id: row.id };
}

/** The homeowner (typed name required) or someone from the company signs. Each side signs once. */
export async function signJobDocument(
  tx: TenantTx,
  input: {
    jobId: string;
    documentId: string;
    who: "homeowner" | "company";
    signature: Uint8Array;
    typedName: string;
    userId: string | null;
  },
): Promise<string | null> {
  const problem = signatureProblem(input.signature);
  if (problem) return problem;
  const name = input.typedName.trim().replace(/\s+/g, " ").slice(0, 80);
  if (name.length < 2) return "Type the full name under the signature.";
  const d = await tx.one<DocRow>(`SELECT ${DOC_COLS} FROM job_documents WHERE id = $1 AND job_id = $2 FOR UPDATE`, [
    input.documentId,
    input.jobId,
  ]);
  if (d === null) return "That document wasn't found.";
  if (d.voided_at) return "This document was voided.";
  if (input.who === "homeowner") {
    if (d.homeowner_signed_at) return "The homeowner already signed this.";
    await tx.query(
      "UPDATE job_documents SET homeowner_signature = $2, homeowner_signed_name = $3, homeowner_signed_at = now() WHERE id = $1",
      [d.id, Buffer.from(input.signature), name],
    );
  } else {
    if (!d.company_signs) return "This document is signed by the homeowner only.";
    if (d.company_signed_at) return "The company already signed this.";
    await tx.query(
      `UPDATE job_documents SET company_signature = $2, company_signed_name = $3, company_signed_by = $4,
              company_signed_at = now() WHERE id = $1`,
      [d.id, Buffer.from(input.signature), name, input.userId],
    );
  }
  await audit(tx, input.userId, `document.signed_${input.who}`, "job", input.jobId, {
    documentId: d.id,
    title: d.title,
    name,
  });
  return null;
}

export async function voidJobDocument(
  tx: TenantTx,
  input: { jobId: string; documentId: string; reason: string; actorUserId: string },
): Promise<string | null> {
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 5) return "Say why it's voided (a few words).";
  const r = await tx.one(
    `UPDATE job_documents SET voided_at = now(), voided_by = $3, void_reason = $4
      WHERE id = $1 AND job_id = $2 AND voided_at IS NULL RETURNING id`,
    [input.documentId, input.jobId, input.actorUserId, reason],
  );
  if (r === null) return "That document was already voided.";
  await audit(tx, input.actorUserId, "document.voided", "job", input.jobId, { documentId: input.documentId, reason });
  return null;
}

export async function jobDocumentSignature(
  tx: TenantTx,
  id: string,
  who: "homeowner" | "company",
): Promise<Buffer | null> {
  if (!isId(id)) return null;
  const r = await tx.one<{ s: Buffer | null }>(
    `SELECT ${who === "homeowner" ? "homeowner_signature" : "company_signature"} AS s FROM job_documents WHERE id = $1`,
    [id],
  );
  return r?.s ?? null;
}
