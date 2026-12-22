import { getSendRules } from "./catalog.js";
import { refreshSupplierMessages } from "./reps.js";
import type { TenantTx } from "./tenant-db.js";

export type OutboxSummary = {
  waiting: number;
  ready: number;
  needsSetup: number;
  failed: number;
  sent: number;
  cancelled: number;
  /** What's holding the "needs setup" messages, most common first. */
  setupReasons: { reason: string; count: number }[];
  /** Hours the oldest message waiting for approval has waited, or null. */
  oldestWaitingHours: number | null;
};

const HOMEOWNER_KINDS = ["homeowner_install_dates", "homeowner_invoice"];

/** Counts for the top of the outbox: what's waiting, what's stuck and why, what failed. */
export async function outboxSummary(tx: TenantTx): Promise<OutboxSummary> {
  const counts = await tx.query<{ status: string; n: string }>(
    "SELECT status, count(*) AS n FROM outbox GROUP BY status",
  );
  const n = (s: string) => Number(counts.find((c) => c.status === s)?.n ?? 0);
  const reasons = await tx.query<{ reason: string; n: string }>(
    `SELECT reason, count(*) AS n FROM outbox WHERE status = 'needs_setup' GROUP BY reason ORDER BY count(*) DESC, reason`,
  );
  const oldest = await tx.one<{ h: string | null }>(
    "SELECT floor(extract(epoch FROM now() - min(created_at)) / 3600)::text AS h FROM outbox WHERE status = 'waiting_approval'",
  );
  return {
    waiting: n("waiting_approval"),
    ready: n("ready"),
    needsSetup: n("needs_setup"),
    failed: n("failed"),
    sent: n("sent"),
    cancelled: n("cancelled"),
    setupReasons: reasons.map((r) => ({ reason: r.reason || "Something is missing", count: Number(r.n) })),
    oldestWaitingHours: oldest?.h == null ? null : Number(oldest.h),
  };
}

/**
 * Homeowner emails that were waiting for an address pick up the one now on the customer.
 * Texts stay where they are until texting is approved.
 */
export async function refreshHomeownerMessages(tx: TenantTx): Promise<number> {
  const rules = await getSendRules(tx);
  const rows = await tx.query<{ id: string; kind: keyof typeof rules; email: string | null; name: string }>(
    `SELECT o.id, o.kind, c.email, c.name FROM outbox o JOIN jobs j ON j.id = o.job_id JOIN customers c ON c.id = j.customer_id
      WHERE o.status = 'needs_setup' AND o.channel = 'email' AND o.kind = ANY($1::text[]) AND c.email IS NOT NULL`,
    [HOMEOWNER_KINDS],
  );
  for (const r of rows) {
    const approve = rules[r.kind] === "approve";
    await tx.query("UPDATE outbox SET to_address = $2, to_name = $3, status = $4, reason = $5 WHERE id = $1", [
      r.id,
      r.email,
      r.name,
      approve ? "waiting_approval" : "ready",
      approve ? "" : "Goes out once email or texting is connected.",
    ]);
  }
  return rows.length;
}

/** "Check again": every stuck message looks for the contact details it was missing. */
export async function recheckOutbox(tx: TenantTx, actorUserId: string): Promise<number> {
  const changed = (await refreshSupplierMessages(tx)) + (await refreshHomeownerMessages(tx));
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'outbox.recheck', 'outbox', NULL, $2)",
    [actorUserId, JSON.stringify({ changed })],
  );
  return changed;
}
