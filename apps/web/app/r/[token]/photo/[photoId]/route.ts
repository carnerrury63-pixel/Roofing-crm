import { NextResponse } from "next/server";
import { jobPhoto } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { withReportLink } from "@/lib/pick";

export const dynamic = "force-dynamic";

/** One photo from a shared report, only if the link is live and the photo is part of it. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; photoId: string }> }) {
  const { token, photoId } = await params;
  if (!UUID.test(photoId)) return new NextResponse("Not found", { status: 404 });
  const size = new URL(request.url).searchParams.get("size") === "thumb" ? "thumb" : "full";
  const photo = await withReportLink(token, async (tx, link) => {
    if (link.photoIds.length && !link.photoIds.includes(photoId)) return null;
    const p = await jobPhoto(tx, photoId, size);
    return p && p.jobId === link.jobId ? p : null;
  });
  if (!photo) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(photo.bytes), {
    headers: {
      "Content-Type": photo.type,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
