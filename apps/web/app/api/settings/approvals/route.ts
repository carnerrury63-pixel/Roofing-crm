import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { saveApprovalRules } from "@reroof/db";
import type { ApprovalRules, Stage } from "@reroof/workflow";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The owner sets who may override, discount, credit and refund. Cleaned and audited on save. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const list = (k: string) => f.getAll(k).map(String);
  const raw: Partial<ApprovalRules> = {
    overrideRoles: list("override_role"),
    overridableStages: list("override_stage") as Stage[],
    repDiscount: String(f.get("rep_discount") ?? "floor") as ApprovalRules["repDiscount"],
    repDiscountMaxPct: Number(String(f.get("rep_pct") ?? "10").replace("%", "")),
    belowFloorRoles: list("floor_role"),
    creditRoles: list("credit_role"),
    refundRoles: list("refund_role"),
    overpayment: String(f.get("overpayment") ?? "confirm") as ApprovalRules["overpayment"],
    requireAgreement: f.get("require_agreement") === "on",
    quoteValidDays: Number(String(f.get("quote_days") ?? "30").trim() || "0"),
  };
  await inDivision(user, (tx) => saveApprovalRules(tx, raw, user.userId));
  return NextResponse.redirect(new URL("/settings/approvals?m=saved", request.url), 303);
}
