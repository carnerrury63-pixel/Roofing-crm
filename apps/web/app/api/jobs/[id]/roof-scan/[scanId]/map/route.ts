import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { getRoofScan, roofScanMap } from "@reroof/db";
import { mapPhoto } from "@reroof/roof";
import { roofScanOpenTo } from "@/lib/product";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The wide photo behind the pin map: the one saved with the run, or a fresh one if that try missed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; scanId: string }> }) {
  const user = await currentWorkingUser();
  const { id, scanId } = await params;
  if (user === null || !roofScanOpenTo(user) || !UUID.test(id) || !UUID.test(scanId)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const found = await inDivision(user, async (tx) =>
    (await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))
      ? { scan: await getRoofScan(tx, id, scanId), saved: await roofScanMap(tx, id, scanId) }
      : null,
  );
  if (!found?.scan?.located) return new NextResponse("Not found", { status: 404 });
  let photo: Uint8Array;
  try {
    photo = found.saved ?? (await mapPhoto(found.scan.located));
  } catch (e) {
    // eslint-disable-next-line no-console -- the only trace of why the map is missing
    console.error("roof map photo failed", scanId, e instanceof Error ? e.message : e);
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
