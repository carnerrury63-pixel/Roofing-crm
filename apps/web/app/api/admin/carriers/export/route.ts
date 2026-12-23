import { NextResponse } from "next/server";
import { exportCarriersCsv } from "@reroof/db";
import { currentWorkingUser, db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The whole carrier directory as a spreadsheet file, for platform staff. */
export async function GET() {
  const user = await currentWorkingUser();
  if (user === null || !user.isPlatformAdmin) return new NextResponse("Not found", { status: 404 });
  const csv = await exportCarriersCsv(db());
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="rooferprime-carriers.csv"',
      "Cache-Control": "no-store",
    },
  });
}
