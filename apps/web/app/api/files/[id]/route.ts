import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { jobFile, jobFileBytes, removeJobFile, restoreJobFile, updateJobFile } from "@reroof/db";
import { dispositionHeader, mayRemoveFile, maySeeRemovedFiles } from "@/lib/files";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * Opens or downloads a kept file. PDFs, pictures and plain text open in the browser; everything else downloads.
 * Only people who can open the job get it, and nothing in a file can run on this site.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  if (!can(user.role, "jobs.edit")) return new NextResponse("Not found", { status: 404 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const got = await inDivision(user, async (tx) => {
    const found = await jobFileBytes(tx, id);
    if (!found) return null;
    if (
      !(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, found.file.jobId))
    ) {
      return null;
    }
    if (found.file.removedAt && !maySeeRemovedFiles(user.role)) return null;
    return found;
  });
  if (!got) return new NextResponse("Not found", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  const inline = got.look.opens && !download;
  const headers: Record<string, string> = {
    "Content-Type": got.look.contentType,
    "Content-Length": String(got.bytes.length),
    "Content-Disposition": dispositionHeader(inline ? "inline" : "attachment", got.file.name),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
  // Pictures and text can't carry anything that runs; the PDF viewer needs to be left alone to work.
  if (got.look.contentType !== "application/pdf")
    headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";
  return new NextResponse(new Uint8Array(got.bytes), { headers });
}

/** Renames, retypes, removes or puts back a file, then returns to the job's files. */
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
  const action = String(f.get("action") ?? "");
  const out = await inDivision(user, async (tx) => {
    const file = await jobFile(tx, id);
    if (!file) return null;
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, file.jobId))) {
      return null;
    }
    let problem: string | null;
    if (action === "update") {
      problem = await updateJobFile(
        tx,
        id,
        {
          name: String(f.get("name") ?? ""),
          category: String(f.get("category") ?? ""),
          note: String(f.get("note") ?? ""),
        },
        user.userId,
      );
    } else if (action === "remove") {
      if (!mayRemoveFile(user, file))
        return {
          jobId: file.jobId,
          problem: "Only the owner, a manager, the office or whoever added it can remove a file.",
        };
      problem = await removeJobFile(tx, id, String(f.get("why") ?? ""), user.userId);
    } else if (action === "restore") {
      if (!maySeeRemovedFiles(user.role))
        return { jobId: file.jobId, problem: "Only the owner or a manager can put a file back." };
      problem = await restoreJobFile(tx, id, user.userId);
    } else {
      problem = "Unknown action.";
    }
    return { jobId: file.jobId, problem, action };
  });
  if (!out) return new NextResponse("Not found", { status: 404 });
  const back = String(f.get("back") ?? "");
  const url = new URL(back === "files" ? "/files" : `/jobs/${out.jobId}`, request.url);
  if (out.problem) url.searchParams.set("fe", out.problem);
  else url.searchParams.set("fm", "action" in out ? String(out.action) : "");
  if (back !== "files") url.hash = "files";
  return NextResponse.redirect(url, 303);
}
