import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { prepareJobDocument, voidJobDocument } from "@reroof/db";
import { loadSnapshot, mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Write up one of the company's documents for this job (any number), or void one. */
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
  const action = f.get("action") === "void" ? "void" : "prepare";
  const r = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return { problems: ["That job wasn't found."], docId: null };
    }
    if (action === "void") {
      if (!can(user.role, "settings.manage") && user.role !== "manager")
        return { problems: ["Ask an owner or manager to void a document."], docId: null };
      const p = await voidJobDocument(tx, {
        jobId: id,
        documentId: String(f.get("doc") ?? ""),
        reason: String(f.get("reason") ?? "").slice(0, 300),
        actorUserId: user.userId,
      });
      return { problems: p ? [p] : [], docId: null };
    }
    const loaded = await loadSnapshot(tx, id);
    const made = await prepareJobDocument(tx, {
      jobId: id,
      templateId: String(f.get("template") ?? ""),
      today: todayIn(loaded?.timeZone ?? "America/Chicago"),
      depositRate: loaded?.settings.depositRate ?? 0.5,
      actorUserId: user.userId,
    });
    return made.ok ? { problems: [], docId: made.id } : { problems: made.problems, docId: null };
  });
  if (r.docId) return NextResponse.redirect(new URL(`/jobs/${id}/documents/${r.docId}`, request.url), 303);
  const url = new URL(`/jobs/${id}`, request.url);
  if (r.problems.length) url.searchParams.set("dcp", JSON.stringify(r.problems));
  else url.searchParams.set("m", "doc_voided");
  url.hash = "documents";
  return NextResponse.redirect(url, 303);
}
