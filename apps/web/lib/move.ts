import "server-only";
import { can } from "@reroof/auth";
import {
  afterInvoiced,
  agreementProblem,
  afterSold,
  freezeCommission,
  cancelJobMessages,
  getApprovalRules,
  recordStageChange,
  type TenantTx,
} from "@reroof/db";
import { canMove, isBackward, nextStages, overrideProblem, type JobSnapshot, type Stage } from "@reroof/workflow";
import { loadSnapshot, todayIn, UUID } from "./jobs";
import type { WorkingUser } from "./server";

export type MoveOutcome =
  | { kind: "missing" }
  | { kind: "stale" }
  | { kind: "blocked"; problems: string[] }
  | { kind: "moved"; warnings: string[]; overridden?: boolean };

/**
 * The one way a job changes stage: checks who's asking, re-reads the job, asks the gate,
 * records the move, and runs what that stage sets off (the order at Sold, the invoice at Invoiced).
 */
export async function moveJob(
  tx: TenantTx,
  user: WorkingUser,
  input: { jobId: string; from: string; to: Stage; appUrl: string; override?: string },
): Promise<MoveOutcome> {
  if (!UUID.test(input.jobId)) return { kind: "missing" };
  // Lock the job first so two moves at once take turns: the second one then sees the new stage
  // and gets "stale" instead of an error page.
  await tx.query("SELECT 1 FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (!can(user.role, "jobs.view_all")) {
    const mine = await tx.one("SELECT 1 FROM jobs WHERE id = $1 AND sales_rep_id = $2", [input.jobId, user.userId]);
    if (mine === null) return { kind: "missing" };
  }
  const loaded = await loadSnapshot(tx, input.jobId);
  if (loaded === null) return { kind: "missing" };
  if (loaded.snapshot.stage !== input.from) return { kind: "stale" };
  const today = todayIn(loaded.timeZone);
  const check = canMove(loaded.snapshot, input.to, loaded.settings, today);
  // A company can require the homeowner's signature on the CRM's agreement before Sold. Never overridable.
  if (input.to === "sold") {
    const unsigned = await agreementProblem(tx, input.jobId);
    if (unsigned) return { kind: "blocked", problems: [...check.problems, unsigned] };
  }
  let warnings = check.warnings;
  let overridden = false;
  if (!check.ok) {
    // A manager may push past some steps with a written reason; it's kept on the job's history.
    const reason = (input.override ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
    if (input.override === undefined) return { kind: "blocked", problems: check.problems };
    // Never past "can't go from X to Y": only the requirements of an allowed next step.
    if (!nextAllowed(loaded.snapshot, input.to)) return { kind: "blocked", problems: check.problems };
    const rules = await getApprovalRules(tx);
    const problem = overrideProblem({
      allowed: rules.overrideRoles.includes(user.role),
      to: input.to,
      reason,
      stages: rules.overridableStages,
    });
    if (problem) return { kind: "blocked", problems: [...check.problems, problem] };
    warnings = [...check.warnings, ...check.problems.map((p) => `Overridden: ${p}`), `Override reason: ${reason}`];
    overridden = true;
    await tx.query(
      "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.override', 'job', $2, $3)",
      [user.userId, input.jobId, JSON.stringify({ from: input.from, to: input.to, skipped: check.problems, reason })],
    );
  }
  await recordStageChange(tx, {
    jobId: input.jobId,
    from: input.from,
    to: input.to,
    warnings,
    actorUserId: user.userId,
  });
  if (input.to === "sold") {
    // Restoration has no shingle order or install-date offer: the sale just locks in the commission.
    if (tx.division === "restoration") await freezeCommission(tx, input.jobId);
    else await afterSold(tx, { jobId: input.jobId, actorUserId: user.userId, today, appUrl: input.appUrl });
  }
  if (input.to === "lost") await cancelJobMessages(tx, input.jobId);
  if (input.to === "invoiced") {
    await afterInvoiced(tx, { jobId: input.jobId, actorUserId: user.userId, today, appUrl: input.appUrl });
  }
  return { kind: "moved", warnings, overridden };
}

/** Early stages that follow on their own once the work behind them is done. */
const CATCH_UP: Partial<Record<Stage, Stage>> = {
  lead: "needs_measurement",
  needs_measurement: "measured",
};

/**
 * Moves a job forward through the early stages its measurement already satisfies, so entering
 * and checking a measurement lands the job on Measured without tapping through each stage.
 * Each step still goes through the gate; it stops at the first one that isn't met.
 */
export async function catchUpStage(
  tx: TenantTx,
  user: WorkingUser,
  input: { jobId: string; appUrl: string },
): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const loaded = await loadSnapshot(tx, input.jobId);
    if (loaded === null) return;
    const from = loaded.snapshot.stage;
    const to = CATCH_UP[from];
    if (to === undefined) return;
    const result = await moveJob(tx, user, { jobId: input.jobId, from, to, appUrl: input.appUrl });
    if (result.kind !== "moved") return;
  }
}

function nextAllowed(job: JobSnapshot, to: Stage): boolean {
  return nextStages(job).includes(to);
}

/**
 * Moves a job on when the thing just done is what the next step was waiting for: the quote is built
 * (Presented), the deposit is in (Ready to schedule), the crew and date are set (Scheduled), or the
 * salesperson tapped "Save and mark Sold". Only the steps named here, only forward, and every one
 * still goes through its normal check, so nothing gets skipped.
 */
export async function advanceTo(
  tx: TenantTx,
  user: WorkingUser,
  input: { jobId: string; appUrl: string; steps: Stage[] },
): Promise<Stage | null> {
  let moved: Stage | null = null;
  for (let i = 0; i < input.steps.length; i++) {
    const loaded = await loadSnapshot(tx, input.jobId);
    if (loaded === null) return moved;
    const from = loaded.snapshot.stage;
    const to = input.steps.find((s) => nextStages(loaded.snapshot).includes(s) && !isBackward(from, s));
    if (to === undefined) return moved;
    const result = await moveJob(tx, user, { jobId: input.jobId, from, to, appUrl: input.appUrl });
    if (result.kind !== "moved") return moved;
    moved = to;
  }
  return moved;
}
