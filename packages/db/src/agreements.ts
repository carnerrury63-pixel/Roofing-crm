import { randomUUID } from "node:crypto";
import type { OptionQuote } from "@reroof/pricing";
import { getApprovalRules } from "./approval-rules.js";
import { signatureProblem } from "./claims.js";
import { contractTemplate, fillFields, jobFieldValues } from "./documents.js";
import { getProfile } from "./profile.js";
import { latestQuote } from "./quotes.js";
import { COLOR_ROLE_LABELS, type ColorRole } from "./sale.js";
import type { TenantTx } from "./tenant-db.js";

/**
 * Plain starting terms. Every company should have its own lawyer review and replace these;
 * the settings page says so.
 */
export const DEFAULT_AGREEMENT_TERMS = `1. Scope. The contractor will remove the existing roof covering and install the new roof system described above, including the listed materials and colors, and clean up and haul away all job debris.

2. Price and payment. The homeowner agrees to pay the contract price shown above. The deposit is due when this agreement is signed. The balance is due when the work is complete. Changes to the work are made only by a written change order signed or approved by the homeowner, and change the price by the amount shown on the change order.

3. Decking and hidden conditions. Rotten or damaged decking found after the old roof is removed is replaced at the price per sheet listed by the contractor, with the homeowner told before the roof is closed up.

4. Schedule. The contractor will offer install dates after the deposit is received. Weather, material availability and safety can move the install date; the contractor will tell the homeowner as soon as a date changes.

5. Warranty. Materials carry the manufacturer's warranty for the shingle system named above. The contractor warrants its workmanship as stated in its written warranty, given to the homeowner when the job is paid in full.

6. Permits and access. The contractor gets any required permit. The homeowner gives access to the property, power for tools, and room for a dumpster or trailer, and keeps people and pets clear of the work area.

7. Right to cancel. The homeowner may cancel within three business days after signing, as allowed by law, by telling the contractor in writing. Any deposit is then returned.

8. Whole agreement. This agreement, with any signed change orders, is the whole agreement between the homeowner and the contractor.`;

export type AgreementScope = {
  optionLabel: string;
  warranty: string;
  squares: number;
  colors: { label: string; description: string }[];
};

export type Agreement = {
  id: string;
  jobId: string;
  number: number;
  optionKey: string;
  scope: AgreementScope;
  priceCents: number;
  depositCents: number;
  terms: string;
  company: { name: string; phone: string; email: string; address: string; licenses: string };
  homeownerName: string;
  address: string;
  signedName: string | null;
  signedAt: Date | null;
  repName: string | null;
  createdAt: Date;
  voidedAt: Date | null;
  voidReason: string | null;
  /** The company's own contract document this agreement carries, if it set one. */
  contractTemplateId: string | null;
};

type Row = {
  id: string;
  job_id: string;
  number: number;
  option_key: string;
  scope: AgreementScope;
  price_cents: number;
  deposit_cents: number;
  terms: string;
  company: Agreement["company"];
  homeowner_name: string;
  address: string;
  homeowner_signed_name: string | null;
  homeowner_signed_at: Date | null;
  rep_name: string | null;
  created_at: Date;
  voided_at: Date | null;
  void_reason: string | null;
  contract_template_id: string | null;
};
const COLS = `id, job_id, number, option_key, scope, price_cents, deposit_cents, terms, company, homeowner_name, address,
  homeowner_signed_name, homeowner_signed_at, rep_name, created_at, voided_at, void_reason, contract_template_id`;

const toAgreement = (r: Row): Agreement => ({
  id: r.id,
  jobId: r.job_id,
  number: r.number,
  optionKey: r.option_key,
  scope: r.scope,
  priceCents: r.price_cents,
  depositCents: r.deposit_cents,
  terms: r.terms,
  company: r.company,
  homeownerName: r.homeowner_name,
  address: r.address,
  signedName: r.homeowner_signed_name,
  signedAt: r.homeowner_signed_at,
  repName: r.rep_name,
  createdAt: r.created_at,
  voidedAt: r.voided_at,
  voidReason: r.void_reason,
  contractTemplateId: r.contract_template_id,
});

export async function getAgreementTerms(tx: TenantTx): Promise<{ terms: string; isDefault: boolean }> {
  const row = await tx.one<{ agreement_terms: string | null }>("SELECT agreement_terms FROM tenant_settings");
  const own = row?.agreement_terms?.trim();
  return own ? { terms: own, isDefault: false } : { terms: DEFAULT_AGREEMENT_TERMS, isDefault: true };
}

export async function saveAgreementTerms(tx: TenantTx, terms: string, actorUserId: string): Promise<string | null> {
  const clean = terms.replace(/\r\n/g, "\n").trim();
  if (clean.length < 50) return "The terms look too short. Paste the whole agreement text.";
  if (clean.length > 20000) return "The terms are too long (20,000 characters at most).";
  await tx.query("UPDATE tenant_settings SET agreement_terms = $1, updated_at = now()", [clean]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'settings.agreement_terms', 'settings', NULL, $2)",
    [actorUserId, JSON.stringify({ length: clean.length })],
  );
  return null;
}

/** The live agreement on a job (signed or waiting for a signature), or null. */
export async function currentAgreement(tx: TenantTx, jobId: string): Promise<Agreement | null> {
  const r = await tx.one<Row>(`SELECT ${COLS} FROM job_agreements WHERE job_id = $1 AND voided_at IS NULL`, [jobId]);
  return r ? toAgreement(r) : null;
}

export async function agreementById(tx: TenantTx, id: string): Promise<Agreement | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const r = await tx.one<Row>(`SELECT ${COLS} FROM job_agreements WHERE id = $1`, [id]);
  return r ? toAgreement(r) : null;
}

const BEFORE_SALE = ["lead", "needs_measurement", "measured", "presented"];

/**
 * Writes up the agreement from the option and price saved on the job, freezing everything the
 * homeowner will sign. An unsigned one is replaced; a signed one must be voided first.
 */
export async function prepareAgreement(
  tx: TenantTx,
  input: { jobId: string; actorUserId: string; depositRate: number; today?: string },
): Promise<{ ok: true; agreement: Agreement } | { ok: false; problems: string[] }> {
  await tx.query("SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  const job = await tx.one<{
    stage: string;
    selected_option_key: string | null;
    selections: Partial<Record<ColorRole, string>>;
    price_cents: number | null;
    customer_name: string;
    street: string;
    city: string;
    state: string;
    zip: string;
    company_name: string;
  }>(
    `SELECT j.stage, j.selected_option_key, j.selections, j.price_cents, c.name AS customer_name,
            p.street, p.city, p.state, p.zip, t.company_name
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
       CROSS JOIN tenant_settings t WHERE j.id = $1`,
    [input.jobId],
  );
  if (job === null) return { ok: false, problems: ["That job wasn't found."] };
  if (!BEFORE_SALE.includes(job.stage))
    return { ok: false, problems: ["This job is past the sale. Changes now go through change orders."] };
  const quote = await latestQuote(tx, input.jobId);
  const option: OptionQuote | undefined = quote?.options.find((o) => o.key === job.selected_option_key);
  if (!quote || !option || job.price_cents === null)
    return { ok: false, problems: ["Pick the option, colors and price with the homeowner first."] };
  if (!job.selections.field) return { ok: false, problems: ["Pick the shingle color first."] };
  const live = await currentAgreement(tx, input.jobId);
  if (live?.signedAt) return { ok: false, problems: ["The homeowner already signed. Void that agreement first."] };
  if (live) {
    await tx.query(
      "UPDATE job_agreements SET voided_at = now(), voided_by = $2, void_reason = 'Replaced before signing' WHERE id = $1",
      [live.id, input.actorUserId],
    );
  }
  const picked = Object.entries(job.selections).filter(([, v]) => v) as [ColorRole, string][];
  const names = await tx.query<{ item_number: string; description: string }>(
    `SELECT i.item_number, i.description FROM price_list_items i JOIN quotes q ON q.price_list_id = i.price_list_id
      WHERE q.id = $1 AND i.item_number = ANY($2::text[])`,
    [quote.id, picked.map(([, v]) => v)],
  );
  const scope: AgreementScope = {
    optionLabel: option.label,
    warranty: option.warranty,
    squares: option.orderSquares,
    colors: picked.map(([role, item]) => ({
      label: COLOR_ROLE_LABELS[role] ?? role,
      description: names.find((n) => n.item_number === item)?.description ?? item,
    })),
  };
  const profile = await getProfile(tx);
  const company = {
    name: job.company_name,
    phone: profile.phone,
    email: profile.email,
    address: [profile.street, [profile.city, profile.state, profile.zip].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", "),
    licenses: profile.licenses,
  };
  const rep = await tx.one<{ name: string }>(
    "SELECT u.name FROM jobs j JOIN users u ON u.id = j.sales_rep_id WHERE j.id = $1",
    [input.jobId],
  );
  const next = await tx.one<{ n: number }>(
    "SELECT COALESCE(max(number), 0)::int + 1 AS n FROM job_agreements WHERE job_id = $1",
    [input.jobId],
  );
  const deposit = Math.round((job.price_cents * input.depositRate) / 100) * 100;
  // The company's own contract, when it set one, replaces the terms page.
  const own = await contractTemplate(tx);
  let terms = (await getAgreementTerms(tx)).terms;
  if (own?.kind === "text") {
    const values = await jobFieldValues(
      tx,
      input.jobId,
      input.today ?? new Date().toISOString().slice(0, 10),
      input.depositRate,
    );
    terms = fillFields(own.body ?? "", values ?? {});
  } else if (own?.kind === "pdf") {
    terms = `The contractor's agreement, “${own.title}” (${own.pdfPages ?? 1} pages, attached), is part of this agreement. By signing below, the homeowner agrees to the work and price above and to that agreement.`;
  }
  const row = await tx.one<Row>(
    `INSERT INTO job_agreements (id, job_id, number, option_key, scope, price_cents, deposit_cents, terms, company,
       homeowner_name, address, rep_name, created_by, contract_template_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING ${COLS}`,
    [
      randomUUID(),
      input.jobId,
      next?.n ?? 1,
      option.key,
      JSON.stringify(scope),
      job.price_cents,
      deposit,
      terms,
      JSON.stringify(company),
      job.customer_name,
      `${job.street}, ${job.city}, ${job.state} ${job.zip}`,
      rep?.name ?? null,
      input.actorUserId,
      own?.id ?? null,
    ],
  );
  if (row === null) throw new Error("Agreement insert returned nothing.");
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'agreement.prepared', 'job', $2, $3)",
    [input.actorUserId, input.jobId, JSON.stringify({ number: row.number, priceCents: row.price_cents })],
  );
  return { ok: true, agreement: toAgreement(row) };
}

/**
 * The homeowner signs on screen. Refused if the job's option or price changed after the agreement
 * was written, so nobody signs one price while the job says another.
 */
export async function signAgreement(
  tx: TenantTx,
  input: { jobId: string; agreementId: string; signature: Uint8Array; typedName: string; today: string },
): Promise<string | null> {
  const problem = signatureProblem(input.signature);
  if (problem) return problem;
  const name = input.typedName.trim().replace(/\s+/g, " ").slice(0, 80);
  if (name.length < 2) return "Type your full name under your signature.";
  await tx.query("SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  const a = await agreementById(tx, input.agreementId);
  if (a === null || a.jobId !== input.jobId) return "This agreement wasn't found.";
  if (a.voidedAt) return "This agreement was replaced. Open the new one.";
  if (a.signedAt) return "This agreement is already signed.";
  const job = await tx.one<{ selected_option_key: string | null; price_cents: number | null }>(
    "SELECT selected_option_key, price_cents FROM jobs WHERE id = $1",
    [input.jobId],
  );
  if (job?.selected_option_key !== a.optionKey || job?.price_cents !== a.priceCents)
    return "The option or price changed after this agreement was written. Write it up again before signing.";
  await tx.query(
    `UPDATE job_agreements SET homeowner_signature = $2, homeowner_signed_name = $3, homeowner_signed_at = now()
      WHERE id = $1 AND homeowner_signed_at IS NULL`,
    [a.id, Buffer.from(input.signature), name],
  );
  // The signed date on the job is the day the homeowner signed this.
  await tx.query("UPDATE jobs SET contract_signed_on = $2, updated_at = now() WHERE id = $1", [
    input.jobId,
    input.today,
  ]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES (NULL, 'agreement.signed', 'job', $1, $2)",
    [input.jobId, JSON.stringify({ number: a.number, name, priceCents: a.priceCents })],
  );
  return null;
}

/** Voids a signed agreement (a manager's call, with a reason), so a new one can be written up. */
export async function voidAgreement(
  tx: TenantTx,
  input: { jobId: string; agreementId: string; reason: string; actorUserId: string },
): Promise<string | null> {
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 5) return "Say why the agreement is voided (a few words).";
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) return "That job wasn't found.";
  if (!BEFORE_SALE.includes(job.stage)) return "The job is sold on this agreement. Use change orders instead.";
  const row = await tx.one(
    `UPDATE job_agreements SET voided_at = now(), voided_by = $3, void_reason = $4
      WHERE id = $1 AND job_id = $2 AND voided_at IS NULL RETURNING id`,
    [input.agreementId, input.jobId, input.actorUserId, reason],
  );
  if (row === null) return "That agreement was already replaced.";
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'agreement.voided', 'job', $2, $3)",
    [input.actorUserId, input.jobId, JSON.stringify({ reason })],
  );
  return null;
}

export async function agreementSignature(tx: TenantTx, agreementId: string): Promise<Buffer | null> {
  const row = await tx.one<{ sig: Buffer | null }>(
    "SELECT homeowner_signature AS sig FROM job_agreements WHERE id = $1",
    [agreementId],
  );
  return row?.sig ?? null;
}

/** For the Sold gate: a live, signed agreement at the job's current price, when the company requires one. */
export async function agreementProblem(tx: TenantTx, jobId: string): Promise<string | null> {
  if (!(await getApprovalRules(tx)).requireAgreement) return null;
  const a = await currentAgreement(tx, jobId);
  if (a === null || a.signedAt === null) return "The homeowner hasn't signed the agreement yet.";
  const job = await tx.one<{ price_cents: number | null; selected_option_key: string | null }>(
    "SELECT price_cents, selected_option_key FROM jobs WHERE id = $1",
    [jobId],
  );
  if (job?.price_cents !== a.priceCents || job?.selected_option_key !== a.optionKey)
    return "The price or option changed after the homeowner signed. Write up and sign a new agreement.";
  return null;
}
