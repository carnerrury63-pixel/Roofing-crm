import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { getApprovalRules, prepareAgreement, voidAgreement } from "@reroof/db";
import { loadSnapshot, mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Write up the agreement from what was picked (sales), or void a signed one (company's credit roles). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "quotes.create")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const f = await request.formData();
  const action = f.get("action") === "void" ? "void" : "prepare";
  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return { problems: ["That job wasn't found."] };
    }
    if (action === "void") {
      if (!(await getApprovalRules(tx)).creditRoles.includes(user.role))
        return { problems: ["Ask an owner or manager to void a signed agreement."] };
      const p = await voidAgreement(tx, {
        jobId: id,
        agreementId: String(f.get("agreement") ?? ""),
        reason: String(f.get("reason") ?? "").slice(0, 300),
        actorUserId: user.userId,
      });
      return { problems: p ? [p] : [] };
    }
    const loaded = await loadSnapshot(tx, id);
    const r = await prepareAgreement(tx, {
      jobId: id,
      actorUserId: user.userId,
      depositRate: loaded?.settings.depositRate ?? 0.5,
      today: todayIn(loaded?.timeZone ?? "America/Chicago"),
    });
    return { problems: r.ok ? [] : r.problems };
  });
  if (result.problems.length) {
    const url = new URL(`/jobs/${id}`, request.url);
    url.searchParams.set("agp", JSON.stringify(result.problems));
    url.hash = "agreement";
    return NextResponse.redirect(url, 303);
  }
  if (action === "void") {
    const url = new URL(`/jobs/${id}`, request.url);
    url.searchParams.set("m", "agreement_voided");
    url.hash = "agreement";
    return NextResponse.redirect(url, 303);
  }
  return NextResponse.redirect(new URL(`/jobs/${id}/agreement`, request.url), 303);
}
