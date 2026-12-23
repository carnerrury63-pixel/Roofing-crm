import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { getRoofScan } from "@reroof/db";
import { photoTile, PIN_TILES } from "@reroof/roof";
import { roofScanOpenTo } from "@/lib/product";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** One square of aerial photo beside the first one, so a person can move around the neighborhood. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; scanId: string }> }) {
  const user = await currentWorkingUser();
  const { id, scanId } = await params;
  if (user === null || !roofScanOpenTo(user) || !UUID.test(id) || !UUID.test(scanId)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const query = new URL(request.url).searchParams;
  const [col, row] = [Number(query.get("col") ?? NaN), Number(query.get("row") ?? NaN)];
  if (![col, row].every((n) => Number.isInteger(n) && Math.abs(n) <= PIN_TILES)) {
    return new NextResponse("Bad request", { status: 400 });
  }
  const scan = await inDivision(user, async (tx) =>
    (await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))
      ? getRoofScan(tx, id, scanId)
      : null,
  );
  if (!scan?.located) return new NextResponse("Not found", { status: 404 });
  let photo: Uint8Array;
  try {
    photo = await photoTile(scan.located, col, row);
  } catch (e) {
    // eslint-disable-next-line no-console -- the only trace of why a square is missing
    console.error("roof map square failed", scanId, e instanceof Error ? e.message : e);
    return new NextResponse("Photo unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  return new NextResponse(new Uint8Array(photo), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
