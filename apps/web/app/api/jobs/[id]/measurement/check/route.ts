import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { checkMeasurement } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The office check. Done by office roles (anyone who sees every job), not the salesperson. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  if (!can(user.role, "jobs.edit") || !can(user.role, "jobs.view_all")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const { id } = await params;
  const form = await request.formData();
  const measurementId = String(form.get("measurement") ?? "");
  if (!UUID.test(measurementId)) return new NextResponse("Bad request", { status: 400 });
  const done = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: true }, id))) return null;
    return checkMeasurement(tx, { jobId: id, measurementId, actorUserId: user.userId });
  });
  if (done === null) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(new URL(`/jobs/${id}?m=${done ? "checked" : "stale"}#measurement`, request.url), 303);
}
