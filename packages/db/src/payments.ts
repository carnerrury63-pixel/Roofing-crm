import type { TenantTx } from "./tenant-db.js";

export const PAYMENT_KINDS = {
  deposit: "Deposit",
  progress: "Progress payment",
  final: "Final payment",
  insurance: "Insurance check",
  deductible: "Deductible",
  other: "Other",
  refund: "Refund",
} as const;
export const PAYMENT_METHODS = {
  check: "Check",
  cash: "Cash",
  card: "Card",
  ach: "Bank transfer (ACH)",
  financing: "Financing funded",
  insurance_check: "Insurance check",
  other: "Other",
} as const;
export type PaymentKind = keyof typeof PAYMENT_KINDS;
export type PaymentMethod = keyof typeof PAYMENT_METHODS;

export type JobPayment = {
  id: string;
  kind: PaymentKind;
  method: PaymentMethod;
  amountCents: number;
  receivedOn: string;
  reference: string;
  recordedByName: string | null;
  voided: boolean;
};

export async function listPayments(tx: TenantTx, jobId: string): Promise<JobPayment[]> {
  const rows = await tx.query<{
    id: string;
    kind: PaymentKind;
    method: PaymentMethod;
    amount_cents: number;
    received_on: string;
    reference: string;
    name: string | null;
    voided: boolean;
  }>(
    `SELECT p.id, p.kind, p.method, p.amount_cents, to_char(p.received_on, 'YYYY-MM-DD') AS received_on, p.reference,
            u.name, p.voided_at IS NOT NULL AS voided
       FROM job_payments p LEFT JOIN users u ON u.id = p.recorded_by
      WHERE p.job_id = $1 ORDER BY p.received_on, p.created_at`,
    [jobId],
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    method: r.method,
    amountCents: r.amount_cents,
    receivedOn: r.received_on,
    reference: r.reference,
    recordedByName: r.name,
    voided: r.voided,
  }));
}

/** Keeps the job's verified deposit equal to the deposits on file (voided ones don't count). */
async function syncDeposit(tx: TenantTx, jobId: string): Promise<void> {
  await tx.query(
    `UPDATE jobs SET deposit_verified_cents = COALESCE((SELECT sum(amount_cents) FROM job_payments
       WHERE job_id = $1 AND kind = 'deposit' AND voided_at IS NULL), 0), updated_at = now() WHERE id = $1`,
    [jobId],
  );
}

export type PaymentInput = {
  jobId: string;
  kind: string;
  method: string;
  amount: string;
  receivedOn: string;
  reference: string;
};

/** Records money received on a job. Amounts are typed like "7,186.00". */
export async function recordPayment(
  tx: TenantTx,
  input: PaymentInput,
  options: {
    today: string;
    actorUserId?: string;
    mayRefund?: boolean;
    allowOverpay?: boolean;
    /** The company's rule: an overpayment can be confirmed (default) or is never taken. */
    overpayment?: "confirm" | "block";
  },
): Promise<string[]> {
  const problems: string[] = [];
  if (!(input.kind in PAYMENT_KINDS)) problems.push("Pick what the payment is for.");
  if (!(input.method in PAYMENT_METHODS)) problems.push("Pick how it was paid.");
  const text = input.amount.replace(/[$,\s]/g, "");
  const cents = /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : NaN;
  if (!(cents > 0 && cents <= 100_000_000)) problems.push("Enter the amount, like 7,186.00.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.receivedOn) || input.receivedOn > options.today) {
    problems.push("Pick the day it was received (not in the future).");
  }
  const refund = input.kind === "refund";
  const reference = input.reference.trim().slice(0, 80);
  if (refund && !options.mayRefund) problems.push("Your company doesn't let your role record refunds.");
  if (refund && reference.length < 3) problems.push("Say why the money went back (the reference box).");
  if (problems.length > 0) return problems;
  // Locking the job makes a double tap wait for the first save, so the checks below see it.
  const job = await tx.one<{ price_cents: number | null }>("SELECT price_cents FROM jobs WHERE id = $1 FOR UPDATE", [
    input.jobId,
  ]);
  if (job === null) return ["That job wasn't found."];
  const signed = refund ? -cents : cents;
  const twin = await tx.one(
    `SELECT 1 FROM job_payments WHERE job_id = $1 AND kind = $2 AND method = $3 AND amount_cents = $4
        AND received_on = $5 AND reference = $6 AND voided_at IS NULL AND created_at > now() - interval '2 minutes'`,
    [input.jobId, input.kind, input.method, signed, input.receivedOn, reference],
  );
  if (twin)
    return ["That exact payment was just recorded. If it's a second payment, add its check or reference number."];
  const net = Number(
    (
      await tx.one<{ s: string }>(
        "SELECT COALESCE(sum(amount_cents), 0)::text AS s FROM job_payments WHERE job_id = $1 AND voided_at IS NULL",
        [input.jobId],
      )
    )?.s ?? 0,
  );
  if (refund && cents > net) return [`A refund can't be more than the ${money(net)} received so far.`];
  if (!refund && job.price_cents !== null && net + cents > job.price_cents && options.overpayment === "block") {
    return [
      `That's ${money(net + cents - job.price_cents)} more than the ${money(Math.max(0, job.price_cents - net))} still owed. Your company doesn't take overpayments; record only what's owed.`,
    ];
  }
  if (!refund && job.price_cents !== null && net + cents > job.price_cents && !options.allowOverpay) {
    const owed = Math.max(0, job.price_cents - net);
    return [
      `That's ${money(net + cents - job.price_cents)} more than the ${money(owed)} still owed. If the homeowner really paid more, tick "They paid more than owed" and save again.`,
    ];
  }
  await tx.query(
    `INSERT INTO job_payments (job_id, kind, method, amount_cents, received_on, reference, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [input.jobId, input.kind, input.method, signed, input.receivedOn, reference, options.actorUserId ?? null],
  );
  if (refund || (job.price_cents !== null && net + cents > job.price_cents)) {
    await tx.query(
      "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, 'job', $3, $4)",
      [
        options.actorUserId ?? null,
        refund ? "payment.refund" : "payment.overpaid",
        input.jobId,
        JSON.stringify({ amountCents: signed, reference, paidBefore: net, priceCents: job.price_cents }),
      ],
    );
  }
  await syncDeposit(tx, input.jobId);
  return [];
}

/** Voids a payment entered by mistake. It stays in the history, crossed out. */
export async function voidPayment(
  tx: TenantTx,
  input: { jobId: string; paymentId: string; actorUserId: string },
): Promise<void> {
  await tx.query(
    "UPDATE job_payments SET voided_at = now(), voided_by = $3 WHERE id = $1 AND job_id = $2 AND voided_at IS NULL",
    [input.paymentId, input.jobId, input.actorUserId],
  );
  await syncDeposit(tx, input.jobId);
}

function money(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}
