import { BILLING, setSubscription, SUBSCRIPTION_STATUSES, type Billing, type SubscriptionStatus } from "@reroof/db";
import { back, dollars, platformAdmin } from "@/lib/admin";
import { UUID } from "@/lib/jobs";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Platform staff change a company's plan, status, deal or user number. Logged in the platform audit. */
export async function POST(request: Request) {
  const { error, user } = await platformAdmin(request);
  if (error) return error;
  const f = await request.formData();
  const t = (k: string, max = 200) =>
    String(f.get(k) ?? "")
      .trim()
      .slice(0, max);
  const tenantId = t("tenant", 40);
  if (!UUID.test(tenantId)) return back(request, "companies", { e: JSON.stringify(["That company wasn't found."]) });
  const price = dollars(f.get("price"));
  const usersRaw = t("users", 6);
  const grace = Number(t("grace", 3) || "14");
  if (price === "bad" || (usersRaw && !/^\d{1,4}$/.test(usersRaw)))
    return back(request, "companies", { e: JSON.stringify(["Price and users must be numbers."]), open: tenantId });
  const status = t("status", 20) as SubscriptionStatus;
  const billing = t("billing", 20) as Billing;
  const problem = await setSubscription(
    db(),
    {
      tenantId,
      planKey: t("plan", 40),
      status: SUBSCRIPTION_STATUSES.includes(status) ? status : ("beta" as SubscriptionStatus),
      billing: BILLING.includes(billing) ? billing : "monthly",
      priceCentsOverride: price,
      userLimitOverride: usersRaw ? Number(usersRaw) : null,
      promoCode: t("promo", 40) || null,
      trialEndsOn: t("trial_ends", 10) || null,
      commitmentEndsOn: t("commit_ends", 10) || null,
      graceDays: Number.isFinite(grace) ? grace : 14,
      notes: t("notes", 2000),
    },
    user.userId,
  );
  return problem
    ? back(request, "companies", { e: JSON.stringify([problem]), open: tenantId })
    : back(request, "companies", { m: "subscription", open: tenantId });
}
