import { PROMO_KINDS, savePromotion, type PromoKind } from "@reroof/db";
import { back, platformAdmin } from "@/lib/admin";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Platform staff add or change a promotion: what it gives, who can use it, when, and the terms shown. */
export async function POST(request: Request) {
  const { error, user } = await platformAdmin(request);
  if (error) return error;
  const f = await request.formData();
  const t = (k: string, max = 200) =>
    String(f.get(k) ?? "")
      .trim()
      .slice(0, max);
  const kind = t("kind", 20) as PromoKind;
  const num = (k: string) => (t(k, 8) === "" ? null : Number(t(k, 8)));
  const rawValue = t("value", 12).replace(/[$,]/g, "");
  const value = kind === "amount_off" ? Math.round(Number(rawValue) * 100) : Number(rawValue);
  const months = num("months");
  const maxUses = num("max_uses");
  if (
    !Number.isFinite(value) ||
    (months !== null && !Number.isInteger(months)) ||
    (maxUses !== null && !Number.isInteger(maxUses))
  )
    return back(request, "promos", { e: JSON.stringify(["Numbers only for amount, months and uses."]) });
  const problem = await savePromotion(
    db(),
    {
      code: t("code", 31),
      name: t("name", 80),
      kind: PROMO_KINDS.includes(kind) ? kind : ("percent_off" as PromoKind),
      value: Math.round(value),
      months,
      requiresAnnual: f.get("annual") === "on",
      plans: f.getAll("plan").map(String).slice(0, 20),
      startsOn: t("starts", 10) || null,
      endsOn: t("ends", 10) || null,
      maxUses,
      terms: t("terms", 2000),
      active: f.get("active") === "on",
    },
    user.userId,
  );
  return problem ? back(request, "promos", { e: JSON.stringify([problem]) }) : back(request, "promos", { m: "promo" });
}
