import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { pricingSettings, savePricingSettings } from "@reroof/db";
import type { PricingSettings } from "@reroof/pricing";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** "49" or "49%" to 0.49. Blank or junk gives NaN, which the checks turn into a message. */
const pct = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[%\s,]/g, ""));
  return String(v ?? "").trim() === "" ? NaN : Math.round(n * 100) / 10_000;
};
/** "$1,250.50" to 125050 cents. */
const cents = (v: FormDataEntryValue | null) => {
  const text = String(v ?? "").replace(/[$\s,]/g, "");
  return text === "" ? NaN : Math.round(Number(text) * 100);
};
const whole = (v: FormDataEntryValue | null) => {
  const text = String(v ?? "").trim();
  return text === "" ? NaN : Number(text);
};

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "settings.manage") || !can(user.role, "costs.view")) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const f = await request.formData();
  const problems = await inDivision(user, async (tx) => {
    const current = await pricingSettings(tx);
    const bands = <T>(n: number, make: (i: number, last: boolean) => T) =>
      Array.from({ length: n }, (_, i) => make(i, i === n - 1));
    const next: PricingSettings = {
      ...current,
      gpTarget: pct(f.get("gp")),
      gpFloor: pct(f.get("floor")),
      commissionRate: pct(f.get("commission")),
      overrideRate: pct(f.get("override")),
      marginBasis: f.get("basis") === "straight" ? "straight" : "stacked",
      materialTaxRate: pct(f.get("tax")),
      depositRate: pct(f.get("deposit")),
      deliveryCents: cents(f.get("delivery")),
      dumpCents: cents(f.get("dump")),
      projectManagementCents: cents(f.get("pm")),
      labor: {
        ...current.labor,
        perSquareByPitch: bands(current.labor.perSquareByPitch.length, (i, last) => ({
          maxRise: last ? null : whole(f.get(`labor_rise_${i}`)),
          cents: cents(f.get(`labor_amt_${i}`)),
        })),
        dripEdgePerFtCents: cents(f.get("drip")),
        ridgeVentPerFtCents: cents(f.get("ridgevent")),
        counterFlashingPerFtCents: cents(f.get("counter")),
        deckingPerSheetCents: cents(f.get("decking")),
        deadValleyEachCents: cents(f.get("deadvalley")),
        extraLayerPerSquareCents: cents(f.get("layer")),
      },
      wasteByPitch: bands(current.wasteByPitch.length, (i, last) => ({
        maxRise: last ? null : whole(f.get(`waste_rise_${i}`)),
        rate: pct(f.get(`waste_rate_${i}`)),
      })),
      rules: {
        ...current.rules,
        iceWaterAtEaves: f.get("ice_eaves") === "1",
        iceWaterEaveWidthFt: whole(f.get("ice_eave_width")),
        iceWaterValleyWidthFt: whole(f.get("ice_valley_width")),
        iceWaterSqftPerPenetration: whole(f.get("ice_per_pipe")),
        pipeBoots: whole(f.get("pipe_boots")),
      },
    };
    return savePricingSettings(tx, next, user.userId);
  });
  const url = new URL("/settings/pricing", request.url);
  url.hash = "numbers";
  if (problems.length > 0) url.searchParams.set("np", JSON.stringify(problems));
  else url.searchParams.set("m", "numbers");
  return NextResponse.redirect(url, 303);
}
