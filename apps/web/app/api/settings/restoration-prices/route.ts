import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { saveRestorationPrices } from "@reroof/db";
import { PLACEHOLDER_PRICE_BOOK } from "@reroof/interior";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Saves the company's Restoration prices, overhead, profit and tax. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage") || user.division !== "restoration") {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const f = await request.formData();
  const t = (k: string) => String(f.get(k) ?? "").slice(0, 20);
  const prices = Object.fromEntries(
    Object.keys(PLACEHOLDER_PRICE_BOOK.items).map((sku) => [sku, { material: t(`m_${sku}`), labor: t(`l_${sku}`) }]),
  );
  const problems = await inDivision(user, (tx) =>
    saveRestorationPrices(
      tx,
      { prices, overheadPct: t("overheadPct"), profitPct: t("profitPct"), taxPct: t("taxPct") },
      { actorUserId: user.userId },
    ),
  );
  const url = new URL("/settings/restoration-prices", request.url);
  if (problems.length) url.searchParams.set("p", JSON.stringify(problems));
  else url.searchParams.set("m", "saved");
  return NextResponse.redirect(url, 303);
}
