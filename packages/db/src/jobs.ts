import type { TenantTx } from "./tenant-db.js";
import { allocateJobNumber } from "./job-numbers.js";

export type NewLead = {
  customer: { name: string; email?: string; phone?: string; locale?: "en" | "es" };
  property: { street: string; city: string; state: string; zip: string; marketId?: string };
  track: "retail" | "insurance";
  source?: string;
  salesRepId?: string;
  isDemo?: boolean;
  actorUserId?: string;
};

/** A new lead: customer, property and job in one transaction. No job number yet. */
export async function createLead(tx: TenantTx, lead: NewLead): Promise<{ jobId: string; customerId: string }> {
  const customer = await tx.one<{ id: string }>(
    `INSERT INTO customers (name, email, phone, locale, is_demo) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      lead.customer.name.trim(),
      lead.customer.email?.trim().toLowerCase() || null,
      lead.customer.phone ?? null,
      lead.customer.locale ?? "en",
      lead.isDemo ?? false,
    ],
  );
  if (customer === null) throw new Error("Customer insert returned nothing.");
  const property = await tx.one<{ id: string }>(
    `INSERT INTO properties (customer_id, street, city, state, zip, market_id)
     VALUES ($1, $2, $3, upper($4), $5, $6) RETURNING id`,
    [
      customer.id,
      lead.property.street.trim(),
      lead.property.city.trim(),
      lead.property.state.trim(),
      lead.property.zip.trim(),
      lead.property.marketId ?? null,
    ],
  );
  if (property === null) throw new Error("Property insert returned nothing.");
  const job = await tx.one<{ id: string }>(
    `INSERT INTO jobs (customer_id, property_id, track, source, sales_rep_id, is_demo)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [customer.id, property.id, lead.track, lead.source ?? "manual", lead.salesRepId ?? null, lead.isDemo ?? false],
  );
  if (job === null) throw new Error("Job insert returned nothing.");
  await tx.query(
    "INSERT INTO stage_events (job_id, from_stage, to_stage, actor_user_id) VALUES ($1, NULL, 'lead', $2)",
    [job.id, lead.actorUserId ?? null],
  );
  return { jobId: job.id, customerId: customer.id };
}

/**
 * Records a stage change the workflow rules already allowed. Moving to Sold assigns the
 * next job number in the same transaction. The row lock stops two people moving one job at once.
 */
export async function recordStageChange(
  tx: TenantTx,
  input: { jobId: string; from: string; to: string; warnings?: string[]; actorUserId?: string },
): Promise<{ jobNumber: number | null }> {
  const current = await tx.one<{ stage: string; job_number: number | null }>(
    "SELECT stage, job_number FROM jobs WHERE id = $1 FOR UPDATE",
    [input.jobId],
  );
  if (current === null) throw new Error("That job wasn't found.");
  if (current.stage !== input.from) throw new Error("Someone else just moved this job. Reload and try again.");
  let jobNumber = current.job_number;
  if (input.to === "sold" && jobNumber === null) jobNumber = await allocateJobNumber(tx);
  // A custom status belongs to one stage, so moving clears it.
  await tx.query("UPDATE jobs SET stage = $2, job_number = $3, status_id = NULL, updated_at = now() WHERE id = $1", [
    input.jobId,
    input.to,
    jobNumber,
  ]);
  await tx.query(
    "INSERT INTO stage_events (job_id, from_stage, to_stage, actor_user_id, warnings) VALUES ($1, $2, $3, $4, $5)",
    [input.jobId, input.from, input.to, input.actorUserId ?? null, input.warnings ?? []],
  );
  return { jobNumber };
}
