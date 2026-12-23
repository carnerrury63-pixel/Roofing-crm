import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { getJob, setJobCustomValues } from "@reroof/db";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
const UUID = /^[0-9a-f-]{36}$/i;

/** Saves the company's own extra fields on a job. */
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
  const values: Record<string, string> = {};
  for (const [k, v] of f.entries()) {
    const m = /^f_([0-9a-f-]{36})$/i.exec(k);
    if (m?.[1] && typeof v === "string") values[m[1]] = v.slice(0, 1000);
  }
  const problems = await inDivision(user, async (tx) => {
    const job = await getJob(tx, id);
    if (job === null || (!can(user.role, "jobs.view_all") && job.salesRepId !== user.userId)) return null;
    return setJobCustomValues(tx, id, values, user.userId);
  });
  if (problems === null) return new NextResponse("Not found", { status: 404 });
  const url = new URL(`/jobs/${id}`, request.url);
  if (problems.length) url.searchParams.set("e", JSON.stringify(problems));
  else url.searchParams.set("m", "details");
  url.hash = "details";
  return NextResponse.redirect(url, 303);
}
