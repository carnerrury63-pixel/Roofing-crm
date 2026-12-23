import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { askForPin, finishRoofScan, startRoofScan } from "@reroof/db";
import { locateProperty, scanProperty } from "@reroof/roof";
import { roofScanOpenTo } from "@/lib/product";
import { mayOpenJob } from "@/lib/jobs";
import { lineUpPhoto } from "@/lib/roof-photo";
import { roofRun } from "@/lib/roof-run";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
/** The measuring runs after the page has answered, inside this same call. */
export const maxDuration = 300;

/** Starts an automatic roof measurement: finds the address and gets a photo for the person to tap the house on. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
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
    roofRun(user, started.id, async () => {
      const spot = await locateProperty(started.address);
      const { photo } = spot;
      if (photo !== null) {
        await inDivision(user, (tx) => askForPin(tx, { ...spot, id: started.id, photo }));
        return;
      }
      // No photo to tap on: measure what's near the address and let the person pick from the list.
      const found = await lineUpPhoto(await scanProperty(started.address));
      await inDivision(user, (tx) => finishRoofScan(tx, { id: started.id, ...found }));
    });
  }
  const back = new URL(`/jobs/${id}`, request.url);
  if (!started.ok && started.reason !== "busy") back.searchParams.set("rs", started.reason);
  back.hash = "roof-scan";
  return NextResponse.redirect(back, 303);
}
