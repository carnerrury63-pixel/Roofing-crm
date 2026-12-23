import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { setChecklistItem, setJobStatus } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  const { id } = await params;
  if (!UUID.test(id) || !can(user.role, "jobs.progress")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const action = String(f.get("action") ?? "");
  const problem = await inDivision(user, async (tx) => {
    if (!can(user.role, "jobs.view_all")) {
      const mine = await tx.one("SELECT 1 FROM jobs WHERE id = $1 AND sales_rep_id = $2", [id, user.userId]);
      if (mine === null) return "That job wasn't found.";
    }
    if (action === "set") {
      const raw = String(f.get("status") ?? "");
      return setJobStatus(tx, { jobId: id, statusId: UUID.test(raw) ? raw : null, actorUserId: user.userId });
    }
    if (action === "tick") {
      return setChecklistItem(tx, {
        jobId: id,
        item: String(f.get("item") ?? "").slice(0, 200),
        done: f.get("done") === "1",
        actorUserId: user.userId,
      });
    }
    return "Unknown action.";
  });
  const url = new URL(`/jobs/${id}`, request.url);
  if (problem) url.searchParams.set("sp", problem);
  url.hash = "status";
  return NextResponse.redirect(url, 303);
}
