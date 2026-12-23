import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { assignCrew } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { advanceTo } from "@/lib/move";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "schedule.manage")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  const form = await request.formData();
  const crew = String(form.get("crew") ?? "");
  const problem = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return "That job wasn't found.";
    }
    const problem = await assignCrew(tx, {
      jobId: id,
      crewId: UUID.test(crew) ? crew : null,
      actorUserId: user.userId,
    });
    // Crew, supplier and install date all set: the job is Scheduled.
    if (problem === null) await advanceTo(tx, user, { jobId: id, appUrl: appUrl(request), steps: ["scheduled"] });
    return problem;
  });
  const url = new URL(`/jobs/${id}`, request.url);
  url.searchParams.set(problem ? "cp" : "m", problem ?? "crew");
  url.hash = "install";
  return NextResponse.redirect(url, 303);
}
