import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { agreementById, agreementSignature } from "@reroof/db";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The homeowner's signature image, for people who can open the job. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentWorkingUser();
  if (user === null) return new NextResponse("Not found", { status: 404 });
  const { id } = await params;
  const agreementId = new URL(request.url).searchParams.get("a") ?? "";
  if (!UUID.test(id) || !UUID.test(agreementId)) return new NextResponse("Not found", { status: 404 });
  const bytes = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const a = await agreementById(tx, agreementId);
    return a && a.jobId === id ? agreementSignature(tx, a.id) : null;
  });
  if (!bytes) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
