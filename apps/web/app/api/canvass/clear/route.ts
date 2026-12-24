import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { clearDoNotKnock } from "@reroof/db";
import { badRequest, notFound, smallJson } from "@/lib/canvass";
import { canvassOpenTo } from "@/lib/product";
import { currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** A manager clears a do-not-knock, with a reason. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return badRequest("Forbidden", 403);
  const user = await currentWorkingUser();
  if (user === null) return badRequest("Sign in again first.", 401);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  if (!canvassOpenTo(user) || !can(user.role, "canvass.manage")) return notFound();
  const body = await smallJson(request);
  const problem = await inDivision(user, (tx) =>
    clearDoNotKnock(tx, { doorId: String(body?.door ?? ""), reason: String(body?.reason ?? "") }, user.userId),
  );
  return problem ? badRequest(problem, 422) : NextResponse.json({ ok: true });
}
