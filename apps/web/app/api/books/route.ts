import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { payCommission, takeBackCommission } from "@reroof/db";
import { todayIn, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, safeNext, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Records a commission payment (or a take-back on a cancelled job) from Books or Commissions. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "books.edit")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const jobId = String(f.get("job") ?? "");
  const back = new URL(safeNext(f.get("back")), request.url);
  if (!UUID.test(jobId)) return NextResponse.redirect(back, 303);
  const takeBack = f.get("action") === "take_back";
  const problems = await inDivision(user, async (tx) => {
    if (takeBack) return takeBackCommission(tx, { jobId, actorUserId: user.userId });
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return payCommission(
      tx,
      { jobId, amount: String(f.get("amount") ?? "").slice(0, 20), paidOn: String(f.get("date") ?? "").slice(0, 10) },
      { today: todayIn(tz), actorUserId: user.userId },
    );
  });
  if (problems.length) back.searchParams.set("e", JSON.stringify(problems));
  else back.searchParams.set("m", takeBack ? "taken_back" : "paid");
  return NextResponse.redirect(back, 303);
}
