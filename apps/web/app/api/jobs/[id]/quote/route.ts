import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { buildQuote } from "@reroof/db";
import { mayOpenJob, todayIn } from "@/lib/jobs";
import { advanceTo } from "@/lib/move";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Prices every shingle option from the checked measurement and saves the quote. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!can(user.role, "quotes.create")) return new NextResponse("Forbidden", { status: 403 });
  const { id } = await params;
  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) return null;
    const tz = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
    const built = await buildQuote(tx, {
      jobId: id,
      today: todayIn(tz?.time_zone ?? "America/Chicago"),
      actorUserId: user.userId,
    });
    // The quote is what gets presented: a Measured job moves on to Presented by itself.
    if (built.ok) await advanceTo(tx, user, { jobId: id, appUrl: appUrl(request), steps: ["presented"] });
    return built;
  });
  if (result === null) return new NextResponse("Not found", { status: 404 });
  const back = new URL(`/jobs/${id}`, request.url);
  if (result.ok) back.searchParams.set("m", "quoted");
  else back.searchParams.set("qp", JSON.stringify(result.problems));
  back.hash = "quote";
  return NextResponse.redirect(back, 303);
}
