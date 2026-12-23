import { NextResponse } from "next/server";
import { withReportLink } from "@/lib/pick";
import { buildReport, loadReport, reportFileName } from "@/lib/photo-report-data";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The shared photo report PDF. No sign-in: the link is the key, and it expires or can be turned off. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const url = new URL(request.url);
  const part = Number.parseInt(url.searchParams.get("part") ?? "1", 10) || 1;
  const report = await withReportLink(token, (tx, link) => loadReport(tx, link.jobId, link.photoIds, link.title));
  if (!report || report.photos.length === 0) return new NextResponse("This link doesn't work.", { status: 404 });
  const bytes = await buildReport(report, part);
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${url.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="${reportFileName(report, part)}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
