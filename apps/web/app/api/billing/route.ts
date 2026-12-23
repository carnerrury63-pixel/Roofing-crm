import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import {
  acceptTerms,
  billingConfig,
  changePlan,
  openBillingPortal,
  setCancellation,
  startCheckout,
  stripeClient,
} from "@reroof/db";
import { SINGLE_COMPANY_SITE } from "@/lib/product";
import { appUrl, currentWorkingUser, db, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * The company owner's billing actions. Works while the account is read-only, so an owner can always pay.
 * Card and bank details never come here: checkout and the payment-method page are Stripe's own.
 */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  if (SINGLE_COMPANY_SITE || !can(user.role, "settings.manage")) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const action = String(form.get("action") ?? "");
  const back = (q: Record<string, string>) => {
    const url = new URL("/settings/billing", request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  const fail = (msg: string) => back({ e: JSON.stringify([msg]) });
  const today = new Date().toISOString().slice(0, 10);

  if (action === "accept_terms") {
    const err = await acceptTerms(db(), {
      tenantId: user.tenantId,
      userId: user.userId,
      version: Number(form.get("version")),
      signerName: String(form.get("signer_name") ?? ""),
      signerTitle: String(form.get("signer_title") ?? ""),
      agreed: form.get("agree") === "yes",
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: request.headers.get("user-agent"),
    });
    return err ? fail(err) : back({ m: "signed" });
  }

  const config = billingConfig(process.env);
  if (!config.enabled) return fail(config.reason);
  const stripe = stripeClient(config.secretKey);
  const plan = String(form.get("plan") ?? "");

  if (action === "checkout") {
    const email = await db().platform((tx) =>
      tx.one<{ email: string }>("SELECT email FROM users WHERE id = $1", [user.userId]),
    );
    const r = await startCheckout(db(), stripe, {
      tenantId: user.tenantId,
      userId: user.userId,
      planKey: plan,
      email: email?.email ?? null,
      appUrl: appUrl(request),
      today,
    });
    return "url" in r ? NextResponse.redirect(r.url, 303) : fail(r.error);
  }
  if (action === "portal") {
    const r = await openBillingPortal(db(), stripe, { tenantId: user.tenantId, appUrl: appUrl(request) });
    return "url" in r ? NextResponse.redirect(r.url, 303) : fail(r.error);
  }
  if (action === "change_plan") {
    const err = await changePlan(db(), stripe, { tenantId: user.tenantId, userId: user.userId, planKey: plan });
    return err ? fail(err) : back({ m: "changed" });
  }
  if (action === "cancel" || action === "resume") {
    const err = await setCancellation(db(), stripe, {
      tenantId: user.tenantId,
      userId: user.userId,
      cancel: action === "cancel",
      today,
    });
    return err ? fail(err) : back({ m: action === "cancel" ? "cancelled" : "resumed" });
  }
  return fail("Unknown action.");
}
