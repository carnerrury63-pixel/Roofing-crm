import "server-only";
import { NextResponse } from "next/server";
import { can, type Permission } from "@reroof/auth";
import type { TenantTx } from "@reroof/db";
import { mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin, type WorkingUser } from "@/lib/server";

export type JobFormContext = { tx: TenantTx; user: WorkingUser; jobId: string; form: FormData; today: string };
export type JobFormResult = { problems?: string[]; ok?: string; anchor: string };

/**
 * The shared checks for every Restoration job form: same site, signed in, inside Restoration,
 * not read-only, allowed, and able to open this job. Then runs the action and goes back to the job.
 */
export async function restorationJobForm(
  request: Request,
  params: Promise<{ id: string }>,
  permission: Permission,
  action: (ctx: JobFormContext) => Promise<JobFormResult>,
): Promise<NextResponse> {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (user.division !== "restoration" || !can(user.role, permission)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const form = await request.formData();
  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return { problems: ["That job wasn't found."], anchor: "" };
    }
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    try {
      return await action({ tx, user, jobId: id, form, today: todayIn(tz) });
    } catch (e) {
      return { problems: [e instanceof Error ? e.message.slice(0, 200) : "That didn't save. Try again."], anchor: "" };
    }
  });
  const url = new URL(`/jobs/${id}`, request.url);
  if (result.problems?.length) url.searchParams.set(`rp_${result.anchor || "job"}`, JSON.stringify(result.problems));
  else if (result.ok) url.searchParams.set("m", result.ok);
  url.hash = result.anchor;
  return NextResponse.redirect(url, 303);
}

/** Every field of a form as plain strings (files ignored). */
export function fields(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") out[k] = v.slice(0, 2000);
  return out;
}
