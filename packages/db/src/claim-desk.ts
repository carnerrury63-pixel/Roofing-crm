import { carrierCard, companyCarrierFor, normalizePhone, type CarrierCard } from "./carrier-directory.js";
import type { TenantTx } from "./tenant-db.js";

export const CLAIM_STATUSES = {
  open: "Open",
  filed: "Claim filed",
  inspection_set: "Inspection set",
  inspected: "Inspected",
  approved: "Approved",
  partial: "Partly approved",
  denied: "Denied",
  supplement: "Supplement in",
  appraisal: "Appraisal",
  closed: "Closed",
} as const;
export type ClaimStatus = keyof typeof CLAIM_STATUSES;

export const CAUSES_OF_LOSS = {
  hail: "Hail",
  wind: "Wind",
  hail_wind: "Hail and wind",
  tree: "Fallen tree",
  fire: "Fire",
  water: "Water",
  other: "Other",
} as const;

export const COMMUNICATION_KINDS = {
  dialer_opened: "Phone dialer opened",
  call_carrier: "Call with the carrier",
  call_adjuster: "Call with the adjuster",
  email: "Email",
  note: "Note",
  claim_update: "Claim update",
  docs_requested: "Documents requested",
  appointment: "Adjuster appointment",
  supplement: "Supplement",
  follow_up: "Follow-up",
  payment: "Payment update",
} as const;
export type CommunicationKind = keyof typeof COMMUNICATION_KINDS;

export const CALL_OUTCOMES = {
  reached: "Talked to someone",
  voicemail: "Left a voicemail",
  no_answer: "No answer",
  wrong_number: "Wrong number",
  sent: "Sent",
  received: "Received",
} as const;

export type ClaimDesk = {
  carrier: CarrierCard | null;
  claimNumber: string;
  policyNumber: string;
  dateOfLoss: string | null;
  causeOfLoss: string;
  underwriter: string;
  fieldAdjuster: { name: string; phone: string; email: string };
  deskAdjuster: { name: string; phone: string; email: string };
  supplementContact: string;
  docsTo: string;
  assignedUserId: string | null;
  assignedName: string | null;
  adjusterMeetingOn: string | null;
  status: ClaimStatus;
  notes: string;
  nextFollowUp: string | null;
  log: {
    id: string;
    kind: CommunicationKind;
    withWhom: string | null;
    outcome: string | null;
    notes: string | null;
    followUpOn: string | null;
    by: string | null;
    at: string;
  }[];
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function insuranceJob(tx: TenantTx, jobId: string): Promise<string | null> {
  if (!UUID.test(jobId)) return "That job wasn't found.";
  const job = await tx.one<{ track: string }>("SELECT track FROM jobs WHERE id = $1", [jobId]);
  if (!job) return "That job wasn't found.";
  return job.track === "insurance" ? null : "Claims are only for insurance jobs.";
}

/** Everything in the job's Insurance box. */
export async function claimDesk(tx: TenantTx, jobId: string): Promise<ClaimDesk | null> {
  const r = await tx.one<{
    carrier_id: string | null;
    directory_carrier_id: string | null;
    claim_number: string;
    policy_number: string;
    date_of_loss: string | null;
    cause_of_loss: string;
    underwriter: string;
    adjuster_name: string;
    adjuster_phone: string;
    adjuster_email: string;
    desk_adjuster_name: string;
    desk_adjuster_phone: string;
    desk_adjuster_email: string;
    supplement_contact: string;
    docs_to: string;
    assigned_user_id: string | null;
    assigned_name: string | null;
    adjuster_meeting_on: string | null;
    status: ClaimStatus;
    notes: string;
    next_follow_up: string | null;
  }>(
    `SELECT c.carrier_id, c.directory_carrier_id, c.claim_number, c.policy_number, c.date_of_loss::text AS date_of_loss,
            c.cause_of_loss, c.underwriter, c.adjuster_name, c.adjuster_phone, c.adjuster_email, c.desk_adjuster_name,
            c.desk_adjuster_phone, c.desk_adjuster_email, c.supplement_contact, c.docs_to, c.assigned_user_id,
            u.name AS assigned_name, c.adjuster_meeting_on::text AS adjuster_meeting_on, c.status, c.notes,
            c.next_follow_up::text AS next_follow_up
       FROM job_claims c LEFT JOIN users u ON u.id = c.assigned_user_id WHERE c.job_id = $1`,
    [jobId],
  );
  const log = await tx.query<{
    id: string;
    kind: CommunicationKind;
    with_whom: string | null;
    outcome: string | null;
    notes: string | null;
    follow_up_on: string | null;
    by: string | null;
    at: string;
  }>(
    `SELECT m.id, m.kind, m.with_whom, m.outcome, m.notes, m.follow_up_on::text AS follow_up_on, u.name AS by,
            to_char(m.created_at AT TIME ZONE s.time_zone, 'Mon DD, FMHH12:MI am') AS at
       FROM claim_communications m CROSS JOIN tenant_settings s LEFT JOIN users u ON u.id = m.created_by
      WHERE m.job_id = $1 ORDER BY m.created_at DESC LIMIT 200`,
    [jobId],
  );
  const carrier = r
    ? await carrierCard(tx, { companyCarrierId: r.carrier_id, directoryId: r.directory_carrier_id })
    : null;
  return {
    carrier,
    claimNumber: r?.claim_number ?? "",
    policyNumber: r?.policy_number ?? "",
    dateOfLoss: r?.date_of_loss ?? null,
    causeOfLoss: r?.cause_of_loss ?? "",
    underwriter: r?.underwriter ?? "",
    fieldAdjuster: { name: r?.adjuster_name ?? "", phone: r?.adjuster_phone ?? "", email: r?.adjuster_email ?? "" },
    deskAdjuster: {
      name: r?.desk_adjuster_name ?? "",
      phone: r?.desk_adjuster_phone ?? "",
      email: r?.desk_adjuster_email ?? "",
    },
    supplementContact: r?.supplement_contact ?? "",
    docsTo: r?.docs_to ?? "",
    assignedUserId: r?.assigned_user_id ?? null,
    assignedName: r?.assigned_name ?? null,
    adjusterMeetingOn: r?.adjuster_meeting_on ?? null,
    status: r?.status ?? "open",
    notes: r?.notes ?? "",
    nextFollowUp: r?.next_follow_up ?? null,
    log: log.map((l) => ({
      id: l.id,
      kind: l.kind,
      withWhom: l.with_whom,
      outcome: l.outcome,
      notes: l.notes,
      followUpOn: l.follow_up_on,
      by: l.by,
      at: l.at,
    })),
  };
}

async function ensureClaimRow(tx: TenantTx, jobId: string): Promise<void> {
  await tx.query("INSERT INTO job_claims (job_id) VALUES ($1) ON CONFLICT (tenant_id, job_id) DO NOTHING", [jobId]);
}

/** Sets the claim's carrier: a directory carrier (the company's own row is made for it) or a local one. */
export async function setClaimCarrier(
  tx: TenantTx,
  jobId: string,
  ref: { directoryId?: string; companyCarrierId?: string },
  actorUserId: string,
): Promise<string | null> {
  const bad = await insuranceJob(tx, jobId);
  if (bad) return bad;
  let companyId: string | null = null;
  let directoryId: string | null = null;
  if (ref.directoryId) {
    companyId = await companyCarrierFor(tx, ref.directoryId);
    if (!companyId) return "That carrier wasn't found.";
    directoryId = ref.directoryId;
  } else if (ref.companyCarrierId && UUID.test(ref.companyCarrierId)) {
    const row = await tx.one<{ id: string; directory_id: string | null }>(
      "SELECT id, directory_id FROM insurance_carriers WHERE id = $1 AND active",
      [ref.companyCarrierId],
    );
    if (!row) return "That carrier wasn't found.";
    companyId = row.id;
    directoryId = row.directory_id;
  }
  await ensureClaimRow(tx, jobId);
  await tx.query(
    "UPDATE job_claims SET carrier_id = $2, directory_carrier_id = $3, updated_by = $4, updated_at = now() WHERE job_id = $1",
    [jobId, companyId, directoryId, actorUserId],
  );
  return null;
}

export type ClaimDetailsInput = {
  claimNumber: string;
  policyNumber: string;
  dateOfLoss: string;
  causeOfLoss: string;
  underwriter: string;
  fieldName: string;
  fieldPhone: string;
  fieldEmail: string;
  deskName: string;
  deskPhone: string;
  deskEmail: string;
  supplementContact: string;
  docsTo: string;
  assignedUserId: string;
  adjusterMeetingOn: string;
  status: string;
  notes: string;
  nextFollowUp: string;
};

/** Saves the claim's own details. Job-specific adjusters always win over the carrier's general contacts. */
export async function saveClaimDetails(
  tx: TenantTx,
  jobId: string,
  input: ClaimDetailsInput,
  options: { today: string; actorUserId: string },
): Promise<string[]> {
  const bad = await insuranceJob(tx, jobId);
  if (bad) return [bad];
  const problems: string[] = [];
  const phone = (raw: string, who: string) => {
    if (!raw.trim()) return "";
    const p = normalizePhone(raw);
    if (!p) problems.push(`Enter the ${who} phone like 615-555-1234.`);
    return p ?? "";
  };
  const email = (raw: string, who: string) => {
    const e = raw.trim().toLowerCase();
    if (e && (!EMAIL.test(e) || e.length > 320)) problems.push(`Check the ${who} email address.`);
    return e;
  };
  const date = (raw: string, label: string, notFuture = false) => {
    const d = raw.trim();
    if (!d) return null;
    if (!DATE.test(d)) problems.push(`Pick the ${label}.`);
    else if (notFuture && d > options.today) problems.push(`The ${label} can't be in the future.`);
    return d;
  };
  const fieldPhone = phone(input.fieldPhone, "field adjuster's");
  const deskPhone = phone(input.deskPhone, "desk adjuster's");
  const fieldEmail = email(input.fieldEmail, "field adjuster's");
  const deskEmail = email(input.deskEmail, "desk adjuster's");
  const docsTo = email(input.docsTo, "documents");
  const loss = date(input.dateOfLoss, "date of loss", true);
  const meeting = date(input.adjusterMeetingOn, "adjuster appointment date");
  const follow = date(input.nextFollowUp, "follow-up date");
  const status = Object.hasOwn(CLAIM_STATUSES, input.status) ? input.status : "open";
  const cause = Object.hasOwn(CAUSES_OF_LOSS, input.causeOfLoss) ? input.causeOfLoss : "";
  let assigned: string | null = null;
  if (input.assignedUserId && UUID.test(input.assignedUserId)) {
    const m = await tx.one("SELECT 1 FROM memberships WHERE user_id = $1 AND role <> 'crew'", [input.assignedUserId]);
    if (!m) problems.push("Pick someone on your team.");
    else assigned = input.assignedUserId;
  }
  if (problems.length) return problems;
  await ensureClaimRow(tx, jobId);
  await tx.query(
    `UPDATE job_claims SET claim_number = $2, policy_number = $3, date_of_loss = $4, cause_of_loss = $5,
            underwriter = $6, adjuster_name = $7, adjuster_phone = $8, adjuster_email = $9,
            desk_adjuster_name = $10, desk_adjuster_phone = $11, desk_adjuster_email = $12,
            supplement_contact = $13, docs_to = $14, assigned_user_id = $15, adjuster_meeting_on = $16,
            status = $17, notes = $18, next_follow_up = $19, updated_by = $20, updated_at = now()
      WHERE job_id = $1`,
    [
      jobId,
      input.claimNumber.trim().slice(0, 60),
      input.policyNumber.trim().slice(0, 60),
      loss,
      cause,
      input.underwriter.trim().slice(0, 120),
      input.fieldName.trim().slice(0, 80),
      fieldPhone,
      fieldEmail,
      input.deskName.trim().slice(0, 80),
      deskPhone,
      deskEmail,
      input.supplementContact.trim().slice(0, 200),
      docsTo,
      assigned,
      meeting,
      status,
      input.notes.trim().slice(0, 4000),
      follow,
      options.actorUserId,
    ],
  );
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'claim.details_saved', 'job', $2, $3)",
    [options.actorUserId, jobId, JSON.stringify({ status })],
  );
  return [];
}

/** Adds to the claim's communication log; a follow-up date there also becomes the claim's next follow-up. */
export async function logCommunication(
  tx: TenantTx,
  input: {
    jobId: string;
    kind: string;
    withWhom?: string;
    outcome?: string;
    notes?: string;
    followUpOn?: string;
    userId: string;
  },
  options: { today: string },
): Promise<string[]> {
  const bad = await insuranceJob(tx, input.jobId);
  if (bad) return [bad];
  if (!Object.hasOwn(COMMUNICATION_KINDS, input.kind)) return ["Pick what happened."];
  const outcome = input.outcome && Object.hasOwn(CALL_OUTCOMES, input.outcome) ? input.outcome : null;
  // Tapping a number only opens the dialer; it never counts as a call that happened.
  if (input.kind === "dialer_opened" && outcome)
    return ["A dialer opening can't have an outcome; log the call instead."];
  const follow = (input.followUpOn ?? "").trim();
  if (follow && (!DATE.test(follow) || follow < options.today)) return ["Pick a follow-up date from today on."];
  const notes = (input.notes ?? "").trim().slice(0, 4000) || null;
  if (input.kind !== "dialer_opened" && !notes && !outcome && !follow) {
    return ["Add a note, an outcome, or a follow-up date."];
  }
  // A double tap on "Call" logs one dialer opening, not two.
  if (input.kind === "dialer_opened") {
    const recent = await tx.one(
      `SELECT 1 FROM claim_communications WHERE job_id = $1 AND kind = 'dialer_opened' AND created_by = $2
          AND coalesce(with_whom, '') = $3 AND created_at > now() - interval '30 seconds'`,
      [input.jobId, input.userId, (input.withWhom ?? "").slice(0, 120)],
    );
    if (recent) return [];
  }
  await tx.query(
    `INSERT INTO claim_communications (job_id, kind, with_whom, outcome, notes, follow_up_on, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.jobId,
      input.kind,
      (input.withWhom ?? "").trim().slice(0, 120) || null,
      outcome,
      notes,
      follow || null,
      input.userId,
    ],
  );
  if (follow) {
    await ensureClaimRow(tx, input.jobId);
    await tx.query("UPDATE job_claims SET next_follow_up = $2 WHERE job_id = $1", [input.jobId, follow]);
  }
  return [];
}
