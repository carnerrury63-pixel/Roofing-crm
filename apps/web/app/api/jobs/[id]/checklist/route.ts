import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { CHECKLIST_KINDS, tickChecklist, type ChecklistKind } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Tick or untick one item on a job's inspection or install checklist. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const f = await request.formData();
  const kind = String(f.get("kind") ?? "") as ChecklistKind;
  const item = String(f.get("item") ?? "").slice(0, 40);
  if (!CHECKLIST_KINDS.includes(kind) || !/^[a-z0-9_]{1,40}$/.test(item))
    return new NextResponse("Bad request", { status: 400 });
  const problem = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id)))
      return "That job wasn't found.";
    return tickChecklist(tx, { jobId: id, kind, itemId: item, done: f.get("done") === "1", userId: user.userId });
  });
  const url = new URL(`/jobs/${id}`, request.url);
  if (problem) url.searchParams.set("ckp", problem);
  url.hash = `checklist-${kind}`;
  return NextResponse.redirect(url, 303);
}
