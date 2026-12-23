import { NextResponse } from "next/server";
import { agreementPdf } from "@/lib/agreement-pdf";
import { withPortal } from "@/lib/pick";

export const dynamic = "force-dynamic";

/** The homeowner's agreement as a PDF, from their portal link. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const pdf = await withPortal(token, (tx, link) => agreementPdf(tx, link.jobId));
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
