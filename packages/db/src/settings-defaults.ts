import { DEFAULT_PRICING_SETTINGS } from "@reroof/pricing";
import { DEFAULT_CALENDAR, saveCalendar } from "./calendar.js";
import { savePricingSettings } from "./quotes.js";
import type { TenantTx } from "./tenant-db.js";

/** Company settings that can be put back to how a new company starts. Price lists, products and people are never touched. */
export const RESTORABLE = {
  pricing: "Pricing numbers: profit targets, commission, labor, waste, tax, deposit",
  calendar: "Install calendar: work days, jobs per day, lead time",
  messages: "Message sending: back to the starting choice for each message",
  agreement: "Agreement terms: back to the starter terms",
  checklists: "Checklists: back to the starting inspection and install items",
  commissions: "Commission plans: back to the Pricing commission % on the contract, payable at the sale",
  approvals:
    "Money and approval rules: owners and managers override, approve under the floor, credit and refund; reps discount to the floor",
} as const;
export type RestorableSection = keyof typeof RESTORABLE;

export function isRestorable(v: unknown): v is RestorableSection {
  return typeof v === "string" && v in RESTORABLE;
}

/** Puts one section back to the defaults a new company starts with. Saved quotes and sold jobs keep their frozen numbers. */
export async function restoreDefaults(
  tx: TenantTx,
  section: RestorableSection,
  actorUserId: string,
): Promise<string[]> {
  let problems: string[] = [];
  if (section === "pricing") problems = await savePricingSettings(tx, { ...DEFAULT_PRICING_SETTINGS }, actorUserId);
  if (section === "calendar") {
    problems = await saveCalendar(
      tx,
      {
        workDays: [...DEFAULT_CALENDAR.workDays],
        jobsPerDay: DEFAULT_CALENDAR.jobsPerDay,
        leadDays: DEFAULT_CALENDAR.leadDays,
      },
      actorUserId,
    );
  }
  if (section === "checklists") await tx.query("DELETE FROM company_checklists");
  if (section === "agreement") await tx.query("UPDATE tenant_settings SET agreement_terms = NULL, updated_at = now()");
  if (section === "commissions")
    await tx.query("UPDATE tenant_settings SET commission_plan = NULL, updated_at = now()");
  if (section === "approvals") await tx.query("UPDATE tenant_settings SET approval_rules = NULL, updated_at = now()");
  if (section === "messages") await tx.query("UPDATE tenant_settings SET send_rules = DEFAULT, updated_at = now()");
  if (problems.length === 0) {
    await tx.query(
      "INSERT INTO audit_log (actor_user_id, action, entity, data) VALUES ($1, 'settings.restore_defaults', 'tenant_settings', $2)",
      [actorUserId, JSON.stringify({ section })],
    );
  }
  return problems;
}
