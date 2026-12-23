import { claimDesk } from "./claim-desk.js";
import { getProfile } from "./profile.js";
import type { TenantTx } from "./tenant-db.js";

/** What a claim email is about; the subject reads "Claim #123 — Pat Rivera — Certificate of Completion". */
export const CLAIM_DOCS = {
  inspection_report: "Inspection Report",
  estimate: "Roofing Estimate",
  supplement: "Supplemental Estimate",
  photos: "Damage Photos",
  material_invoices: "Material Invoices",
  certificate: "Certificate of Completion",
  final_invoice: "Final Invoice",
  proof_of_completion: "Proof of Completion",
  depreciation: "Request for Recoverable Depreciation",
  follow_up: "Claim Follow-Up",
} as const;
export type ClaimDoc = keyof typeof CLAIM_DOCS;

/** A place a claim email may go, with why it's allowed. New-claim addresses are never offered. */
export type ClaimRecipient = { address: string; label: string; needsConfirm: boolean };

/** Safe destinations for a claim email, the claim's own first. */
export async function claimRecipients(tx: TenantTx, jobId: string, doc: ClaimDoc): Promise<ClaimRecipient[]> {
  const desk = await claimDesk(tx, jobId);
  if (!desk) return [];
  const out: ClaimRecipient[] = [];
  const add = (address: string | null | undefined, label: string, needsConfirm = false) => {
    const a = (address ?? "").trim().toLowerCase();
    if (a && !out.some((r) => r.address === a)) out.push({ address: a, label, needsConfirm });
  };
  add(desk.docsTo, "Documents address set on this claim");
  add(desk.fieldAdjuster.email, `Field adjuster${desk.fieldAdjuster.name ? ` (${desk.fieldAdjuster.name})` : ""}`);
  add(desk.deskAdjuster.email, `Desk adjuster${desk.deskAdjuster.name ? ` (${desk.deskAdjuster.name})` : ""}`);
  const c = desk.carrier;
  if (c) {
    if (doc === "certificate") add(c.cocEmail, `${c.name} certificates of completion`);
    if (doc === "supplement") add(c.supplementEmail, `${c.name} supplements`);
    add(c.documentationEmail, `${c.name} claim documents`);
    // An "existing claim" address is published for correspondence; it isn't confirmed for every document.
    add(c.existingClaimEmail, `${c.name} existing claims (confirm it takes this document)`, true);
  }
  return out;
}

/** The email for a claim: subject, body with the job's details, and the company's signature. */
export async function draftClaimEmail(
  tx: TenantTx,
  input: { jobId: string; doc: ClaimDoc; note: string; appUrl: string; senderName: string },
): Promise<{ subject: string; body: string; attachments: string[] } | null> {
  const desk = await claimDesk(tx, input.jobId);
  const job = await tx.one<{ customer: string; street: string; city: string; state: string; zip: string }>(
    `SELECT c.name AS customer, p.street, p.city, p.state, p.zip
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id WHERE j.id = $1`,
    [input.jobId],
  );
  if (!desk || !job) return null;
  const company = await getProfile(tx);
  const app = input.appUrl.replace(/\/$/, "");
  const attachments: string[] = [];
  const invoice = await tx.one<{ token: string; invoice_number: number }>(
    "SELECT token, invoice_number FROM job_invoices WHERE job_id = $1 AND voided_at IS NULL LIMIT 1",
    [input.jobId],
  );
  const cert = await tx.one<{ token: string }>(
    "SELECT token FROM completion_certificates WHERE job_id = $1 AND voided_at IS NULL ORDER BY created_at DESC LIMIT 1",
    [input.jobId],
  );
  if ((input.doc === "certificate" || input.doc === "proof_of_completion" || input.doc === "depreciation") && cert) {
    attachments.push(`Certificate of completion: ${app}/coc/${cert.token}`);
  }
  if ((input.doc === "final_invoice" || input.doc === "depreciation") && invoice) {
    attachments.push(`Invoice #${invoice.invoice_number}: ${app}/invoice/${invoice.token}`);
  }
  const subject = `Claim #${desk.claimNumber || "[claim number]"} — ${job.customer} — ${CLAIM_DOCS[input.doc]}`;
  const lines = [
    desk.claimNumber ? `Claim number: ${desk.claimNumber}` : null,
    desk.policyNumber ? `Policy number: ${desk.policyNumber}` : null,
    `Insured: ${job.customer}`,
    `Property: ${job.street}, ${job.city}, ${job.state} ${job.zip}`,
    desk.dateOfLoss ? `Date of loss: ${desk.dateOfLoss}` : null,
    "",
    input.note.trim() || `Please find the ${CLAIM_DOCS[input.doc].toLowerCase()} for this claim.`,
    attachments.length ? "" : null,
    ...attachments,
    "",
    "Thank you,",
    input.senderName,
    company.companyName,
    [company.phone, company.email].filter(Boolean).join(" · ") || null,
  ];
  return { subject, body: lines.filter((l): l is string => l !== null).join("\n"), attachments };
}

/**
 * Puts a claim email in the Outbox, waiting for approval. Only goes to an address offered by claimRecipients;
 * an "existing claim" address needs the sender to confirm it accepts this document.
 */
export async function queueClaimEmail(
  tx: TenantTx,
  input: {
    jobId: string;
    doc: string;
    to: string;
    note: string;
    confirmed: boolean;
    appUrl: string;
    senderName: string;
    actorUserId: string;
  },
): Promise<string[]> {
  if (!Object.hasOwn(CLAIM_DOCS, input.doc)) return ["Pick what you're sending."];
  const doc = input.doc as ClaimDoc;
  const allowed = await claimRecipients(tx, input.jobId, doc);
  const to = allowed.find((r) => r.address === input.to.trim().toLowerCase());
  if (!to)
    return ["Pick one of the verified addresses. Claim documents never go to unverified or new-claim addresses."];
  if (to.needsConfirm && !input.confirmed) return [`Confirm that ${to.address} accepts this document before sending.`];
  const draft = await draftClaimEmail(tx, {
    jobId: input.jobId,
    doc,
    note: input.note.slice(0, 4000),
    appUrl: input.appUrl,
    senderName: input.senderName,
  });
  if (!draft) return ["That job wasn't found."];
  await tx.query(
    `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason)
     VALUES ($1, 'claim_correspondence', 'email', $2, $3, $4, $5, 'waiting_approval', '')`,
    [input.jobId, to.label.slice(0, 120), to.address, draft.subject, draft.body],
  );
  await tx.query(
    `INSERT INTO claim_communications (job_id, kind, with_whom, outcome, notes, created_by)
     VALUES ($1, 'email', $2, NULL, $3, $4)`,
    [input.jobId, to.address, `${CLAIM_DOCS[doc]} prepared; waiting for approval in the Outbox.`, input.actorUserId],
  );
  return [];
}
