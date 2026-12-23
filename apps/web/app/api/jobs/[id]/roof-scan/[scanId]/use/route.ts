import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { currentMeasurement, pickRoof, roofScanToForm } from "@reroof/db";
import { roofScanOpenTo } from "@/lib/product";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * "This is the right roof": fills the measurement form with its numbers. Nothing is saved as a
 * measurement until a person adds the pipes and layers and presses Save, then the office checks it.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; scanId: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit") || !roofScanOpenTo(user)) return new NextResponse("Forbidden", { status: 403 });
  const { id, scanId } = await params;
  const building = Number((await request.formData()).get("building"));
  if (!UUID.test(id) || !UUID.test(scanId) || !Number.isInteger(building)) {
    return new NextResponse("Bad request", { status: 400 });
  }
  const values = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const picked = await pickRoof(tx, { jobId: id, scanId, building, actorUserId: user.userId });
    return picked && roofScanToForm(picked.scan, picked.building, await currentMeasurement(tx, id));
  });
  if (values === null) return new NextResponse("Not found", { status: 404 });
  const back = new URL(`/jobs/${id}`, request.url);
  back.searchParams.set("mv", JSON.stringify(values));
  back.searchParams.set("m", "scanned");
  back.hash = "measurement";
  return NextResponse.redirect(back, 303);
}
