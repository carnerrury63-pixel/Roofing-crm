import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runCarrierAutoCheck } from "@reroof/db";
import { todayIn } from "@/lib/jobs";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The scheduled 90-day carrier check (see vercel.json "crons"). The host calls it once a day with
 * `Authorization: Bearer <CRON_SECRET>`. Without that secret set in the hosting settings it refuses every call,
 * so nobody else can trigger it. It only reads carriers' public pages and flags carriers for a platform
 * admin; it never changes contact details.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const results = await runCarrierAutoCheck(db(), todayIn("America/Chicago"));
  const count = (o: string) => results.filter((r) => r.outcome === o).length;
  return NextResponse.json({
    checked: results.length,
    confirmed: count("confirmed"),
    flagged: count("flagged"),
    unreachable: count("unreachable"),
  });
}
