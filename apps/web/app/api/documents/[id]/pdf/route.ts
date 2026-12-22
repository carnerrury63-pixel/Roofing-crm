import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { documentTemplatePdf } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** A company's uploaded document, as they uploaded it, for people who sell or manage settings. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentWorkingUser();
  if (user === null || !(can(user.role, "quotes.create") || can(user.role, "settings.manage"))) {
    return new NextResponse("Not found", { status: 404 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const pdf = await inDivision(user, (tx) => documentTemplatePdf(tx, id));
  if (pdf === null) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(pdf.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pdf.name.replace(/[^\w.\- ]/g, "_")}"`,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
