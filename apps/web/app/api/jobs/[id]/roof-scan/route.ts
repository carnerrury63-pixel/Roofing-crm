import { after, NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { failRoofScan, finishRoofScan, startRoofScan } from "@reroof/db";
import { RoofDataError, scanProperty } from "@reroof/roof";
import { roofScanOpenTo } from "@/lib/product";
import { mayOpenJob } from "@/lib/jobs";
import { currentWorkingUser, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
/** The measuring runs after the page has answered, inside this same call. */
export const maxDuration = 300;

/** Starts an automatic roof measurement. The person can leave the page; the result is saved on the job. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  if (!can(user.role, "jobs.edit") || user.division !== "roofing" || !roofScanOpenTo(user))
    return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  const started = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    return startRoofScan(tx, { jobId: id, actorUserId: user.userId });
  });
  if (started === null || (!started.ok && started.reason === "not_found")) {
    return new NextResponse("Not found", { status: 404 });
  }
  if (started.ok) {
    after(async () => {
      try {
        const { report, photo } = await scanProperty(started.address);
        await inDivision(user, (tx) => finishRoofScan(tx, { id: started.id, report, photo }));
      } catch (e) {
        // Our own reasons are safe to show; anything else is logged without the address.
        const known = e instanceof RoofDataError;
        // eslint-disable-next-line no-console -- the only trace of an unexpected failure in the background
        if (!known) console.error("roof scan failed", started.id, e);
        const problem = known ? e.message : "Something went wrong while measuring. Try again.";
        await inDivision(user, (tx) => failRoofScan(tx, { id: started.id, problem }));
      }
    });
  }
  const back = new URL(`/jobs/${id}`, request.url);
  if (!started.ok && started.reason !== "busy") back.searchParams.set("rs", started.reason);
  back.hash = "roof-scan";
  return NextResponse.redirect(back, 303);
}
