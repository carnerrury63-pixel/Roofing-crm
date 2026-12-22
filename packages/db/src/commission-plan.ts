import type { OptionQuote, PricingSettings } from "@reroof/pricing";
import { commissionFor, normalizeCommissionPlan, type CommissionPlan, type CommissionTerms } from "@reroof/workflow";
import type { SoldTerms } from "./sale.js";
import type { TenantTx } from "./tenant-db.js";

export async function getCommissionPlan(tx: TenantTx): Promise<CommissionPlan> {
  const row = await tx.one<{ commission_plan: Partial<CommissionPlan> | null }>(
    "SELECT commission_plan FROM tenant_settings",
  );
  return normalizeCommissionPlan(row?.commission_plan ?? null);
}

/** Saves the plan, keeping only reps who are salespeople at this company. Audited. */
export async function saveCommissionPlan(
  tx: TenantTx,
  raw: Partial<CommissionPlan>,
  actorUserId: string,
): Promise<CommissionPlan> {
  const plan = normalizeCommissionPlan(raw);
  const ids = plan.repRates.map((r) => r.userId);
  const ours = ids.length
    ? (
        await tx.query<{ user_id: string }>(
          "SELECT user_id FROM memberships WHERE user_id = ANY($1::uuid[]) AND role <> 'crew'",
          [ids],
        )
      ).map((r) => r.user_id)
    : [];
  const kept = { ...plan, repRates: plan.repRates.filter((r) => ours.includes(r.userId)) };
  await tx.query("UPDATE tenant_settings SET commission_plan = $1, updated_at = now()", [JSON.stringify(kept)]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, data) VALUES ($1, 'settings.commission_plan', 'tenant_settings', $2)",
    [actorUserId, JSON.stringify(kept)],
  );
  return kept;
}

/**
 * Works out the rep's commission from the company's plan and freezes it on the job, once, at the sale.
 * Later plan changes never change a sold job's commission.
 */
export async function freezeCommission(tx: TenantTx, jobId: string): Promise<CommissionTerms | null> {
  const job = await tx.one<{
    rep: string | null;
    origin: "company" | "self";
    price: number | null;
    key: string | null;
    terms: CommissionTerms | null;
    sold: SoldTerms | null;
    options: OptionQuote[] | null;
    settings: PricingSettings | null;
  }>(
    `SELECT j.sales_rep_id AS rep, j.lead_origin AS origin, j.base_price_cents AS price, j.selected_option_key AS key,
            j.commission_terms AS terms, j.sold_terms AS sold, q.options, q.settings
       FROM jobs j
       LEFT JOIN LATERAL (SELECT options, settings FROM quotes WHERE job_id = j.id ORDER BY created_at DESC LIMIT 1) q ON true
      WHERE j.id = $1 FOR UPDATE OF j`,
    [jobId],
  );
  if (job === null || job.price === null) return null;
  if (job.terms) return job.terms;
  const option = job.options?.find((o) => o.key === job.key) ?? null;
  if (option === null || job.settings === null) return null;
  const terms = commissionFor(await getCommissionPlan(tx), {
    repId: job.rep,
    selfGenerated: job.origin === "self",
    priceCents: job.price,
    directCents: option.directCents,
    overrideCents: job.sold?.overrideCents ?? option.overrideCents,
    pricingRate: job.settings.commissionRate,
  });
  // No salesperson, no commission.
  const frozen = job.rep === null ? { ...terms, commissionCents: 0, why: "no salesperson" } : terms;
  await tx.query("UPDATE jobs SET commission_terms = $2 WHERE id = $1", [jobId, JSON.stringify(frozen)]);
  return frozen;
}
