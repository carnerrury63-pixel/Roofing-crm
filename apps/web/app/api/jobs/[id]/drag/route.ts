import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import {
  MILESTONE_LABELS,
  MILESTONES,
  milestoneOf,
  nextStages,
  stageLabelsFor,
  type Milestone,
  type Stage,
  type Track,
} from "@reroof/workflow";
import { UUID } from "@/lib/jobs";
import { moveJob } from "@/lib/move";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * A card dropped on another pipeline column. The job moves to its next stage in that column,
 * through the same gates as the job page. Columns can't be skipped.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const user = await currentWorkingUser();
  const STAGE_LABELS = stageLabelsFor(user?.division);
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return NextResponse.json({ error: "You can't move jobs." }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { to?: unknown };
  const target = body.to as Milestone;
  if (!MILESTONES.includes(target)) return NextResponse.json({ error: "Unknown column." }, { status: 400 });

  const result = await inDivision(user, async (tx) => {
    const job = await tx.one<{ stage: Stage; track: Track }>("SELECT stage, track FROM jobs WHERE id = $1", [id]);
    if (job === null) return { status: 404, error: "Not found" } as const;
    if (milestoneOf(job.stage) === target) return { status: 200, moved: false } as const;
    const options = nextStages(job).filter((s) => milestoneOf(s) === target);
    const to = options[0];
    if (to === undefined) {
      const next = nextStages(job).filter((s) => s !== "lost");
      return {
        status: 409,
        error: next.length
          ? `This job is at ${STAGE_LABELS[job.stage]}. Its next step is ${next.map((s) => STAGE_LABELS[s]).join(" or ")}, so it can't jump to ${MILESTONE_LABELS[target]}.`
          : `This job can't move from ${STAGE_LABELS[job.stage]}.`,
      } as const;
    }
    const outcome = await moveJob(tx, user, { jobId: id, from: job.stage, to, appUrl: appUrl(request) });
    if (outcome.kind === "missing") return { status: 404, error: "Not found" } as const;
    if (outcome.kind === "stale") return { status: 409, error: "Someone else just moved this job. Reload." } as const;
    if (outcome.kind === "blocked") {
      return { status: 409, error: `Can't move to ${STAGE_LABELS[to]} yet: ${outcome.problems.join(" ")}` } as const;
    }
    return { status: 200, moved: true, stage: to, label: STAGE_LABELS[to], warnings: outcome.warnings } as const;
  });
  const { status, ...rest } = result;
  return NextResponse.json(rest, { status });
}
