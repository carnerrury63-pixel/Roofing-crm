import type { TenantTx } from "./tenant-db.js";

/** First Re-Roof job number for every tenant. */
export const FIRST_JOB_NUMBER = 1001;

/**
 * Next plain job number for the current tenant: 1001, 1002, ... Assigned at Sold.
 * Safe under concurrency (row lock on the tenant's counter) and never duplicated.
 * The counter moves inside the caller's transaction, so a sale that rolls back
 * gives its number back and the sequence stays gap-free.
 */
export async function allocateJobNumber(tx: TenantTx): Promise<number> {
  const row = await tx.one<{ n: string }>("SELECT app.next_counter('job_number', $1) AS n", [FIRST_JOB_NUMBER]);
  if (row === null) throw new Error("Job number allocation returned nothing.");
  return Number(row.n);
}
