import { savePlan } from "@reroof/db";
import { back, dollars, platformAdmin } from "@/lib/admin";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Platform staff add or change a plan: name, prices, users, support. No code change needed. */
export async function POST(request: Request) {
  const { error, user } = await platformAdmin(request);
  if (error) return error;
  const f = await request.formData();
  const t = (k: string, max = 300) =>
    String(f.get(k) ?? "")
      .trim()
      .slice(0, max);
  const monthly = dollars(f.get("monthly"));
  const annual = dollars(f.get("annual"));
  const users = Number(t("users", 6));
  if (monthly === "bad" || annual === "bad")
    return back(request, "plans", { e: JSON.stringify(["Prices must be dollar amounts, like 299 or 2990.00."]) });
  const problem = await savePlan(
    db(),
    {
      key: t("key", 31).toLowerCase(),
      name: t("name", 60),
      monthlyCents: monthly,
      annualCents: annual,
      userLimit: Number.isInteger(users) ? users : NaN,
      support: t("support"),
      customPrice: f.get("custom") === "on",
      active: f.get("active") === "on",
      stripePriceMonthly: t("stripe_price", 100) || null,
    },
    user.userId,
  );
  return problem ? back(request, "plans", { e: JSON.stringify([problem]) }) : back(request, "plans", { m: "plan" });
}
