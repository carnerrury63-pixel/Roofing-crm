import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { COLOR_ROLES, getApprovalRules, saveSelection, type ColorRole } from "@reroof/db";
import { loadSnapshot, mayOpenJob, todayIn } from "@/lib/jobs";
import { advanceTo, catchUpStage, moveJob } from "@/lib/move";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Saves the homeowner's option, colors and signed date. Colors come as color_<option>_<role>. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  const form = await request.formData();
  const optionKey = String(form.get("option") ?? "").slice(0, 40);
  const colors: Partial<Record<ColorRole, string>> = {};
  for (const role of COLOR_ROLES) {
    const v = String(form.get(`color_${optionKey}_${role}`) ?? "").slice(0, 40);
    if (v) colors[role] = v;
  }
  const signedRaw = String(form.get("signed") ?? "").slice(0, 10);
  // Optional selling price in dollars ("14,250" or "$14,250.00"); blank means the quoted price.
  const priceText = String(form.get("price") ?? "")
    .replace(/[$,\s]/g, "")
    .slice(0, 20);
  const priceCents =
    priceText === "" ? undefined : /^\d+(\.\d{1,2})?$/.test(priceText) ? Math.round(Number(priceText) * 100) : -1;
  const priceText2 = { reason: String(form.get("price_reason") ?? "").slice(0, 300) };

  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const stage = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1", [id]);
    if (stage && !["lead", "needs_measurement", "measured", "presented"].includes(stage.stage)) {
      return { ok: false as const, problems: ["This job is already sold. Changes after the sale come later."] };
    }
    const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
    const rules = await getApprovalRules(tx);
    const price = {
      ...(priceCents === undefined ? {} : { priceCents }),
      reason: priceText2.reason,
      mayGoBelowFloor: rules.belowFloorRoles.includes(user.role),
      repDiscount: { mode: rules.repDiscount, maxPct: rules.repDiscountMaxPct },
    };
    const saved = await saveSelection(tx, {
      jobId: id,
      today: todayIn(tz?.time_zone ?? "America/Chicago"),
      // Marking it Sold with no date means it was signed today.
      selection: {
        optionKey,
        colors,
        signedOn:
          signedRaw !== "" ? signedRaw : form.get("sell") === "1" ? todayIn(tz?.time_zone ?? "America/Chicago") : null,
      },
      actorUserId: user.userId,
      price,
    });
    if (saved.ok) {
      // The homeowner has seen the options and picked one, so the job is at least Presented.
      const url = appUrl(request);
      await catchUpStage(tx, user, { jobId: id, appUrl: url });
      const now = await loadSnapshot(tx, id);
      if (now?.snapshot.stage === "measured") {
        await moveJob(tx, user, { jobId: id, from: "measured", to: "presented", appUrl: url });
      }
      // "Save and mark Sold": the same tap sells the job when everything Sold needs is in.
      if (form.get("sell") === "1") await advanceTo(tx, user, { jobId: id, appUrl: url, steps: ["sold"] });
    }
    return saved;
  });
  if (result === null) return new NextResponse("Not found", { status: 404 });
  // From the slideshow, go back to its last slide; from the job page, to the choice box.
  const fromSlides = String(form.get("back") ?? "") === `/jobs/${id}/present`;
  const back = new URL(fromSlides ? `/jobs/${id}/present` : `/jobs/${id}`, request.url);
  if (result.ok) back.searchParams.set(fromSlides ? "saved" : "m", fromSlides ? "1" : "chosen");
  else back.searchParams.set("sp", JSON.stringify(result.problems));
  if (!fromSlides) back.hash = "choice";
  return NextResponse.redirect(back, 303);
}
