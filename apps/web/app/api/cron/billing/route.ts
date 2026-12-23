import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runBillingHousekeeping } from "@reroof/db";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * Daily billing housekeeping (see vercel.json "crons"): trials that ended with no payment start their grace
 * period, and late payments past the grace period make the account read-only. Runs only with CRON_SECRET.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const r = await runBillingHousekeeping(db(), new Date().toISOString().slice(0, 10));
  return NextResponse.json({ trialsEnded: r.trialsEnded.length, madeReadOnly: r.restricted.length });
}
