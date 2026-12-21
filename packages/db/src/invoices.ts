import { randomBytes } from "node:crypto";
import { getSendRules } from "./catalog.js";
import { PAYMENT_KINDS, type PaymentKind } from "./payments.js";
import type { TenantTx } from "./tenant-db.js";

export type Invoice = {
  id: string;
  number: number;
  token: string;
  amountCents: number;
  issuedOn: string;
};

function money(cents: number): string {
  return (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** The live (not voided) invoice for a job, if there is one. */
export async function currentInvoice(tx: TenantTx, jobId: string): Promise<Invoice | null> {
  const row = await tx.one<{
    id: string;
    invoice_number: number;
    token: string;
    amount_cents: number;
    issued_on: string;
  }>(
    `SELECT id, invoice_number, token, amount_cents, issued_on::text AS issued_on
       FROM job_invoices WHERE job_id = $1 AND voided_at IS NULL`,
    [jobId],
  );
  return row
    ? {
        id: row.id,
        number: row.invoice_number,
        token: row.token,
        amountCents: row.amount_cents,
        issuedOn: row.issued_on,
      }
    : null;
}

/** Money received on the job, voided payments left out. */
export async function paidCents(tx: TenantTx, jobId: string): Promise<number> {
  const row = await tx.one<{ paid: string }>(
    "SELECT COALESCE(sum(amount_cents), 0)::text AS paid FROM job_payments WHERE job_id = $1 AND voided_at IS NULL",
    [jobId],
  );
  return Number(row?.paid ?? 0);
}

/**
 * Runs when a job moves to Invoiced: makes the final invoice and queues the message to the
 * homeowner with its link. Safe to call twice: an existing invoice is kept.
 */
export async function afterInvoiced(
  tx: TenantTx,
  input: { jobId: string; today: string; appUrl: string; actorUserId?: string },
): Promise<Invoice> {
  const existing = await currentInvoice(tx, input.jobId);
  if (existing !== null) return existing;
  const job = await tx.one<{
    price_cents: number | null;
    job_number: number | null;
    customer_name: string;
    customer_email: string | null;
    customer_phone: string | null;
    company_name: string;
  }>(
    `SELECT j.price_cents, j.job_number, c.name AS customer_name, c.email AS customer_email,
            c.phone AS customer_phone, t.company_name
       FROM jobs j JOIN customers c ON c.id = j.customer_id CROSS JOIN tenant_settings t WHERE j.id = $1`,
    [input.jobId],
  );
  if (job === null) throw new Error("That job wasn't found.");
  if (job.price_cents === null) throw new Error("The job has no contract price to invoice.");
  const counter = await tx.one<{ n: string }>("SELECT app.next_counter('invoice_number', 1001) AS n");
  if (counter === null) throw new Error("Invoice number allocation returned nothing.");
  const token = randomBytes(32).toString("base64url");
  const row = await tx.one<{ id: string }>(
    `INSERT INTO job_invoices (job_id, invoice_number, token, amount_cents, issued_on, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.jobId, Number(counter.n), token, job.price_cents, input.today, input.actorUserId ?? null],
  );
  if (row === null) throw new Error("Invoice insert returned nothing.");

  const paid = await paidCents(tx, input.jobId);
  const due = Math.max(0, job.price_cents - paid);
  const link = `${input.appUrl.replace(/\/$/, "")}/invoice/${token}`;
  const first = job.customer_name.split(" ")[0] ?? job.customer_name;
  const body = [
    `Hi ${first}, your new roof is finished. Thank you for choosing ${job.company_name}!`,
    "",
    `Contract total: ${money(job.price_cents)}`,
    `Paid so far: ${money(paid)}`,
    `Balance due: ${money(due)}`,
    "",
    `Your invoice: ${link}`,
  ].join("\n");
  const to = job.customer_email ?? job.customer_phone;
  const rules = await getSendRules(tx);
  const missing = to ? null : "Add the homeowner's email or mobile number to send this.";
  const status = missing ? "needs_setup" : rules.homeowner_invoice === "approve" ? "waiting_approval" : "ready";
  await tx.query(
    `INSERT INTO outbox (job_id, kind, channel, to_name, to_address, subject, body, status, reason)
     VALUES ($1, 'homeowner_invoice', $2, $3, $4, $5, $6, $7, $8)`,
    [
      input.jobId,
      job.customer_email ? "email" : "sms",
      job.customer_name,
      to,
      `Invoice ${counter.n} · ${job.company_name}`,
      body,
      status,
      missing ?? "",
    ],
  );
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'invoice.created', 'job', $2, $3)",
    [
      input.actorUserId ?? null,
      input.jobId,
      JSON.stringify({ number: Number(counter.n), amountCents: job.price_cents }),
    ],
  );
  return { id: row.id, number: Number(counter.n), token, amountCents: job.price_cents, issuedOn: input.today };
}

export type InvoiceView = {
  number: number;
  issuedOn: string;
  amountCents: number;
  paidCents: number;
  balanceCents: number;
  jobNumber: number | null;
  customerName: string;
  address: string;
  optionLabel: string | null;
  payments: { receivedOn: string; kind: string; amountCents: number }[];
  company: { name: string; phone: string; email: string; website: string; licenses: string };
};

/** The homeowner's invoice page: the invoice plus live payments. No costs, no notes. */
export async function invoiceView(tx: TenantTx, token: string): Promise<InvoiceView | null> {
  const row = await tx.one<{
    job_id: string;
    invoice_number: number;
    issued_on: string;
    amount_cents: number;
    job_number: number | null;
    customer_name: string;
    street: string;
    city: string;
    state: string;
    zip: string;
    option_label: string | null;
    company_name: string;
    profile: Record<string, unknown> | null;
  }>(
    `SELECT i.job_id, i.invoice_number, i.issued_on::text AS issued_on, i.amount_cents, j.job_number,
            c.name AS customer_name, p.street, p.city, p.state, p.zip,
            (SELECT o.label FROM shingle_options o WHERE o.key = j.selected_option_key) AS option_label,
            t.company_name, t.profile
       FROM job_invoices i JOIN jobs j ON j.id = i.job_id JOIN customers c ON c.id = j.customer_id
       JOIN properties p ON p.id = j.property_id CROSS JOIN tenant_settings t
      WHERE i.token = $1 AND i.voided_at IS NULL`,
    [token],
  );
  if (row === null) return null;
  const payments = await tx.query<{ received_on: string; kind: PaymentKind; amount_cents: number }>(
    `SELECT received_on::text AS received_on, kind, amount_cents FROM job_payments
      WHERE job_id = $1 AND voided_at IS NULL ORDER BY received_on, created_at`,
    [row.job_id],
  );
  const paid = payments.reduce((s, p) => s + p.amount_cents, 0);
  const text = (k: string) => (typeof row.profile?.[k] === "string" ? (row.profile[k] as string) : "");
  return {
    number: row.invoice_number,
    issuedOn: row.issued_on,
    amountCents: row.amount_cents,
    paidCents: paid,
    balanceCents: Math.max(0, row.amount_cents - paid),
    jobNumber: row.job_number,
    customerName: row.customer_name,
    address: `${row.street}, ${row.city}, ${row.state} ${row.zip}`,
    optionLabel: row.option_label,
    payments: payments.map((p) => ({
      receivedOn: p.received_on,
      kind: PAYMENT_KINDS[p.kind] ?? "Payment",
      amountCents: p.amount_cents,
    })),
    company: {
      name: row.company_name,
      phone: text("phone"),
      email: text("email"),
      website: text("website"),
      licenses: text("licenses"),
    },
  };
}
