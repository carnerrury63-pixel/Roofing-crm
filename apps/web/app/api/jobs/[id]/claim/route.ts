import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { createCertificate, saveClaim, sendCertificate } from "@reroof/db";
import { mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Save the claim details, make the certificate, or send it to the carrier. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "jobs.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const f = await request.formData();
  const t = (k: string, max = 100) => String(f.get(k) ?? "").slice(0, max);
  const action = t("action", 10);
  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return { problems: ["That job wasn't found."], to: "#claim" };
    }
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    if (action === "save") {
      const problems = await saveClaim(
        tx,
        id,
        {
          // Carrier, claim numbers and adjusters live in the Insurance box now; only sent if a form still has them.
          ...(f.has("carrier") ? { carrierId: UUID.test(t("carrier", 40)) ? t("carrier", 40) : "" } : {}),
          ...(f.has("claim") ? { claimNumber: t("claim", 60) } : {}),
          ...(f.has("policy") ? { policyNumber: t("policy", 60) } : {}),
          ...(f.has("loss") ? { dateOfLoss: t("loss", 10) } : {}),
          ...(f.has("adjuster") ? { adjusterName: t("adjuster", 80) } : {}),
          ...(f.has("adjuster_email") ? { adjusterEmail: t("adjuster_email", 320) } : {}),
          ...(f.has("adjuster_phone") ? { adjusterPhone: t("adjuster_phone", 20) } : {}),
          scopeTotal: t("scope", 20),
          deductible: t("deductible", 20),
          depreciation: t("depreciation", 20),
          supplements: t("supplements", 20),
        },
        { today, actorUserId: user.userId },
      );
      return { problems, to: "#claim", ok: "claim_saved" };
    }
    if (action === "make") {
      const r = await createCertificate(tx, { jobId: id, today, actorUserId: user.userId });
      return r.ok ? { problems: [], to: "/certificate" } : { problems: r.problems, to: "#claim" };
    }
    if (action === "send") {
      const problem = await sendCertificate(tx, { jobId: id, appUrl: appUrl(request), actorUserId: user.userId });
      return { problems: problem ? [problem] : [], to: "#claim", ok: "coc_sent" };
    }
    return { problems: ["Unknown action."], to: "#claim" };
  });
  const url = new URL(
    result.to === "/certificate" ? `/jobs/${id}/certificate` : `/jobs/${id}${result.to}`,
    request.url,
  );
  if (result.problems.length) url.searchParams.set("cp_claim", JSON.stringify(result.problems));
  else if ("ok" in result && result.ok) url.searchParams.set("m", result.ok);
  return NextResponse.redirect(url, 303);
}
