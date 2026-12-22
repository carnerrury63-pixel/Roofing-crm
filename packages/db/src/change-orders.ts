import type { OptionQuote, PricingSettings } from "@reroof/pricing";
import type { TenantTx } from "./tenant-db.js";

export type ChangeOrder = {
  id: string;
  number: number;
  description: string;
  priceCents: number;
  costCents: number;
  commissionCents: number;
  overrideCents: number;
  approvedOn: string;
  createdBy: string | null;
  voided: boolean;
  createdAt: Date;
};

/** Stages where the contract can still change: after the sale, before the invoice. */
export const CHANGE_ORDER_STAGES: readonly string[] = [
  "sold",
  "claim_filed",
  "adjuster_meeting",
  "scope_received",
  "supplement",
  "ready",
  "scheduled",
  "in_progress",
  "complete",
];

export async function listChangeOrders(tx: TenantTx, jobId: string): Promise<ChangeOrder[]> {
  const rows = await tx.query<{
    id: string;
    number: number;
    description: string;
    price_cents: number;
    cost_cents: number;
    commission_cents: number;
    override_cents: number;
    approved_on: string;
    name: string | null;
    voided_at: Date | null;
    created_at: Date;
  }>(
    `SELECT c.id, c.number, c.description, c.price_cents, c.cost_cents, c.commission_cents, c.override_cents,
            c.approved_on::text AS approved_on, u.name, c.voided_at, c.created_at
       FROM job_change_orders c LEFT JOIN users u ON u.id = c.created_by
      WHERE c.job_id = $1 ORDER BY c.number`,
    [jobId],
  );
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    description: r.description,
    priceCents: r.price_cents,
    costCents: r.cost_cents,
    commissionCents: r.commission_cents,
    overrideCents: r.override_cents,
    approvedOn: r.approved_on,
    createdBy: r.name,
    voided: r.voided_at !== null,
    createdAt: r.created_at,
  }));
}

function cents(text: string): number {
  const t = text.replace(/[$,\s]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return NaN;
  return Math.round(Number(t) * 100);
}

/** The contract price is the price it sold at plus every live change order. */
async function resetPrice(tx: TenantTx, jobId: string): Promise<void> {
  await tx.query(
    `UPDATE jobs SET price_cents = base_price_cents + COALESCE((SELECT sum(price_cents) FROM job_change_orders
                                                               WHERE job_id = $1 AND voided_at IS NULL), 0),
            updated_at = now()
      WHERE id = $1`,
    [jobId],
  );
}

/**
 * Adds a change order the homeowner approved. Adding work: anyone who can sell. Taking work off
 * (a credit): owners and managers only. Commission and override follow at the sold quote's rates.
 */
export async function addChangeOrder(
  tx: TenantTx,
  input: { jobId: string; description: string; price: string; cost: string; approvedOn: string },
  options: { today: string; actorUserId: string; mayCredit: boolean },
): Promise<string[]> {
  const job = await tx.one<{
    stage: string;
    base: number | null;
    price: number | null;
    options: OptionQuote[] | null;
    settings: PricingSettings | null;
    commission: { rate: number; basis: "contract" | "profit" } | null;
    rep: string | null;
  }>(
    `SELECT j.stage, j.base_price_cents AS base, j.price_cents AS price, q.options, q.settings,
            j.commission_terms AS commission, j.sales_rep_id AS rep
       FROM jobs j
       LEFT JOIN LATERAL (SELECT options, settings FROM quotes WHERE job_id = j.id ORDER BY created_at DESC LIMIT 1) q ON true
      WHERE j.id = $1 FOR UPDATE OF j`,
    [input.jobId],
  );
  if (job === null) return ["That job wasn't found."];
  if (!CHANGE_ORDER_STAGES.includes(job.stage) || job.base === null || job.price === null) {
    return ["Change orders are added after the sale and before the invoice."];
  }
  const description = input.description.trim().replace(/\s+/g, " ").slice(0, 300);
  const price = cents(input.price);
  const cost = input.cost.trim() === "" ? 0 : cents(input.cost);
  const problems: string[] = [];
  if (description.length < 3) problems.push('Describe the change, like "Replace 6 sheets of decking".');
  if (!Number.isFinite(price) || price === 0 || Math.abs(price) > 100_000_000) {
    problems.push("Enter the price change, like 850 to add or -300 for a credit.");
  } else if (price < 0 && !options.mayCredit) {
    problems.push("Your company doesn't let your role give credits.");
  } else if (job.price + price < 0) {
    problems.push("A credit can't be more than the contract.");
  }
  if (!Number.isFinite(cost) || Math.abs(cost) > 100_000_000)
    problems.push("Enter the cost to the company, or leave it blank.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.approvedOn) || input.approvedOn > options.today) {
    problems.push("Pick the day the homeowner approved it (not in the future).");
  }
  if (problems.length) return problems;
  const twin = await tx.one(
    `SELECT 1 FROM job_change_orders WHERE job_id = $1 AND description = $2 AND price_cents = $3 AND voided_at IS NULL
        AND created_at > now() - interval '2 minutes'`,
    [input.jobId, description, price],
  );
  if (twin) return ["That change order was just added."];
  const rates = job.settings ?? { commissionRate: 0, overrideRate: 0 };
  const next = await tx.one<{ n: number }>(
    "SELECT COALESCE(max(number), 0)::int + 1 AS n FROM job_change_orders WHERE job_id = $1",
    [input.jobId],
  );
  await tx.query(
    `INSERT INTO job_change_orders (job_id, number, description, price_cents, cost_cents, commission_cents, override_cents,
                                    approved_on, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      input.jobId,
      next?.n ?? 1,
      description,
      price,
      cost,
      // The rep's frozen plan rate (on the change's profit when the plan pays on profit); else the quote's %.
      job.rep === null
        ? 0
        : job.commission
          ? Math.round((job.commission.basis === "profit" ? price - cost : price) * job.commission.rate)
          : Math.round(price * rates.commissionRate),
      Math.round(price * rates.overrideRate),
      input.approvedOn,
      options.actorUserId,
    ],
  );
  await resetPrice(tx, input.jobId);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.change_order', 'job', $2, $3)",
    [
      options.actorUserId,
      input.jobId,
      JSON.stringify({ number: next?.n, description, priceCents: price, costCents: cost }),
    ],
  );
  return [];
}

/** Voids a change order entered by mistake (owners and managers). It stays in the history, crossed out. */
export async function voidChangeOrder(
  tx: TenantTx,
  input: { jobId: string; changeOrderId: string; actorUserId: string },
): Promise<string | null> {
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) return "That job wasn't found.";
  if (!CHANGE_ORDER_STAGES.includes(job.stage)) return "The job is invoiced; change orders can't change now.";
  const row = await tx.one(
    `UPDATE job_change_orders SET voided_at = now(), voided_by = $3
      WHERE id = $1 AND job_id = $2 AND voided_at IS NULL RETURNING id`,
    [input.changeOrderId, input.jobId, input.actorUserId],
  );
  if (row === null) return null;
  await resetPrice(tx, input.jobId);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.change_order_void', 'job', $2, $3)",
    [input.actorUserId, input.jobId, JSON.stringify({ changeOrderId: input.changeOrderId })],
  );
  return null;
}

/** Totals of live change orders, for job costing and Books. */
export type ChangeOrderTotals = {
  priceCents: number;
  costCents: number;
  commissionCents: number;
  overrideCents: number;
};

export async function changeOrderTotals(tx: TenantTx, jobIds: string[]): Promise<Map<string, ChangeOrderTotals>> {
  const rows = await tx.query<{ job_id: string; price: string; cost: string; commission: string; override: string }>(
    `SELECT job_id, sum(price_cents)::text AS price, sum(cost_cents)::text AS cost,
            sum(commission_cents)::text AS commission, sum(override_cents)::text AS override
       FROM job_change_orders WHERE job_id = ANY($1::uuid[]) AND voided_at IS NULL GROUP BY job_id`,
    [jobIds],
  );
  return new Map(
    rows.map((r) => [
      r.job_id,
      {
        priceCents: Number(r.price),
        costCents: Number(r.cost),
        commissionCents: Number(r.commission),
        overrideCents: Number(r.override),
      },
    ]),
  );
}
