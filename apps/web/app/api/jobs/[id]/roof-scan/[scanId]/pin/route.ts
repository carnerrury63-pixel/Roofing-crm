import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { finishRoofScan, placeRoofPin } from "@reroof/db";
import { measurePinned } from "@reroof/roof";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { roofScanOpenTo } from "@/lib/product";
import { lineUpPhoto } from "@/lib/roof-photo";
import { roofRun } from "@/lib/roof-run";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
/** The measuring runs after the page has answered, inside this same call. */
export const maxDuration = 300;

/** The person tapped their house. Measures the roof under the pin; the result is saved on the job. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; scanId: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit") || !roofScanOpenTo(user)) return new NextResponse("Forbidden", { status: 403 });
  const { id, scanId } = await params;
  const form = await request.formData();
  const read = (k: string) => {
    const raw = form.get(k);
    return typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  };
  const pin = { x: read("x"), y: read("y") };
  if (!UUID.test(id) || !UUID.test(scanId) || !Number.isFinite(pin.x) || !Number.isFinite(pin.y)) {
    return new NextResponse("Bad request", { status: 400 });
  }
  const spot = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return false;
    return placeRoofPin(tx, { jobId: id, scanId, ...pin, actorUserId: user.userId });
  });
  if (spot === false) return new NextResponse("Not found", { status: 404 });
  // Null: a second tap while the first is already measuring. Just show the page.
  if (spot !== null) {
    roofRun(user, scanId, async () => {
      const found = await lineUpPhoto(await measurePinned(spot, pin, { address: spot.address }));
      await inDivision(user, (tx) => finishRoofScan(tx, { id: scanId, ...found }));
    });
  }
  return NextResponse.redirect(new URL(`/jobs/${id}#roof-scan`, request.url), 303);
}
