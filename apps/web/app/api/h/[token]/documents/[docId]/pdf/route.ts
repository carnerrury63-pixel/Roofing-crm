import { NextResponse } from "next/server";
import { documentPdf } from "@/lib/document-pdf";
import { UUID } from "@/lib/jobs";
import { withPortal } from "@/lib/pick";

export const dynamic = "force-dynamic";

/** One of the homeowner's documents as a PDF, from their portal link. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; docId: string }> }) {
  const { token, docId } = await params;
  if (!UUID.test(docId)) return new NextResponse("Not found", { status: 404 });
  const pdf = await withPortal(token, async (tx, link) => {
    const voided = await tx.one<{ voided_at: Date | null }>(
      "SELECT voided_at FROM job_documents WHERE id = $1 AND job_id = $2",
      [docId, link.jobId],
    );
    if (!voided || voided.voided_at) return null;
    return documentPdf(tx, link.jobId, docId);
  });
  if (!pdf) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(pdf.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pdf.name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
