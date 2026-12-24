import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { companiesWithEmailToSend } from "@reroof/db";
import { checkLinkedAccounts } from "@/lib/identity-check";
import { fillMapPoints } from "@/lib/map-points";
import { sendCompanyEmail } from "@/lib/mail-send";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Every few minutes (see vercel.json "crons"): sends email that's approved and waiting, for companies that
 * connected Gmail or Outlook. Only email approved after the mailbox was connected goes by itself. Also checks
 * that the work email accounts people sign in with are still switched on.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  // People who sign in with their work email and are still signed in: is that account still on?
  const accounts = await checkLinkedAccounts({ limit: 150 }).catch(() => ({ checked: 0, locked: 0, trouble: 0 }));
  // Job addresses still missing a map point (for Weather and maps).
  const mapPoints = await fillMapPoints({ limit: 150 }).catch(() => ({ tried: 0, found: 0 }));
  const list = await db().platform((tx) => companiesWithEmailToSend(tx));
  let sent = 0;
  let failed = 0;
  for (const c of list.slice(0, 50)) {
    const r = await sendCompanyEmail(c.tenantId, c.division);
    sent += r.sent;
    failed += r.failed;
  }
  return NextResponse.json({ companies: list.length, sent, failed, accounts, mapPoints });
}
