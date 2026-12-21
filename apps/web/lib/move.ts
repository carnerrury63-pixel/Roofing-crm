import "server-only";
import { can } from "@reroof/auth";
import { afterInvoiced, afterSold, recordStageChange, type TenantTx } from "@reroof/db";
import { canMove, type Stage } from "@reroof/workflow";
import { loadSnapshot, todayIn } from "./jobs";
import type { WorkingUser } from "./server";

export type MoveOutcome =
  | { kind: "missing" }
  | { kind: "stale" }
  | { kind: "blocked"; problems: string[] }
  | { kind: "moved"; warnings: string[] };

/**
 * The one way a job changes stage: checks who's asking, re-reads the job, asks the gate,
 * records the move, and runs what that stage sets off (the order at Sold, the invoice at Invoiced).
 */
export async function moveJob(
  tx: TenantTx,
  user: WorkingUser,
  input: { jobId: string; from: string; to: Stage; appUrl: string },
): Promise<MoveOutcome> {
  if (!can(user.role, "jobs.view_all")) {
    const mine = await tx.one("SELECT 1 FROM jobs WHERE id = $1 AND sales_rep_id = $2", [input.jobId, user.userId]);
    if (mine === null) return { kind: "missing" };
  }
  const loaded = await loadSnapshot(tx, input.jobId);
  if (loaded === null) return { kind: "missing" };
  if (loaded.snapshot.stage !== input.from) return { kind: "stale" };
  const today = todayIn(loaded.timeZone);
  const check = canMove(loaded.snapshot, input.to, loaded.settings, today);
  if (!check.ok) return { kind: "blocked", problems: check.problems };
  await recordStageChange(tx, {
    jobId: input.jobId,
    from: input.from,
    to: input.to,
    warnings: check.warnings,
    actorUserId: user.userId,
  });
  if (input.to === "sold") {
    await afterSold(tx, { jobId: input.jobId, actorUserId: user.userId, today, appUrl: input.appUrl });
  }
  if (input.to === "invoiced") {
    await afterInvoiced(tx, { jobId: input.jobId, actorUserId: user.userId, today, appUrl: input.appUrl });
  }
  return { kind: "moved", warnings: check.warnings };
}
