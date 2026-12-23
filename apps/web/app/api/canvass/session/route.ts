import { NextResponse } from "next/server";
import { changeSession } from "@reroof/db";
import { badRequest, notFound, smallJson } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Start, pause, resume or end a rep's own time out knocking. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return badRequest("Forbidden", 403);
  const user = await currentWorkingUser();
  if (user === null) return badRequest("Sign in again first.", 401);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!canvassOpenTo(user)) return notFound();
  const action = String((await smallJson(request))?.action ?? "");
  const r = await inDivision(user, (tx) => changeSession(tx, user.userId, action));
  return r.ok ? NextResponse.json({ session: r.session }) : badRequest(r.problem, 422);
}
