import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { setSendRule, type SendRules } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const KEYS: (keyof SendRules)[] = [
  "homeowner_install_dates",
  "supplier_po",
  "supplier_rep_notice",
  "homeowner_invoice",
  "carrier_completion",
];

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  await inDivision(user, async (tx) => {
    for (const key of KEYS) {
      const rule = form.get(key) === "approve" ? "approve" : "auto";
      await setSendRule(tx, key, rule, user.userId);
    }
  });
  return NextResponse.redirect(new URL("/outbox?m=rules#rules", request.url), 303);
}
