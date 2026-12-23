import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { getRoofScan } from "@reroof/db";
import { nearbyHouses, RoofDataError, sameHouse } from "@reroof/roof";
import { roofScanOpenTo } from "@/lib/product";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** House numbers around the address, to draw on the photo. Shown only; never saved or used to contact anyone. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; scanId: string }> }) {
  const user = await currentWorkingUser();
  const { id, scanId } = await params;
  if (user === null || !roofScanOpenTo(user) || !UUID.test(id) || !UUID.test(scanId)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const scan = await inDivision(user, async (tx) =>
    (await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))
      ? getRoofScan(tx, id, scanId)
      : null,
  );
  if (!scan?.located) return new NextResponse("Not found", { status: 404 });
  try {
    const houses = await nearbyHouses(scan.located);
    // The job's own house, for a map that was started without it.
    const { address } = scan;
    const [own] = houses
      .filter((h) => sameHouse(address, h))
      .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    return NextResponse.json({ houses, own: own ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    // eslint-disable-next-line no-console -- the only trace of why the numbers are missing
    console.error("roof map house numbers failed", scanId, e instanceof Error ? e.message : e);
    const problem = e instanceof RoofDataError ? e.message : "The house number list didn't answer.";
    return NextResponse.json({ houses: [], problem }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
