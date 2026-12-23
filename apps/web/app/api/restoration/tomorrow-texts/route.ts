import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { addDays, queueTomorrowTexts } from "@reroof/db";
import { todayIn } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Writes tomorrow's homeowner texts into the Outbox, each waiting for the office's OK. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (user.division !== "restoration" || !can(user.role, "schedule.manage")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const { queued } = await inDivision(user, async (tx) => {
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return queueTomorrowTexts(tx, { tomorrow: addDays(todayIn(tz), 1) });
  });
  return NextResponse.redirect(new URL(`/calendar?m=texts&n=${queued}`, request.url), 303);
}
