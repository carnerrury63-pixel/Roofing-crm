import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { addChangeOrder, getApprovalRules, voidChangeOrder } from "@reroof/db";
import { mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Adds a change order the homeowner approved, or voids one (owners and managers). */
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
  const t = (k: string, max: number) => String(f.get(k) ?? "").slice(0, max);
  const problems = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return ["That job wasn't found."];
    }
    const rules = await getApprovalRules(tx);
    const mayCredit = rules.creditRoles.includes(user.role);
    // Adding work is selling (needs quoting); credits and voids follow the company's rule.
    if (!can(user.role, "quotes.create") && !mayCredit) return ["Your role can't change the contract."];
    if (t("action", 10) !== "void" && !can(user.role, "quotes.create") && !t("price", 20).trim().startsWith("-")) {
      return ["Your role can give credits here but not add work. Ask a salesperson or manager."];
    }
    if (t("action", 10) === "void") {
      if (!mayCredit) {
        return ["Your company doesn't let your role void change orders."];
      }
      const co = t("change_order", 40);
      if (!UUID.test(co)) return ["Pick the change order."];
      const problem = await voidChangeOrder(tx, { jobId: id, changeOrderId: co, actorUserId: user.userId });
      return problem ? [problem] : [];
    }
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return addChangeOrder(
      tx,
      {
        jobId: id,
        description: t("description", 300),
        price: t("price", 20),
        cost: t("cost", 20),
        approvedOn: t("approved", 10),
      },
      {
        today: todayIn(tz),
        actorUserId: user.userId,
        mayCredit,
      },
    );
  });
  const url = new URL(`/jobs/${id}`, request.url);
  if (problems.length) url.searchParams.set("cop", JSON.stringify(problems));
  else url.searchParams.set("m", t("action", 10) === "void" ? "co_voided" : "co_added");
  url.hash = "change-orders";
  return NextResponse.redirect(url, 303);
}
