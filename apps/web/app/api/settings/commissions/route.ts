import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { saveCommissionPlan } from "@reroof/db";
import type { CommissionPlan } from "@reroof/workflow";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** "8" or "8%" to 0.08; blank to null (use the Pricing commission %). */
const pct = (v: FormDataEntryValue | null) => {
  const t = String(v ?? "")
    .replace("%", "")
    .trim();
  return t === "" ? null : Number(t) / 100;
};

/** The owner sets how reps are paid. Cleaned on save; sold jobs keep the commission they sold with. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const f = await request.formData();
  const ids = f.getAll("rep").map(String);
  const rates = f.getAll("rep_rate").map((v) => pct(v));
  const raw: Partial<CommissionPlan> = {
    basis: f.get("basis") === "profit" ? "profit" : "contract",
    companyLeadRate: pct(f.get("company_rate")),
    selfLeadRate: pct(f.get("self_rate")),
    repRates: ids
      .map((userId, i) => ({ userId, rate: rates[i] ?? null }))
      .filter((r): r is { userId: string; rate: number } => r.rate !== null),
    payOn: String(f.get("pay_on") ?? "sold") as CommissionPlan["payOn"],
    split: {
      firstPercent: Number(f.get("split_pct") ?? 50),
      firstOn: String(f.get("split_first") ?? "sold") as CommissionPlan["split"]["firstOn"],
      restOn: String(f.get("split_rest") ?? "completed") as CommissionPlan["split"]["restOn"],
    },
    payday: {
      every: String(f.get("payday_every") ?? "biweekly") as CommissionPlan["payday"]["every"],
      anchor: String(f.get("payday_anchor") ?? "").slice(0, 10),
    },
  };
  await inDivision(user, (tx) => saveCommissionPlan(tx, raw, user.userId));
  return NextResponse.redirect(new URL("/settings/commissions?m=saved", request.url), 303);
}
