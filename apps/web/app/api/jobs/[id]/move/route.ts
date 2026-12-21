import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { afterInvoiced, afterSold, recordStageChange } from "@reroof/db";
import { canMove, STAGE_LABELS, type Stage } from "@reroof/workflow";
import { loadSnapshot, todayIn } from "@/lib/jobs";
import { appUrl, currentWorkingUser, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Moves a job to its next stage, only if the stage's gate allows it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });

  const form = await request.formData();
  const to = String(form.get("to") ?? "") as Stage;
  const from = String(form.get("from") ?? "");
  const back = (query: string) => NextResponse.redirect(new URL(`/jobs/${id}?${query}`, request.url), 303);
  if (!(to in STAGE_LABELS)) return back("m=unknown");

  const outcome = await inDivision(user, async (tx) => {
    if (!can(user.role, "jobs.view_all")) {
      const mine = await tx.one("SELECT 1 FROM jobs WHERE id = $1 AND sales_rep_id = $2", [id, user.userId]);
      if (mine === null) return { kind: "missing" as const };
    }
    const loaded = await loadSnapshot(tx, id);
    if (loaded === null) return { kind: "missing" as const };
    if (loaded.snapshot.stage !== from) return { kind: "stale" as const };
    const check = canMove(loaded.snapshot, to, loaded.settings, todayIn(loaded.timeZone));
    if (!check.ok) return { kind: "blocked" as const, problems: check.problems };
    await recordStageChange(tx, { jobId: id, from, to, warnings: check.warnings, actorUserId: user.userId });
    // Sold sets off the order: the PO and the messages to the supplier, rep and homeowner.
    if (to === "sold") {
      await afterSold(tx, {
        jobId: id,
        actorUserId: user.userId,
        today: todayIn(loaded.timeZone),
        appUrl: appUrl(request),
      });
    }
    // Invoiced makes the final invoice and queues it for the homeowner.
    if (to === "invoiced") {
      await afterInvoiced(tx, {
        jobId: id,
        actorUserId: user.userId,
        today: todayIn(loaded.timeZone),
        appUrl: appUrl(request),
      });
    }
    return { kind: "moved" as const };
  });

  switch (outcome.kind) {
    case "missing":
      return new NextResponse("Not found", { status: 404 });
    case "stale":
      return back("m=stale");
    case "blocked":
      return back(`m=blocked&to=${to}&p=${encodeURIComponent(JSON.stringify(outcome.problems))}`);
    case "moved":
      return back(`m=moved&to=${to}`);
  }
}
