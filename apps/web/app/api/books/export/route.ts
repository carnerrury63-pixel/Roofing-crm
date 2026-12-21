import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { booksCsv, booksSummary } from "@reroof/db";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The Books table as a spreadsheet file (opens in Excel or Google Sheets). */
export async function GET(request: Request) {
  const user = await currentWorkingUser();
  if (user === null || !can(user.role, "books.view")) return new NextResponse("Forbidden", { status: 403 });
  const q = new URL(request.url).searchParams;
  const from = q.get("from") ?? "";
  const to = q.get("to") ?? "";
  if (!DATE.test(from) || !DATE.test(to) || from > to) return new NextResponse("Pick a date range.", { status: 400 });
  const summary = await inDivision(user, (tx) => booksSummary(tx, { from, to }));
  return new NextResponse(booksCsv(summary), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="books-${from}-to-${to}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
