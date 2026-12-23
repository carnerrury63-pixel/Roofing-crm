import { booksSummary } from "./books.js";
import { nextPayday, payableCommission, type Stage } from "@reroof/workflow";
import { getCommissionPlan } from "./commission-plan.js";
import type { TenantTx } from "./tenant-db.js";

const PRE_SALE = new Set(["new_lead", "needs_measurement", "measured", "presented"]);

/**
 * Where one job's commission stands:
 * ready = can be paid now; waiting = earned but the company pays later (deposit or paid in full);
 * paid = nothing left; take_back = the job was cancelled after commission went out.
 */
export type PayoutStatus = "ready" | "waiting" | "paid" | "take_back";

export type PayoutJob = {
  jobId: string;
  jobNumber: number | null;
  customerName: string;
  stage: string;
  soldOn: string | null;
  earnedCents: number;
  paidCents: number;
  /** What's still unpaid (negative for take_back). */
  balanceCents: number;
  /** The part that can be paid now under the company's plan. */
  readyCents: number;
  status: PayoutStatus;
  reason: string | null;
};

export type PayoutRep = {
  repId: string;
  repName: string;
  earnedCents: number;
  paidCents: number;
  readyCents: number;
  waitingCents: number;
  takeBackCents: number;
  jobs: PayoutJob[];
};

export type PayoutPayment = {
  id: string;
  jobId: string;
  jobNumber: number | null;
  customerName: string;
  repName: string;
  amountCents: number;
  paidOn: string;
};

export type PayoutReport = {
  plan: import("@reroof/workflow").CommissionPlan;
  /** The next payday on or after today, and what's ready to pay on it (everything ready by now). */
  nextPayday: string;
  reps: PayoutRep[];
  totals: { readyCents: number; waitingCents: number; takeBackCents: number; paidCents: number };
  recentPayments: PayoutPayment[];
};

/** Every salesperson's commission: ready to pay, waiting on the homeowner, paid, and any to take back. */
export async function commissionPayouts(
  tx: TenantTx,
  options: { today: string; onlyRepId?: string },
): Promise<PayoutReport> {
  const plan = await getCommissionPlan(tx);
  const books = await booksSummary(
    tx,
    { from: "2000-01-01", to: options.today },
    options.onlyRepId ? { onlyRepId: options.onlyRepId } : {},
  );
  const sold = books.rows.filter((r) => r.repId && !PRE_SALE.has(r.stage) && r.commissionCents > 0);
  const ids = sold.map((r) => r.jobId);
  const money = new Map<string, { deposits: number; paid: number }>();
  if (ids.length) {
    const rows = await tx.query<{ job_id: string; deposits: string; paid: string }>(
      `SELECT job_id,
              COALESCE(sum(amount_cents) FILTER (WHERE kind = 'deposit'), 0)::text AS deposits,
              COALESCE(sum(amount_cents), 0)::text AS paid
         FROM job_payments WHERE voided_at IS NULL AND job_id = ANY($1::uuid[]) GROUP BY job_id`,
      [ids],
    );
    for (const r of rows) money.set(r.job_id, { deposits: Number(r.deposits), paid: Number(r.paid) });
  }

  const reps = new Map<string, PayoutRep>();
  const repFor = (id: string, name: string) => {
    let rep = reps.get(id);
    if (!rep) {
      rep = {
        repId: id,
        repName: name,
        earnedCents: 0,
        paidCents: 0,
        readyCents: 0,
        waitingCents: 0,
        takeBackCents: 0,
        jobs: [],
      };
      reps.set(id, rep);
    }
    return rep;
  };

  for (const r of sold) {
    const rep = repFor(r.repId as string, r.repName ?? "");
    const left = r.commissionCents - r.commissionPaidCents;
    const m = money.get(r.jobId) ?? { deposits: 0, paid: 0 };
    const can = payableCommission(plan, r.commissionCents, {
      stage: r.stage as Stage,
      depositCents: m.deposits,
      paidCents: m.paid,
      priceCents: r.priceCents,
    });
    const readyNow = Math.max(0, Math.min(left, can.payableCents - r.commissionPaidCents));
    let status: PayoutStatus = "ready";
    let reason: string | null = null;
    if (left <= 0) status = "paid";
    else if (readyNow <= 0) {
      status = "waiting";
      reason = can.waitingFor;
    } else if (readyNow < left) reason = can.waitingFor;
    rep.earnedCents += r.commissionCents;
    rep.paidCents += r.commissionPaidCents;
    if (left > 0) {
      rep.readyCents += readyNow;
      rep.waitingCents += left - readyNow;
    }
    rep.jobs.push({
      jobId: r.jobId,
      jobNumber: r.jobNumber,
      customerName: r.customerName,
      stage: r.stage,
      soldOn: r.soldOn,
      earnedCents: r.commissionCents,
      paidCents: r.commissionPaidCents,
      balanceCents: Math.max(0, left),
      readyCents: readyNow,
      status,
      reason,
    });
  }

  // Cancelled after the sale: no commission is earned, so anything paid out is owed back.
  const params: unknown[] = [];
  let repFilter = "";
  if (options.onlyRepId) {
    params.push(options.onlyRepId);
    repFilter = ` AND cp.user_id = $1`;
  }
  const cancelled = await tx.query<{
    job_id: string;
    job_number: number | null;
    customer_name: string;
    rep_id: string;
    rep_name: string;
    paid: string;
  }>(
    `SELECT j.id AS job_id, j.job_number, c.name AS customer_name, cp.user_id AS rep_id, u.name AS rep_name,
            sum(cp.amount_cents)::text AS paid
       FROM commission_payments cp
       JOIN jobs j ON j.id = cp.job_id JOIN customers c ON c.id = j.customer_id JOIN users u ON u.id = cp.user_id
      WHERE cp.voided_at IS NULL AND j.stage = 'lost'${repFilter}
      GROUP BY j.id, j.job_number, c.name, cp.user_id, u.name
     HAVING sum(cp.amount_cents) > 0`,
    params,
  );
  for (const c of cancelled) {
    const rep = repFor(c.rep_id, c.rep_name);
    const paid = Number(c.paid);
    rep.paidCents += paid;
    rep.takeBackCents += paid;
    rep.jobs.push({
      jobId: c.job_id,
      jobNumber: c.job_number,
      customerName: c.customer_name,
      stage: "lost",
      soldOn: null,
      earnedCents: 0,
      paidCents: paid,
      balanceCents: -paid,
      readyCents: 0,
      status: "take_back",
      reason: "Job cancelled after commission was paid",
    });
  }

  const order: Record<PayoutStatus, number> = { take_back: 0, ready: 1, waiting: 2, paid: 3 };
  for (const rep of reps.values()) {
    rep.jobs.sort((a, b) => order[a.status] - order[b.status] || (b.jobNumber ?? 0) - (a.jobNumber ?? 0));
  }
  const list = [...reps.values()].sort((a, b) => b.readyCents - a.readyCents || a.repName.localeCompare(b.repName));

  const payParams: unknown[] = [];
  let payFilter = "";
  if (options.onlyRepId) {
    payParams.push(options.onlyRepId);
    payFilter = " AND cp.user_id = $1";
  }
  const recent = await tx.query<{
    id: string;
    job_id: string;
    job_number: number | null;
    customer_name: string;
    rep_name: string;
    amount_cents: number;
    paid_on: string;
  }>(
    `SELECT cp.id, cp.job_id, j.job_number, c.name AS customer_name, u.name AS rep_name, cp.amount_cents,
            cp.paid_on::text AS paid_on
       FROM commission_payments cp
       JOIN jobs j ON j.id = cp.job_id JOIN customers c ON c.id = j.customer_id JOIN users u ON u.id = cp.user_id
      WHERE cp.voided_at IS NULL${payFilter}
      ORDER BY cp.paid_on DESC, cp.created_at DESC LIMIT 50`,
    payParams,
  );

  return {
    plan,
    nextPayday: nextPayday(plan.payday, options.today),
    reps: list,
    totals: {
      readyCents: list.reduce((s, r) => s + r.readyCents, 0),
      waitingCents: list.reduce((s, r) => s + r.waitingCents, 0),
      takeBackCents: list.reduce((s, r) => s + r.takeBackCents, 0),
      paidCents: list.reduce((s, r) => s + r.paidCents, 0),
    },
    recentPayments: recent.map((p) => ({
      id: p.id,
      jobId: p.job_id,
      jobNumber: p.job_number,
      customerName: p.customer_name,
      repName: p.rep_name,
      amountCents: Number(p.amount_cents),
      paidOn: p.paid_on,
    })),
  };
}

/**
 * The salesperson has given back commission on a job that was cancelled after the sale.
 * Their payments on it are marked taken back (kept, with who and when), so nothing shows as owed back.
 */
export async function takeBackCommission(
  tx: TenantTx,
  input: { jobId: string; actorUserId: string },
): Promise<string[]> {
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) return ["That job wasn't found."];
  if (job.stage !== "lost") return ["Only a cancelled job's commission can be taken back."];
  const done = await tx.query(
    "UPDATE commission_payments SET voided_at = now(), voided_by = $2 WHERE job_id = $1 AND voided_at IS NULL RETURNING id",
    [input.jobId, input.actorUserId],
  );
  return done.length ? [] : ["There's no commission paid on this job to take back."];
}
