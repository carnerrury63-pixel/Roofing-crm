import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { createReportLink, revokeReportLink } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { buildReport, loadReport, reportFileName } from "@/lib/photo-report-data";
import { currentWorkingUser, inDivision, pageOrigin, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const idList = (raw: string | null) =>
  (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => UUID.test(s))
    .slice(0, 500);

/** The job's photo report as a PDF. ?ids= picks photos; ?part= for big jobs. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentWorkingUser();
  const { id } = await params;
  if (user === null || !UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const url = new URL(request.url);
  const part = Number.parseInt(url.searchParams.get("part") ?? "1", 10) || 1;
  const report = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    return loadReport(tx, id, idList(url.searchParams.get("ids")), "Photo report");
  });
  if (report === null) return new NextResponse("Not found", { status: 404 });
  if (report.photos.length === 0) return new NextResponse("No photos on this job yet.", { status: 404 });
  const bytes = await buildReport(report, part);
  const download = url.searchParams.get("download") === "1";
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${reportFileName(report, part)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Makes a share link (answers with the link once) or turns one off. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "photos.add")) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "That job wasn't found." }, { status: 404 });
  const f = await request.formData();
  const action = String(f.get("action") ?? "");
  const out = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return { problem: "That job wasn't found." };
    }
    if (action === "make") {
      return createReportLink(tx, {
        jobId: id,
        photoIds: idList(String(f.get("ids") ?? "")),
        title: String(f.get("title") ?? ""),
        days: Number(f.get("days") ?? 30),
        userId: user.userId,
      });
    }
    if (action === "off") {
      const link = String(f.get("link") ?? "");
      if (!UUID.test(link)) return { problem: "That link wasn't found." };
      const problem = await revokeReportLink(tx, id, link, user.userId);
      return problem ? { problem } : { off: true as const };
    }
    return { problem: "Unknown action." };
  });
  const wantsJson = (request.headers.get("accept") ?? "").includes("application/json");
  if ("problem" in out) {
    if (wantsJson) return NextResponse.json({ error: out.problem ?? "Something went wrong." }, { status: 400 });
    const back = new URL(`/jobs/${id}`, request.url);
    back.searchParams.set("rpe", out.problem ?? "Something went wrong.");
    back.hash = "photos";
    return NextResponse.redirect(back, 303);
  }
  if ("token" in out) {
    const link = `${await pageOrigin()}/r/${out.token}`;
    return NextResponse.json({ ok: true, link });
  }
  if (wantsJson) return NextResponse.json({ ok: true });
  const back = new URL(`/jobs/${id}`, request.url);
  back.searchParams.set("rpm", "off");
  back.hash = "photos";
  return NextResponse.redirect(back, 303);
}
