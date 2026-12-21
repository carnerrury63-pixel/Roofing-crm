import { NextResponse } from "next/server";
import { crewCanOpen, isCrewStep, setCrewStep } from "@reroof/db";
import { UUID } from "@/lib/jobs";
import { currentCrewUser, inDivision, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentCrewUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const f = await request.formData();
  const jobId = String(f.get("job") ?? "");
  const step = f.get("step");
  if (!UUID.test(jobId) || !isCrewStep(step)) return new NextResponse("Bad request", { status: 400 });
  const back = new URL(`/crew/jobs/${jobId}`, request.url);
  try {
    const result = await inDivision(user, async (tx) => {
      if (!(await crewCanOpen(tx, user.userId, jobId))) return null;
      return setCrewStep(tx, { jobId, step, done: f.get("done") === "1", userId: user.userId });
    });
    if (result === null) return new NextResponse("Not found", { status: 404 });
    if (result.started) back.searchParams.set("m", "job.started");
  } catch {
    // A finished job can't be changed; the page already says so.
  }
  back.hash = `step-${step}`;
  return NextResponse.redirect(back, 303);
}
