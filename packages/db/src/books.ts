import type { OptionQuote } from "@reroof/pricing";
import { changeOrderTotals, type ChangeOrderTotals } from "./change-orders.js";
import { getCommissionPlan } from "./commission-plan.js";
import { payableCommission, type Stage } from "@reroof/workflow";
import type { SoldTerms } from "./sale.js";
import type { TenantTx } from "./tenant-db.js";

export const COST_CATEGORIES = {
  materials: "Materials",
  labor: "Labor",
  dump: "Dump",
  delivery: "Delivery",
  permit: "Permits",
  other: "Supervision and other",
} as const;
export type CostCategory = keyof typeof COST_CATEGORIES;

function parseCents(raw: string): number {
  const text = raw.replace(/[$,\s]/g, "");
  return /^\d+(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : Number.NaN;
}

// ---------- The plan from the sale ----------

/** What the sale was priced on: the picked option from the quote the order was made from. */
async function soldOption(tx: TenantTx, jobId: string): Promise<OptionQuote | null> {
  const row = await tx.one<{ options: OptionQuote[]; key: string | null }>(
    `SELECT q.options, j.selected_option_key AS key
       FROM jobs j
       JOIN LATERAL (
         SELECT q.options FROM quotes q
          WHERE q.job_id = j.id
            AND (q.id = (SELECT po.quote_id FROM purchase_orders po WHERE po.job_id = j.id ORDER BY po.created_at LIMIT 1)
                 OR NOT EXISTS (SELECT 1 FROM purchase_orders po WHERE po.job_id = j.id))
          ORDER BY q.created_at DESC LIMIT 1
       ) q ON true
      WHERE j.id = $1`,
    [jobId],
  );
  if (row === null || row.key === null) return null;
  return row.options.find((o) => o.key === row.key) ?? null;
}

export type CostLine = {
  category: CostCategory;
  estimatedCents: number;
  actualCents: number;
  /** True when nothing has been entered yet, so the estimate stands in for the real number. */
  usingEstimate: boolean;
};

export type JobCosting = {
  priceCents: number | null;
  lines: CostLine[];
  commissionCents: number;
  overrideCents: number;
  estimatedCostCents: number;
  actualCostCents: number;
  estimatedProfitCents: number | null;
  actualProfitCents: number | null;
  collectedCents: number;
  entries: {
    id: string;
    category: CostCategory;
    vendor: string;
    note: string;
    amountCents: number;
    spentOn: string;
    voided: boolean;
    recordedBy: string | null;
  }[];
};

/** The plan-versus-real math for one job, shared by the job page and the Books table. */
function costingFrom(input: {
  priceCents: number | null;
  option: OptionQuote | null;
  poTotalCents: number;
  /** Open PO total minus the first PO's: what revisions added or took off the order. */
  poChangeCents?: number;
  live: { category: CostCategory; amountCents: number }[];
  collectedCents: number;
  /** Set when the job sold at a price other than the quote: commission and override follow that price. */
  terms?: { commissionCents: number; overrideCents: number } | null;
  /** The commission frozen at the sale from the company's plan; wins over the quote's. */
  commission?: { commissionCents: number } | null;
  /** Live change orders: their expected cost joins "other", their commission and override add on. */
  changeOrders?: ChangeOrderTotals | null;
}): Omit<JobCosting, "entries"> {
  const { option } = input;
  const estimate: Record<CostCategory, number> = {
    // The quote's materials plus tax, moved by any PO revision (taxed at the quote's rate).
    materials: option
      ? option.materialCents +
        option.taxCents +
        Math.round(
          (input.poChangeCents ?? 0) * (option.materialCents > 0 ? 1 + option.taxCents / option.materialCents : 1),
        )
      : input.poTotalCents,
    labor: option?.laborCents ?? 0,
    dump: option?.dumpCents ?? 0,
    delivery: option?.deliveryCents ?? 0,
    permit: 0,
    other: (option?.projectManagementCents ?? 0) + (input.changeOrders?.costCents ?? 0),
  };
  const lines: CostLine[] = (Object.keys(COST_CATEGORIES) as CostCategory[]).map((category) => {
    const entered = input.live.filter((e) => e.category === category);
    const actual = entered.reduce((sum, e) => sum + e.amountCents, 0);
    return {
      category,
      estimatedCents: estimate[category],
      actualCents: entered.length ? actual : estimate[category],
      usingEstimate: entered.length === 0,
    };
  });
  const commissionCents =
    (input.commission?.commissionCents ?? input.terms?.commissionCents ?? option?.commissionCents ?? 0) +
    (input.changeOrders?.commissionCents ?? 0);
  const overrideCents =
    (input.terms?.overrideCents ?? option?.overrideCents ?? 0) + (input.changeOrders?.overrideCents ?? 0);
  const estimatedCostCents = lines.reduce((sum, l) => sum + l.estimatedCents, 0) + commissionCents + overrideCents;
  const actualCostCents = lines.reduce((sum, l) => sum + l.actualCents, 0) + commissionCents + overrideCents;
  return {
    priceCents: input.priceCents,
    lines,
    commissionCents,
    overrideCents,
    estimatedCostCents,
    actualCostCents,
    estimatedProfitCents: input.priceCents === null ? null : input.priceCents - estimatedCostCents,
    actualProfitCents: input.priceCents === null ? null : input.priceCents - actualCostCents,
    collectedCents: input.collectedCents,
  };
}

/**
 * Plan versus real for one job. Each cost type uses what's been entered; until something is,
 * the plan from the sale stands in (materials use the purchase order total), and is marked so.
 */
export async function jobCosting(tx: TenantTx, jobId: string): Promise<JobCosting | null> {
  const job = await tx.one<{
    price_cents: number | null;
    sold_terms: SoldTerms | null;
    commission_terms: { commissionCents: number } | null;
  }>("SELECT price_cents, sold_terms, commission_terms FROM jobs WHERE id = $1", [jobId]);
  if (job === null) return null;
  const option = await soldOption(tx, jobId);
  const po = await tx.one<{ total: string | null; change: string | null }>(
    `SELECT sum(total_cents) FILTER (WHERE status = 'open')::text AS total,
            (sum(total_cents) FILTER (WHERE status = 'open')
              - sum(total_cents) FILTER (WHERE revision = 0 AND po_number IN
                  (SELECT po_number FROM purchase_orders WHERE job_id = $1 AND status = 'open')))::text AS change
       FROM purchase_orders WHERE job_id = $1`,
    [jobId],
  );
  const entries = await tx.query<{
    id: string;
    category: CostCategory;
    vendor: string;
    note: string;
    amount_cents: number;
    spent_on: string;
    voided_at: Date | null;
    name: string | null;
  }>(
    `SELECT c.id, c.category, c.vendor, c.note, c.amount_cents, c.spent_on::text AS spent_on, c.voided_at, u.name
       FROM job_costs c LEFT JOIN users u ON u.id = c.recorded_by WHERE c.job_id = $1 ORDER BY c.spent_on, c.created_at`,
    [jobId],
  );
  const paid = await tx.one<{ paid: string }>(
    "SELECT COALESCE(sum(amount_cents), 0)::text AS paid FROM job_payments WHERE job_id = $1 AND voided_at IS NULL",
    [jobId],
  );
  const live = entries.filter((e) => e.voided_at === null);
  return {
    ...costingFrom({
      priceCents: job.price_cents,
      option,
      poTotalCents: Number(po?.total ?? 0),
      poChangeCents: Number(po?.change ?? 0),
      live: live.map((e) => ({ category: e.category, amountCents: e.amount_cents })),
      collectedCents: Number(paid?.paid ?? 0),
      terms: job.sold_terms,
      commission: job.commission_terms,
      changeOrders: (await changeOrderTotals(tx, [jobId])).get(jobId) ?? null,
    }),
    entries: entries.map((e) => ({
      id: e.id,
      category: e.category,
      vendor: e.vendor,
      note: e.note,
      amountCents: e.amount_cents,
      spentOn: e.spent_on,
      voided: e.voided_at !== null,
      recordedBy: e.name,
    })),
  };
}

export async function recordCost(
  tx: TenantTx,
  input: { jobId: string; category: string; vendor: string; note: string; amount: string; spentOn: string },
  options: { today: string; actorUserId?: string },
): Promise<string[]> {
  const problems: string[] = [];
  if (!(input.category in COST_CATEGORIES)) problems.push("Pick what the cost is for.");
  const cents = parseCents(input.amount);
  if (!(cents > 0 && cents <= 100_000_000)) problems.push("Enter the amount, like 4,250.00.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.spentOn) || input.spentOn > options.today) {
    problems.push("Pick the date (not in the future).");
  }
  if (problems.length) return problems;
  // Locking the job makes a double tap wait for the first save, so the check below sees it.
  const job = await tx.one("SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) return ["That job wasn't found."];
  const twin = await tx.one(
    `SELECT 1 FROM job_costs WHERE job_id = $1 AND category = $2 AND amount_cents = $3 AND spent_on = $4
        AND vendor = $5 AND note = $6 AND voided_at IS NULL AND created_at > now() - interval '2 minutes'`,
    [
      input.jobId,
      input.category,
      cents,
      input.spentOn,
      input.vendor.trim().slice(0, 80),
      input.note.trim().slice(0, 200),
    ],
  );
  if (twin) return ["That exact cost was just saved. If it's a second one, change the note so it's clear."];
  await tx.query(
    `INSERT INTO job_costs (job_id, category, vendor, note, amount_cents, spent_on, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.jobId,
      input.category,
      input.vendor.trim().slice(0, 80),
      input.note.trim().slice(0, 200),
      cents,
      input.spentOn,
      options.actorUserId ?? null,
    ],
  );
  return [];
}

export async function voidCost(tx: TenantTx, input: { jobId: string; costId: string; actorUserId: string }) {
  await tx.query(
    "UPDATE job_costs SET voided_at = now(), voided_by = $3 WHERE id = $1 AND job_id = $2 AND voided_at IS NULL",
    [input.costId, input.jobId, input.actorUserId],
  );
}

// ---------- Company numbers ----------

export type BooksRow = {
  jobId: string;
  jobNumber: number | null;
  customerName: string;
  stage: string;
  soldOn: string | null;
  repId: string | null;
  repName: string | null;
  priceCents: number;
  costCents: number;
  profitCents: number;
  collectedCents: number;
  balanceCents: number;
  commissionCents: number;
  commissionPaidCents: number;
  estimatedCosts: boolean;
};

export type BooksSummary = {
  jobs: number;
  revenueCents: number;
  costCents: number;
  profitCents: number;
  collectedCents: number;
  outstandingCents: number;
  commissionOwedCents: number;
  rows: BooksRow[];
};

/** Every sold job whose sale date falls in the range, with its numbers. */
export async function booksSummary(
  tx: TenantTx,
  range: { from: string; to: string },
  options: { onlyRepId?: string; track?: "retail" | "insurance" } = {},
): Promise<BooksSummary> {
  const params: unknown[] = [range.from, range.to];
  let repFilter = "";
  if (options.onlyRepId) {
    params.push(options.onlyRepId);
    repFilter += ` AND j.sales_rep_id = $${params.length}`;
  }
  if (options.track) {
    params.push(options.track);
    repFilter += ` AND j.track = $${params.length}`;
  }
  const jobs = await tx.query<{
    id: string;
    job_number: number | null;
    customer_name: string;
    stage: string;
    sold_on: string | null;
    rep_id: string | null;
    rep_name: string | null;
    price_cents: number;
    commission_paid: string;
    sold_terms: SoldTerms | null;
    commission_terms: { commissionCents: number } | null;
  }>(
    `SELECT j.id, j.job_number, c.name AS customer_name, j.stage,
            (SELECT min(e.at AT TIME ZONE s.time_zone)::date::text FROM stage_events e WHERE e.job_id = j.id AND e.to_stage = 'sold') AS sold_on,
            j.sales_rep_id AS rep_id, u.name AS rep_name, j.price_cents, j.sold_terms, j.commission_terms,
            (SELECT COALESCE(sum(cp.amount_cents), 0)::text FROM commission_payments cp
              WHERE cp.job_id = j.id AND cp.voided_at IS NULL) AS commission_paid
       FROM jobs j JOIN customers c ON c.id = j.customer_id LEFT JOIN users u ON u.id = j.sales_rep_id
       CROSS JOIN tenant_settings s
      WHERE j.job_number IS NOT NULL AND j.price_cents IS NOT NULL AND j.stage <> 'lost'
        AND COALESCE((SELECT min(e.at AT TIME ZONE s.time_zone)::date FROM stage_events e
                       WHERE e.job_id = j.id AND e.to_stage = 'sold'),
                     j.contract_signed_on, (j.created_at AT TIME ZONE s.time_zone)::date) BETWEEN $1::date AND $2::date
        ${repFilter}
      ORDER BY j.job_number DESC`,
    params,
  );
  // Everything the rows need, fetched for all the jobs at once (not job by job).
  const ids = jobs.map((j) => j.id);
  const sold = await tx.query<{ job_id: string; options: OptionQuote[]; key: string | null }>(
    `SELECT j.id AS job_id, q.options, j.selected_option_key AS key
       FROM jobs j
       JOIN LATERAL (
         SELECT q.options FROM quotes q
          WHERE q.job_id = j.id
            AND (q.id = (SELECT po.quote_id FROM purchase_orders po WHERE po.job_id = j.id ORDER BY po.created_at LIMIT 1)
                 OR NOT EXISTS (SELECT 1 FROM purchase_orders po WHERE po.job_id = j.id))
          ORDER BY q.created_at DESC LIMIT 1
       ) q ON true
      WHERE j.id = ANY($1::uuid[])`,
    [ids],
  );
  const pos = await tx.query<{ job_id: string; total: string | null; change: string | null }>(
    `SELECT p.job_id, sum(p.total_cents) FILTER (WHERE p.status = 'open')::text AS total,
            (sum(p.total_cents) FILTER (WHERE p.status = 'open')
              - sum(p.total_cents) FILTER (WHERE p.revision = 0 AND EXISTS (
                  SELECT 1 FROM purchase_orders o WHERE o.job_id = p.job_id AND o.po_number = p.po_number AND o.status = 'open')))::text AS change
       FROM purchase_orders p WHERE p.job_id = ANY($1::uuid[]) GROUP BY p.job_id`,
    [ids],
  );
  const spent = await tx.query<{ job_id: string; category: CostCategory; cents: string; n: number }>(
    `SELECT job_id, category, sum(amount_cents)::text AS cents, count(*)::int AS n
       FROM job_costs WHERE job_id = ANY($1::uuid[]) AND voided_at IS NULL GROUP BY job_id, category`,
    [ids],
  );
  const collected = await tx.query<{ job_id: string; paid: string }>(
    `SELECT job_id, sum(amount_cents)::text AS paid FROM job_payments
      WHERE job_id = ANY($1::uuid[]) AND voided_at IS NULL GROUP BY job_id`,
    [ids],
  );
  const changesOf = await changeOrderTotals(tx, ids);
  const optionOf = new Map(
    sold.map((r) => [r.job_id, r.key === null ? null : (r.options.find((o) => o.key === r.key) ?? null)]),
  );
  const poOf = new Map(pos.map((r) => [r.job_id, Number(r.total ?? 0)]));
  const poChangeOf = new Map(pos.map((r) => [r.job_id, Number(r.change ?? 0)]));
  const paidOf = new Map(collected.map((r) => [r.job_id, Number(r.paid)]));
  const spentOf = new Map<string, { category: CostCategory; amountCents: number }[]>();
  for (const r of spent) {
    const list = spentOf.get(r.job_id) ?? [];
    list.push({ category: r.category, amountCents: Number(r.cents) });
    spentOf.set(r.job_id, list);
  }
  const rows: BooksRow[] = [];
  for (const j of jobs) {
    const costing = costingFrom({
      priceCents: j.price_cents,
      option: optionOf.get(j.id) ?? null,
      poTotalCents: poOf.get(j.id) ?? 0,
      poChangeCents: poChangeOf.get(j.id) ?? 0,
      live: spentOf.get(j.id) ?? [],
      collectedCents: paidOf.get(j.id) ?? 0,
      terms: j.sold_terms,
      commission: j.commission_terms,
      changeOrders: changesOf.get(j.id) ?? null,
    });
    rows.push({
      jobId: j.id,
      jobNumber: j.job_number,
      customerName: j.customer_name,
      stage: j.stage,
      soldOn: j.sold_on,
      repId: j.rep_id,
      repName: j.rep_name,
      priceCents: j.price_cents,
      costCents: costing.actualCostCents,
      profitCents: j.price_cents - costing.actualCostCents,
      collectedCents: costing.collectedCents,
      balanceCents: Math.max(0, j.price_cents - costing.collectedCents),
      commissionCents: costing.commissionCents,
      commissionPaidCents: Number(j.commission_paid),
      estimatedCosts: costing.lines.some((l) => l.usingEstimate && l.estimatedCents > 0),
    });
  }
  const sum = (f: (r: BooksRow) => number) => rows.reduce((s, r) => s + f(r), 0);
  return {
    jobs: rows.length,
    revenueCents: sum((r) => r.priceCents),
    costCents: sum((r) => r.costCents),
    profitCents: sum((r) => r.profitCents),
    collectedCents: sum((r) => r.collectedCents),
    outstandingCents: sum((r) => r.balanceCents),
    commissionOwedCents: sum((r) => Math.max(0, r.commissionCents - r.commissionPaidCents)),
    rows,
  };
}

/** Records a commission payment to the job's salesperson. */
export async function payCommission(
  tx: TenantTx,
  input: { jobId: string; amount: string; paidOn: string },
  options: { today: string; actorUserId?: string },
): Promise<string[]> {
  // Locked so a double tap waits for the first save and is caught below.
  const job = await tx.one<{ rep: string | null }>("SELECT sales_rep_id AS rep FROM jobs WHERE id = $1 FOR UPDATE", [
    input.jobId,
  ]);
  if (job === null) return ["That job wasn't found."];
  if (job.rep === null) return ["This job has no salesperson."];
  const cents = parseCents(input.amount);
  const problems: string[] = [];
  if (!(cents > 0 && cents <= 10_000_000)) problems.push("Enter the amount, like 2,395.00.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidOn) || input.paidOn > options.today) {
    problems.push("Pick the date it was paid (not in the future).");
  }
  if (problems.length) return problems;
  const twin = await tx.one(
    `SELECT 1 FROM commission_payments WHERE job_id = $1 AND amount_cents = $2 AND paid_on = $3
        AND voided_at IS NULL AND created_at > now() - interval '2 minutes'`,
    [input.jobId, cents, input.paidOn],
  );
  if (twin) return ["That commission payment was just recorded."];
  const costing = await jobCosting(tx, input.jobId);
  const paid = await tx.one<{ s: string }>(
    "SELECT COALESCE(sum(amount_cents), 0)::text AS s FROM commission_payments WHERE job_id = $1 AND voided_at IS NULL",
    [input.jobId],
  );
  const earned = costing?.commissionCents ?? 0;
  const paidCents = Number(paid?.s ?? 0);
  const owed = earned - paidCents;
  if (cents > owed) {
    return [
      owed > 0
        ? `That's more than the ${(owed / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })} commission still owed on this job.`
        : "The commission on this job is already paid in full.",
    ];
  }
  // The company's plan decides how much can be paid by now (at contract, completion, final check, or a split).
  const plan = await getCommissionPlan(tx);
  const facts = await tx.one<{ stage: Stage; price: number | null; deposits: string; paid: string }>(
    `SELECT j.stage, j.price_cents AS price,
            (SELECT COALESCE(sum(amount_cents), 0)::text FROM job_payments WHERE job_id = j.id AND kind = 'deposit' AND voided_at IS NULL) AS deposits,
            (SELECT COALESCE(sum(amount_cents), 0)::text FROM job_payments WHERE job_id = j.id AND voided_at IS NULL) AS paid
       FROM jobs j WHERE j.id = $1`,
    [input.jobId],
  );
  const can = payableCommission(plan, earned, {
    stage: (facts?.stage ?? "lead") as Stage,
    depositCents: Number(facts?.deposits ?? 0),
    paidCents: Number(facts?.paid ?? 0),
    priceCents: Number(facts?.price ?? 0),
  });
  const payableNow = can.payableCents - paidCents;
  if (cents > payableNow) {
    const say = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
    return [
      payableNow > 0
        ? `Only ${say(payableNow)} can be paid now. ${can.waitingFor ?? ""}`.trim()
        : `None can be paid yet. ${can.waitingFor ?? ""}`.trim(),
    ];
  }
  await tx.query(
    "INSERT INTO commission_payments (job_id, user_id, amount_cents, paid_on, recorded_by) VALUES ($1, $2, $3, $4, $5)",
    [input.jobId, job.rep, cents, input.paidOn, options.actorUserId ?? null],
  );
  return [];
}

/** The books as a spreadsheet file (CSV). Money in dollars with cents. */
export function booksCsv(summary: BooksSummary): string {
  const d = (c: number) => (c / 100).toFixed(2);
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  // A leading = + - @ would make a spreadsheet run it as a formula.
  const safe = (s: string) => esc(/^[=+\-@]/.test(s) ? `'${s}` : s);
  const head =
    "Job,Customer,Stage,Sold on,Salesperson,Contract,Costs,Profit,Margin %,Collected,Balance,Commission,Commission paid";
  const lines = summary.rows.map((r) =>
    [
      r.jobNumber ?? "",
      safe(r.customerName),
      r.stage,
      r.soldOn ?? "",
      safe(r.repName ?? ""),
      d(r.priceCents),
      d(r.costCents),
      d(r.profitCents),
      r.priceCents ? ((r.profitCents / r.priceCents) * 100).toFixed(1) : "",
      d(r.collectedCents),
      d(r.balanceCents),
      d(r.commissionCents),
      d(r.commissionPaidCents),
    ].join(","),
  );
  return [head, ...lines].join("\n") + "\n";
}
