import { NextResponse } from "next/server";
import { recordVisits, type VisitInput } from "@reroof/db";
import { badRequest, notFound, smallJson } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Saves door visits from a phone, including ones that waited for signal. Every one gets its own answer. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return badRequest("Forbidden", 403);
  const user = await currentWorkingUser();
  if (user === null) return badRequest("Sign in again to send your doors.", 401);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!canvassOpenTo(user)) return notFound();
  const visits = (await smallJson(request))?.visits;
  if (!Array.isArray(visits) || visits.length === 0 || visits.length > 50) return badRequest("Bad request");
  const list = visits.filter((v): v is VisitInput => typeof v === "object" && v !== null);
  const results = await inDivision(user, (tx) => recordVisits(tx, user.userId, list));
  return NextResponse.json({ results });
}
