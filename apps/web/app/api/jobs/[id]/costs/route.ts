import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { recordCost, voidCost } from "@reroof/db";
import { mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "books.edit")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const f = await request.formData();
  const t = (k: string, max: number) => String(f.get(k) ?? "").slice(0, max);
  const problems = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return ["That job wasn't found."];
    }
    if (t("action", 10) === "void") {
      const cost = t("cost", 40);
      if (UUID.test(cost)) await voidCost(tx, { jobId: id, costId: cost, actorUserId: user.userId });
      return [];
    }
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return recordCost(
      tx,
      {
        jobId: id,
        category: t("category", 20),
        vendor: t("vendor", 80),
        note: t("note", 200),
        amount: t("amount", 20),
        spentOn: t("date", 10),
      },
      { today: todayIn(tz), actorUserId: user.userId },
    );
  });
  const url = new URL(`/jobs/${id}#costing`, request.url);
  if (problems.length) url.searchParams.set("kp", JSON.stringify(problems));
  return NextResponse.redirect(url, 303);
}
