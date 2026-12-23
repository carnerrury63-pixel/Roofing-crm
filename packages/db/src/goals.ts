// Monthly sales goals: one for the company and one per salesperson, in the current division.
import type { TenantTx } from "./tenant-db.js";

export type SalesGoals = { companyCents: number | null; reps: Record<string, number> };

export async function getSalesGoals(tx: TenantTx): Promise<SalesGoals> {
  const rows = await tx.query<{ user_id: string | null; monthly_cents: string }>(
    "SELECT user_id, monthly_cents FROM sales_goals",
  );
  const goals: SalesGoals = { companyCents: null, reps: {} };
  for (const r of rows) {
    if (r.user_id === null) goals.companyCents = Number(r.monthly_cents);
    else goals.reps[r.user_id] = Number(r.monthly_cents);
  }
  return goals;
}

const MAX = 10_000_000_000; // $100M a month

/**
 * Saves the goals. A blank goal removes it. Only people who sell in this division can have one.
 * Returns problems to show, or [] when saved.
 */
export async function saveSalesGoals(
  tx: TenantTx,
  input: { companyCents: number | null; reps: Record<string, number | null> },
  actor: string,
): Promise<string[]> {
  const problems: string[] = [];
  const bad = (c: number | null) => c !== null && (!Number.isInteger(c) || c <= 0 || c > MAX);
  if (bad(input.companyCents)) problems.push("The company goal must be a dollar amount above zero.");
  const sellers = new Set(
    (
      await tx.query<{ user_id: string }>(
        `SELECT m.user_id FROM memberships m
           JOIN membership_divisions md ON md.tenant_id = m.tenant_id AND md.user_id = m.user_id
          WHERE m.role IN ('owner', 'manager', 'sales') AND m.status IN ('active', 'invited') AND md.division = app.current_division()`,
      )
    ).map((r) => r.user_id),
  );
  for (const [id, cents] of Object.entries(input.reps)) {
    if (!sellers.has(id)) problems.push("A goal was set for someone who doesn't sell in this division.");
    else if (bad(cents)) problems.push("Each salesperson's goal must be a dollar amount above zero.");
  }
  if (problems.length) return [...new Set(problems)];
  const put = async (userId: string | null, cents: number | null) => {
    await tx.query("DELETE FROM sales_goals WHERE user_id IS NOT DISTINCT FROM $1", [userId]);
    if (cents !== null)
      await tx.query("INSERT INTO sales_goals (user_id, monthly_cents, updated_by) VALUES ($1, $2, $3)", [
        userId,
        cents,
        actor,
      ]);
  };
  await put(null, input.companyCents);
  for (const [id, cents] of Object.entries(input.reps)) await put(id, cents);
  return [];
}

/** How a month is going against its goal: share done, and where today's pace ends the month. */
export function goalProgress(soldCents: number, goalCents: number, today: string) {
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const paceCents = Math.round((soldCents / d) * daysInMonth);
  return {
    percent: Math.round((soldCents / goalCents) * 100),
    paceCents,
    onPace: paceCents >= goalCents,
    leftCents: Math.max(0, goalCents - soldCents),
    daysLeft: daysInMonth - d,
  };
}
