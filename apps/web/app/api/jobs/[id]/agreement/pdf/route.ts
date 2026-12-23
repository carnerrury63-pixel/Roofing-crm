import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { agreementPdf } from "@/lib/agreement-pdf";
import { mayOpenJob, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The agreement as a PDF: the work and price, the terms or the company's own contract, and the signature. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentWorkingUser();
  if (user === null || !can(user.role, "prices.view")) return new NextResponse("Not found", { status: 404 });
  const { id } = await params;
  const wanted = new URL(request.url).searchParams.get("a");
  if (!UUID.test(id) || (wanted && !UUID.test(wanted))) return new NextResponse("Not found", { status: 404 });
  const pdf = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    return agreementPdf(tx, id, wanted);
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
