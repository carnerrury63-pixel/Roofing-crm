import { NextResponse } from "next/server";
import { crewCanOpen, jobPhoto } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentUser, inDivision, type WorkingUser } from "@/lib/server";

export const dynamic = "force-dynamic";

/** A job photo, for office people in the job's division or the crew assigned to it. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  if (user === null || user.division === null || !UUID.test(id)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const working = user as WorkingUser;
  const photo = await inDivision(working, async (tx) => {
    const q = new URL(request.url).searchParams;
    const p = await jobPhoto(tx, id, q.get("size") === "thumb" ? "thumb" : "full", {
      original: q.get("original") === "1",
    });
    if (p === null) return null;
    if (working.role === "crew" && !(await crewCanOpen(tx, working.userId, p.jobId))) return null;
    return p;
  });
  if (photo === null) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(photo.bytes), {
    headers: {
      "Content-Type": photo.type,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
