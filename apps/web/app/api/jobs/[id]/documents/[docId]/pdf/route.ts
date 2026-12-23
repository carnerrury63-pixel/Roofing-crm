import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { documentPdf } from "@/lib/document-pdf";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The document as a PDF with the signatures on it, built fresh from what was frozen and signed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const user = await currentWorkingUser();
  if (user === null) return new NextResponse("Not found", { status: 404 });
  const { id, docId } = await params;
  if (!UUID.test(id) || !UUID.test(docId)) return new NextResponse("Not found", { status: 404 });
  const pdf = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    return documentPdf(tx, id, docId);
  });
  if (pdf === null) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(pdf.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pdf.name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
