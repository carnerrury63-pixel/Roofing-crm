import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { getApprovalRules, recordPayment, voidPayment } from "@reroof/db";
import { mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { advanceTo } from "@/lib/move";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "books.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  const f = await request.formData();
  const t = (k: string, max = 80) => String(f.get(k) ?? "").slice(0, max);
  const problems = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: true }, id))) return ["That job wasn't found."];
    if (f.get("action") === "void") {
      const payment = t("payment", 40);
      if (UUID.test(payment)) await voidPayment(tx, { jobId: id, paymentId: payment, actorUserId: user.userId });
      return [];
    }
    const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
    const rules = await getApprovalRules(tx);
    const problems = await recordPayment(
      tx,
      {
        jobId: id,
        kind: t("kind", 20),
        method: t("method", 20),
        amount: t("amount", 20),
        receivedOn: t("received", 10),
        reference: t("reference", 80),
      },
      {
        today: todayIn(tz?.time_zone ?? "America/Chicago"),
        actorUserId: user.userId,
        mayRefund: rules.refundRoles.includes(user.role),
        allowOverpay: f.get("overpay") === "1",
        overpayment: rules.overpayment,
      },
    );
    // A sold retail job whose deposit is now in moves to Ready to schedule by itself.
    if (problems.length === 0) await advanceTo(tx, user, { jobId: id, appUrl: appUrl(request), steps: ["ready"] });
    return problems;
  });
  const url = new URL(`/jobs/${id}`, request.url);
  if (problems.length > 0) url.searchParams.set("pp", JSON.stringify(problems));
  else url.searchParams.set("m", f.get("action") === "void" ? "voided" : "paid");
  url.hash = "payments";
  return NextResponse.redirect(url, 303);
}
