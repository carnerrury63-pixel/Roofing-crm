import { normalizeApprovalRules, type ApprovalRules } from "@reroof/workflow";
import type { TenantTx } from "./tenant-db.js";

/** The company's money and approval rules, defaults filled in. */
export async function getApprovalRules(tx: TenantTx): Promise<ApprovalRules> {
  const row = await tx.one<{ approval_rules: Partial<ApprovalRules> | null }>(
    "SELECT approval_rules FROM tenant_settings",
  );
  return normalizeApprovalRules(row?.approval_rules ?? null);
}

/** Saves the rules after cleaning them (the owner is always kept in every list). Audited. */
export async function saveApprovalRules(
  tx: TenantTx,
  raw: Partial<ApprovalRules>,
  actorUserId: string,
): Promise<ApprovalRules> {
  const rules = normalizeApprovalRules(raw);
  await tx.query("UPDATE tenant_settings SET approval_rules = $1, updated_at = now()", [JSON.stringify(rules)]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, data) VALUES ($1, 'settings.approval_rules', 'tenant_settings', $2)",
    [actorUserId, JSON.stringify(rules)],
  );
  return rules;
}
