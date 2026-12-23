import { randomBytes } from "node:crypto";
import { getSendRules } from "./catalog.js";
import type { TenantTx } from "./tenant-db.js";

function money(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** "12,345.67" or "$12,345" to cents; null when blank; NaN when it isn't money. */
function parseMoney(raw: string): number | null {
  const text = raw.replace(/[$,\s]/g, "");
  if (text === "") return null;
  return /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : Number.NaN;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// ---------- Carriers ----------

export type Carrier = { id: string; name: string; claimsEmail: string | null };

export async function listCarriers(tx: TenantTx): Promise<Carrier[]> {
  const rows = await tx.query<{ id: string; name: string; claims_email: string | null }>(
    "SELECT id, name, claims_email FROM insurance_carriers WHERE active ORDER BY lower(name)",
  );
  return rows.map((r) => ({ id: r.id, name: r.name, claimsEmail: r.claims_email }));
}

/** Adds or changes a carrier. Returns problems in plain words. */
export async function saveCarrier(
  tx: TenantTx,
  input: { id?: string; name: string; claimsEmail: string },
): Promise<{ ok: true; id: string } | { ok: false; problems: string[] }> {
  const name = input.name.trim().replace(/\s+/g, " ");
  const email = input.claimsEmail.trim().toLowerCase();
  const problems: string[] = [];
  if (name.length === 0 || name.length > 80) problems.push("Enter the carrier's name.");
  if (email !== "" && (!EMAIL.test(email) || email.length > 320)) problems.push("Check the claims email address.");
  if (problems.length) return { ok: false, problems };
  const clash = await tx.one(
    "SELECT 1 FROM insurance_carriers WHERE active AND lower(name) = lower($1) AND id IS DISTINCT FROM $2::uuid",
    [name, input.id ?? null],
  );
  if (clash) return { ok: false, problems: ["You already have that carrier."] };
  if (input.id) {
    const row = await tx.one<{ id: string }>(
      "UPDATE insurance_carriers SET name = $2, claims_email = $3 WHERE id = $1 AND active RETURNING id",
      [input.id, name, email || null],
    );
    return row ? { ok: true, id: row.id } : { ok: false, problems: ["That carrier wasn't found."] };
  }
  const row = await tx.one<{ id: string }>(
    "INSERT INTO insurance_carriers (name, claims_email) VALUES ($1, $2) RETURNING id",
    [name, email || null],
  );
  if (row === null) throw new Error("Carrier insert returned nothing.");
  return { ok: true, id: row.id };
}

export async function retireCarrier(tx: TenantTx, id: string): Promise<void> {
  await tx.query("UPDATE insurance_carriers SET active = false WHERE id = $1", [id]);
}

// ---------- Claim details ----------

export type Claim = {
  carrierId: string | null;
  carrierName: string | null;
  /** Where claim documents for this claim go (see getClaim); null when there's no safe address. */
  carrierEmail: string | null;
  claimNumber: string;
  policyNumber: string;
  dateOfLoss: string | null;
  adjusterName: string;
  adjusterEmail: string;
  adjusterPhone: string;
  scopeTotalCents: number | null;
  deductibleCents: number | null;
  depreciationCents: number | null;
  /** Approved supplements on top of the scope. */
  supplementCents: number | null;
};

export async function getClaim(tx: TenantTx, jobId: string): Promise<Claim | null> {
  const r = await tx.one<{
    carrier_id: string | null;
    carrier_name: string | null;
    claims_email: string | null;
    claim_number: string;
    policy_number: string;
    date_of_loss: string | null;
    adjuster_name: string;
    adjuster_email: string;
    adjuster_phone: string;
    scope_total_cents: number | null;
    deductible_cents: number | null;
    depreciation_cents: number | null;
    supplement_cents: number | null;
  }>(
    // Where claim documents go, best first: the address set on this claim, the claim's own adjusters,
    // then the carrier's published documents addresses (the company's own first). Never a new-claim address.
    `SELECT c.carrier_id, COALESCE(d.display_name, k.name) AS carrier_name,
            COALESCE(NULLIF(c.docs_to, ''), NULLIF(c.adjuster_email, ''), NULLIF(c.desk_adjuster_email, ''),
                     d.coc_email, k.documentation_email, k.claims_email, d.documentation_email) AS claims_email,
            c.claim_number, c.policy_number,
            c.date_of_loss::text AS date_of_loss, c.adjuster_name, c.adjuster_email, c.adjuster_phone,
            c.scope_total_cents, c.deductible_cents, c.depreciation_cents, c.supplement_cents
       FROM job_claims c LEFT JOIN insurance_carriers k ON k.id = c.carrier_id
       LEFT JOIN carrier_directory d ON d.id = COALESCE(c.directory_carrier_id, k.directory_id)
      WHERE c.job_id = $1`,
    [jobId],
  );
  if (r === null) return null;
  return {
    carrierId: r.carrier_id,
    carrierName: r.carrier_name,
    carrierEmail: r.claims_email,
    claimNumber: r.claim_number,
    policyNumber: r.policy_number,
    dateOfLoss: r.date_of_loss,
    adjusterName: r.adjuster_name,
    adjusterEmail: r.adjuster_email,
    adjusterPhone: r.adjuster_phone,
    scopeTotalCents: r.scope_total_cents,
    deductibleCents: r.deductible_cents,
    depreciationCents: r.depreciation_cents,
    supplementCents: r.supplement_cents,
  };
}

export type ClaimInput = {
  /** Left out: kept as it is (these are edited in the job's Insurance box). */
  carrierId?: string;
  claimNumber?: string;
  policyNumber?: string;
  dateOfLoss?: string;
  adjusterName?: string;
  adjusterEmail?: string;
  adjusterPhone?: string;
  scopeTotal: string;
  deductible: string;
  depreciation: string;
  /** Approved supplements; blank leaves it empty. */
  supplements?: string;
};

/** Saves the claim details for an insurance job. Returns problems in plain words. */
export async function saveClaim(
  tx: TenantTx,
  jobId: string,
  input: ClaimInput,
  options: { today: string; actorUserId?: string },
): Promise<string[]> {
  const problems: string[] = [];
  const job = await tx.one<{ track: string }>("SELECT track FROM jobs WHERE id = $1", [jobId]);
  if (job === null) return ["That job wasn't found."];
  if (job.track !== "insurance") return ["Claims are only for insurance jobs."];
  // Fields this form doesn't carry keep what the Insurance box saved.
  const now = await getClaim(tx, jobId);
  input = {
    ...input,
    carrierId: input.carrierId ?? now?.carrierId ?? "",
    claimNumber: input.claimNumber ?? now?.claimNumber ?? "",
    policyNumber: input.policyNumber ?? now?.policyNumber ?? "",
    dateOfLoss: input.dateOfLoss ?? now?.dateOfLoss ?? "",
    adjusterName: input.adjusterName ?? now?.adjusterName ?? "",
    adjusterEmail: input.adjusterEmail ?? now?.adjusterEmail ?? "",
    adjusterPhone: input.adjusterPhone ?? now?.adjusterPhone ?? "",
  };
  let carrierId: string | null = null;
  if (input.carrierId) {
    const c = await tx.one<{ id: string }>("SELECT id FROM insurance_carriers WHERE id = $1", [input.carrierId]);
    if (c === null) problems.push("Pick a carrier from your list.");
    else carrierId = c.id;
  }
  const claimNumber = (input.claimNumber ?? "").trim().slice(0, 60);
  const adjusterEmail = (input.adjusterEmail ?? "").trim();
  if (adjusterEmail && !EMAIL.test(adjusterEmail)) problems.push("Check the adjuster's email address.");
  const dateOfLoss = (input.dateOfLoss ?? "").trim();
  if (dateOfLoss && (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfLoss) || dateOfLoss > options.today)) {
    problems.push("The date of loss can't be in the future.");
  }
  const scope = parseMoney(input.scopeTotal);
  const deductible = parseMoney(input.deductible);
  const depreciation = parseMoney(input.depreciation);
  const supplements = parseMoney(input.supplements ?? "");
  if (Number.isNaN(supplements) || (supplements !== null && supplements > 100_000_000)) {
    problems.push("Enter approved supplements like 1,500.00.");
  }
  if (Number.isNaN(scope) || (scope !== null && scope > 100_000_000))
    problems.push("Enter the scope total like 18,450.00.");
  if (Number.isNaN(deductible) || (deductible !== null && deductible > 10_000_000)) {
    problems.push("Enter the deductible like 1,000.00.");
  }
  if (Number.isNaN(depreciation) || (depreciation !== null && depreciation > 100_000_000)) {
    problems.push("Enter the held depreciation like 3,200.00.");
  }
  if (
    scope !== null &&
    depreciation !== null &&
    !Number.isNaN(scope) &&
    depreciation > scope + (supplements !== null && !Number.isNaN(supplements) ? supplements : 0)
  ) {
    problems.push("Held depreciation can't be more than the scope plus supplements.");
  }
  if (problems.length) return problems;
  await tx.query(
    `INSERT INTO job_claims (job_id, carrier_id, claim_number, policy_number, date_of_loss, adjuster_name,
       adjuster_email, adjuster_phone, scope_total_cents, deductible_cents, depreciation_cents, updated_by,
       supplement_cents)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (tenant_id, job_id) DO UPDATE SET
       carrier_id = EXCLUDED.carrier_id, claim_number = EXCLUDED.claim_number, policy_number = EXCLUDED.policy_number,
       date_of_loss = EXCLUDED.date_of_loss, adjuster_name = EXCLUDED.adjuster_name,
       adjuster_email = EXCLUDED.adjuster_email, adjuster_phone = EXCLUDED.adjuster_phone,
       scope_total_cents = EXCLUDED.scope_total_cents, deductible_cents = EXCLUDED.deductible_cents,
       depreciation_cents = EXCLUDED.depreciation_cents, supplement_cents = EXCLUDED.supplement_cents,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [
      jobId,
      carrierId,
      claimNumber,
      (input.policyNumber ?? "").trim().slice(0, 60),
      dateOfLoss || null,
      (input.adjusterName ?? "").trim().slice(0, 80),
      adjusterEmail.slice(0, 320),
      (input.adjusterPhone ?? "").trim().slice(0, 20),
      scope,
      deductible,
      depreciation,
      options.actorUserId ?? null,
      supplements,
    ],
  );
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'claim.saved', 'job', $2, $3)",
    [options.actorUserId ?? null, jobId, JSON.stringify({ claimNumber, scopeCents: scope })],
  );
  return [];
}

// ---------- Certificate of completion ----------

export type Certificate = {
  id: string;
  token: string;
  carrierName: string;
  carrierEmail: string;
  claimNumber: string;
  policyNumber: string;
  dateOfLoss: string | null;
  scopeTotalCents: number;
  completedOn: string;
  homeownerName: string;
  address: string;
  /** `at` is the moment; `on` is that day on the company's own clock (what the certificate shows). */
  homeownerSigned: { name: string; at: string; on: string } | null;
  repSigned: { name: string; title: string; at: string; on: string } | null;
  sentAt: string | null;
};

type CertRow = {
  id: string;
  token: string;
  carrier_name: string;
  carrier_email: string;
  claim_number: string;
  policy_number: string;
  date_of_loss: string | null;
  scope_total_cents: number;
  completed_on: string;
  homeowner_name: string;
  address: string;
  homeowner_signed_name: string | null;
  homeowner_signed_at: Date | null;
  homeowner_signed_on: string | null;
  rep_signed_on: string | null;
  rep_name: string | null;
  rep_title: string | null;
  rep_signed_at: Date | null;
  sent_at: Date | null;
};

const CERT_COLS = `id, token, carrier_name, carrier_email, claim_number, policy_number, date_of_loss::text AS date_of_loss,
  scope_total_cents, completed_on::text AS completed_on, homeowner_name, address, homeowner_signed_name,
  homeowner_signed_at, rep_name, rep_title, rep_signed_at, sent_at,
  (homeowner_signed_at AT TIME ZONE (SELECT time_zone FROM tenant_settings))::date::text AS homeowner_signed_on,
  (rep_signed_at AT TIME ZONE (SELECT time_zone FROM tenant_settings))::date::text AS rep_signed_on`;

const toCert = (r: CertRow): Certificate => ({
  id: r.id,
  token: r.token,
  carrierName: r.carrier_name,
  carrierEmail: r.carrier_email,
  claimNumber: r.claim_number,
  policyNumber: r.policy_number,
  dateOfLoss: r.date_of_loss,
  scopeTotalCents: r.scope_total_cents,
  completedOn: r.completed_on,
  homeownerName: r.homeowner_name,
  address: r.address,
  homeownerSigned: r.homeowner_signed_at
    ? {
        name: r.homeowner_signed_name ?? r.homeowner_name,
        at: new Date(r.homeowner_signed_at).toISOString(),
        on: r.homeowner_signed_on ?? "",
      }
    : null,
  repSigned: r.rep_signed_at
    ? {
        name: r.rep_name ?? "",
        title: r.rep_title ?? "",
        at: new Date(r.rep_signed_at).toISOString(),
        on: r.rep_signed_on ?? "",
      }
    : null,
  sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
});

export async function currentCertificate(tx: TenantTx, jobId: string): Promise<Certificate | null> {
  const r = await tx.one<CertRow>(
    `SELECT ${CERT_COLS} FROM completion_certificates WHERE job_id = $1 AND voided_at IS NULL`,
    [jobId],
  );
  return r ? toCert(r) : null;
}

export async function certificateByToken(
  tx: TenantTx,
  token: string,
): Promise<(Certificate & { jobId: string }) | null> {
  const r = await tx.one<CertRow & { job_id: string }>(
    `SELECT ${CERT_COLS}, job_id FROM completion_certificates WHERE token = $1 AND voided_at IS NULL`,
    [token],
  );
  return r ? { ...toCert(r), jobId: r.job_id } : null;
}

/** What still stops a certificate from being made, in plain words. */
export async function certificateProblems(tx: TenantTx, jobId: string): Promise<string[]> {
  const job = await tx.one<{ track: string; stage: string }>("SELECT track, stage FROM jobs WHERE id = $1", [jobId]);
  if (job === null) return ["That job wasn't found."];
  if (job.track !== "insurance") return ["Certificates of completion are for insurance jobs."];
  const problems: string[] = [];
  if (!["complete", "invoiced", "depreciation_release", "closed"].includes(job.stage)) {
    problems.push("Move the job to Complete first.");
  }
  const claim = await getClaim(tx, jobId);
  if (!claim?.carrierId) problems.push("Pick the insurance carrier.");
  else if (!claim.carrierEmail) {
    problems.push(
      `Add where claim documents go for ${claim.carrierName ?? "the carrier"}: the adjuster's email, or a verified claims documents email.`,
    );
  }
  if (!claim?.claimNumber) problems.push("Enter the claim number.");
  if (claim?.scopeTotalCents == null)
    problems.push("Enter the scope total (the contract price on the insurance scope).");
  return problems;
}

/**
 * Makes the certificate from the claim as it is now. The words, numbers and names are frozen,
 * so signatures always cover exactly what was signed. Replacing an unsent one voids it.
 */
export async function createCertificate(
  tx: TenantTx,
  input: { jobId: string; today: string; actorUserId?: string },
): Promise<{ ok: true; certificate: Certificate } | { ok: false; problems: string[] }> {
  const problems = await certificateProblems(tx, input.jobId);
  if (problems.length) return { ok: false, problems };
  const existing = await currentCertificate(tx, input.jobId);
  if (existing?.sentAt) return { ok: false, problems: ["This certificate was already sent to the carrier."] };
  if (existing) {
    await tx.query("UPDATE completion_certificates SET voided_at = now() WHERE id = $1", [existing.id]);
  }
  const claim = await getClaim(tx, input.jobId);
  const job = await tx.one<{
    customer_name: string;
    street: string;
    city: string;
    state: string;
    zip: string;
    done: string | null;
  }>(
    `SELECT c.name AS customer_name, p.street, p.city, p.state, p.zip,
            (SELECT max(e.at AT TIME ZONE s.time_zone)::date::text FROM stage_events e
              WHERE e.job_id = j.id AND e.to_stage = 'complete') AS done
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
       CROSS JOIN tenant_settings s WHERE j.id = $1`,
    [input.jobId],
  );
  if (job === null || claim === null || claim.scopeTotalCents === null || !claim.carrierEmail || !claim.carrierName) {
    return { ok: false, problems: ["The claim details aren't complete."] };
  }
  const token = randomBytes(32).toString("base64url");
  const row = await tx.one<CertRow>(
    `INSERT INTO completion_certificates (job_id, token, carrier_name, carrier_email, claim_number, policy_number,
       date_of_loss, scope_total_cents, completed_on, homeowner_name, address, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING ${CERT_COLS}`,
    [
      input.jobId,
      token,
      claim.carrierName,
      claim.carrierEmail,
      claim.claimNumber,
      claim.policyNumber,
      claim.dateOfLoss,
      claim.scopeTotalCents,
      job.done ?? input.today,
      job.customer_name,
      `${job.street}, ${job.city}, ${job.state} ${job.zip}`,
      input.actorUserId ?? null,
    ],
  );
  if (row === null) throw new Error("Certificate insert returned nothing.");
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'certificate.created', 'job', $2, $3)",
    [input.actorUserId ?? null, input.jobId, JSON.stringify({ claimNumber: claim.claimNumber })],
  );
  return { ok: true, certificate: toCert(row) };
}

export const SIGNATURE_MAX_BYTES = 102_400;

function isPng(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

/** A drawn signature: a real PNG, not too big, not blank (a blank pad makes a tiny file). */
export function signatureProblem(bytes: Uint8Array): string | null {
  if (!isPng(bytes) || bytes.length > SIGNATURE_MAX_BYTES) return "That signature didn't come through. Try again.";
  if (bytes.length < 600) return "Sign in the box first.";
  return null;
}

/** The homeowner signs, on the rep's device or from their own link. Signing twice is refused. */
export async function signAsHomeowner(
  tx: TenantTx,
  input: { certificateId: string; signature: Uint8Array; typedName: string },
): Promise<string | null> {
  const problem = signatureProblem(input.signature);
  if (problem) return problem;
  const name = input.typedName.trim().replace(/\s+/g, " ").slice(0, 80);
  if (name.length < 2) return "Type your full name under your signature.";
  const row = await tx.one(
    `UPDATE completion_certificates SET homeowner_signature = $2, homeowner_signed_name = $3, homeowner_signed_at = now()
      WHERE id = $1 AND voided_at IS NULL AND homeowner_signed_at IS NULL RETURNING id`,
    [input.certificateId, Buffer.from(input.signature), name],
  );
  return row ? null : "This certificate is already signed.";
}

/** The company rep signs, with their name and title from their account. */
export async function signAsRep(
  tx: TenantTx,
  input: { certificateId: string; signature: Uint8Array; userId: string },
): Promise<string | null> {
  const problem = signatureProblem(input.signature);
  if (problem) return problem;
  const who = await tx.one<{ name: string; title: string | null }>(
    "SELECT u.name, m.title FROM users u JOIN memberships m ON m.user_id = u.id WHERE u.id = $1",
    [input.userId],
  );
  if (who === null) return "Your account wasn't found.";
  const row = await tx.one(
    `UPDATE completion_certificates SET rep_signature = $2, rep_user_id = $3, rep_name = $4, rep_title = $5,
            rep_signed_at = now()
      WHERE id = $1 AND voided_at IS NULL AND rep_signed_at IS NULL RETURNING id`,
    [input.certificateId, Buffer.from(input.signature), input.userId, who.name, who.title ?? ""],
  );
  return row ? null : "The company side is already signed.";
}

export async function certificateSignature(
  tx: TenantTx,
  certificateId: string,
  who: "homeowner" | "rep",
): Promise<Buffer | null> {
  const row = await tx.one<{ sig: Buffer | null }>(
    `SELECT ${who === "homeowner" ? "homeowner_signature" : "rep_signature"} AS sig FROM completion_certificates WHERE id = $1`,
    [certificateId],
  );
  return row?.sig ?? null;
}

/**
 * Sends the signed certificate to the carrier's claims email through the outbox, with the claim
 * number in the subject line. Needs both signatures; goes once.
 */
export async function sendCertificate(
  tx: TenantTx,
  input: { jobId: string; appUrl: string; actorUserId?: string },
): Promise<string | null> {
  const cert = await currentCertificate(tx, input.jobId);
  if (cert === null) return "Make the certificate first.";
  if (!cert.homeownerSigned) return "The homeowner hasn't signed yet.";
  if (!cert.repSigned) return "The company rep hasn't signed yet.";
  if (cert.sentAt) return "It was already sent.";
  const company = await tx.one<{ company_name: string }>("SELECT company_name FROM tenant_settings");
  const link = `${input.appUrl.replace(/\/$/, "")}/coc/${cert.token}`;
  const subject = `Claim ${cert.claimNumber} - Certificate of Completion - ${cert.homeownerName}`;
  const body = [
    `Claim number: ${cert.claimNumber}`,
    cert.policyNumber ? `Policy number: ${cert.policyNumber}` : null,
    `Insured: ${cert.homeownerName}`,
    `Property: ${cert.address}`,
    cert.dateOfLoss ? `Date of loss: ${cert.dateOfLoss}` : null,
    `Work completed: ${cert.completedOn}`,
    `Total contract price per the insurance scope: ${money(cert.scopeTotalCents)}`,
    "",
    `Attached is the certificate of completion, signed by the insured and by ${company?.company_name ?? "our company"}.`,
    `View or print it here: ${link}`,
    "",
    `Thank you,`,
    `${cert.repSigned.name}${cert.repSigned.title ? `, ${cert.repSigned.title}` : ""}`,
    company?.company_name ?? "",
  ]
    .filter((l): l is string => l !== null)
    .join("\n");
  const rules = await getSendRules(tx);
  await tx.query(
    `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason)
     VALUES ($1, 'carrier_completion', 'email', $2, $3, $4, $5, $6, '')`,
    [
      input.jobId,
      `${cert.carrierName} claims`,
      cert.carrierEmail,
      subject,
      body,
      rules.carrier_completion === "approve" ? "waiting_approval" : "ready",
    ],
  );
  await tx.query("UPDATE completion_certificates SET sent_at = now() WHERE id = $1", [cert.id]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'certificate.sent', 'job', $2, $3)",
    [input.actorUserId ?? null, input.jobId, JSON.stringify({ to: cert.carrierEmail, claimNumber: cert.claimNumber })],
  );
  return null;
}
