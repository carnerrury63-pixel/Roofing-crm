import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { jobDocument, jobDocumentSignature } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const user = await currentWorkingUser();
  if (user === null) return new NextResponse("Not found", { status: 404 });
  const { id, docId } = await params;
  const who = new URL(request.url).searchParams.get("who") === "company" ? "company" : "homeowner";
  if (!UUID.test(id) || !UUID.test(docId)) return new NextResponse("Not found", { status: 404 });
  const bytes = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const d = await jobDocument(tx, docId);
    return d && d.jobId === id ? jobDocumentSignature(tx, d.id, who) : null;
  });
  if (!bytes) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
