import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { loadSampleCatalog } from "@reroof/db";
import { todayIn } from "@/lib/jobs";
import { SAMPLE_PRICE_LIST_CSV } from "@/lib/sample-price-list";
import { currentWorkingUser, friendlyError, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  let query = "m=sample";
  try {
    await inDivision(user, async (tx) => {
      const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
      await loadSampleCatalog(tx, {
        csv: SAMPLE_PRICE_LIST_CSV,
        today: todayIn(tz?.time_zone ?? "America/Chicago"),
        actorUserId: user.userId,
      });
    });
  } catch (e) {
    query = `err=${encodeURIComponent(friendlyError(e, "That didn't work. Try again."))}`;
  }
  return NextResponse.redirect(new URL(`/settings/pricing?${query}`, request.url), 303);
}
