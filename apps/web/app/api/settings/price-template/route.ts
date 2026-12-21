import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { ABC_MALARKEY_EXAMPLE_CSV, PRICE_LIST_TEMPLATE_CSV } from "@/lib/price-templates";
import { currentWorkingUser } from "@/lib/server";

export const dynamic = "force-dynamic";

/** A blank price list to fill in, or the ABC Malarkey example, as a spreadsheet file. Signed-in office only. */
export async function GET(request: Request) {
  const user = await currentWorkingUser();
  if (user === null || !can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const example = new URL(request.url).searchParams.get("kind") === "example";
  return new NextResponse(example ? ABC_MALARKEY_EXAMPLE_CSV : PRICE_LIST_TEMPLATE_CSV, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${example ? "abc-malarkey-price-list.csv" : "price-list-template.csv"}"`,
      "Cache-Control": "no-store",
    },
  });
}
