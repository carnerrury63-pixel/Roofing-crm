import { NextResponse } from "next/server";
import { doorsInView, jobsInZips } from "@reroof/db";
import { badRequest, notFound, seesAllJobs } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, inDivision } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The company's own doors and jobs in the part of the map on screen. */
export async function GET(request: Request) {
  const user = await currentWorkingUser();
  if (user === null || !canvassOpenTo(user)) return notFound();
  const q = new URL(request.url).searchParams;
  const [west, south, east, north] = (q.get("in") ?? "").split(",").map(Number) as [number, number, number, number];
  if (![west, south, east, north].every(Number.isFinite) || west > east || south > north)
    return badRequest("Bad request");
  const viewer = { userId: user.userId, canSeeAll: seesAllJobs(user) };
  const body = await inDivision(user, async (tx) => ({
    ...(await doorsInView(tx, { west, south, east, north }, viewer)),
    jobs: await jobsInZips(tx, (q.get("zips") ?? "").split(","), viewer),
  }));
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
