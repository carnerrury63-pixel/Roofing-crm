import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { queueInstallDates } from "@reroof/db";
import { mayOpenJob, todayIn } from "@/lib/jobs";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Offers the homeowner fresh install dates (the old link stops working). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "schedule.manage")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1", [id]);
    if (!job || ["lead", "needs_measurement", "measured", "presented", "lost", "closed"].includes(job.stage)) {
      return { ok: false, problem: "Install dates are offered after the job is sold.", link: null };
    }
    const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
    return queueInstallDates(tx, {
      jobId: id,
      today: todayIn(tz?.time_zone ?? "America/Chicago"),
      appUrl: appUrl(request),
      actorUserId: user.userId,
    });
  });
  if (result === null) return new NextResponse("Not found", { status: 404 });
  const url = new URL(`/jobs/${id}`, request.url);
  if (result.ok) url.searchParams.set("m", "dates");
  else url.searchParams.set("dp", result.problem ?? "Couldn't offer dates.");
  url.hash = "install";
  return NextResponse.redirect(url, 303);
}
