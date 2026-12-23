import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { removeRoomScan } from "@reroof/db";
import { currentWorkingUser, friendlyError, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Takes a scanned room off a Restoration job's estimate. The scan itself is kept. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; roomId: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id, roomId } = await params;
  if (!UUID.test(id) || !UUID.test(roomId)) return new NextResponse("Not found", { status: 404 });
  const back = (q: string) => NextResponse.redirect(new URL(`/jobs/${id}?${q}`, request.url), 303);
  try {
    await inDivision(user, async (tx) => {
      if (!can(user.role, "jobs.view_all")) {
        const mine = await tx.one("SELECT 1 FROM jobs WHERE id = $1 AND sales_rep_id = $2", [id, user.userId]);
        if (mine === null) throw new Error("That job wasn't found.");
      }
      await removeRoomScan(tx, { jobId: id, roomId, actorUserId: user.userId });
    });
    return back("m=room_removed");
  } catch (e) {
    return back(`m=room_error&p=${encodeURIComponent(friendlyError(e, "That room couldn't be removed."))}`);
  }
}
