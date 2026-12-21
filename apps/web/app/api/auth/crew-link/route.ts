import { NextResponse } from "next/server";
import { createSession } from "@reroof/auth";
import { redeemCrewSigninLink } from "@reroof/db";
import { cookieOptions, db, sameOrigin, SESSION_COOKIE, userAgent } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const form = await request.formData();
  const token = String(form.get("token") ?? "").slice(0, 80);
  const used = await redeemCrewSigninLink(db(), token);
  if (used === null) {
    const back = new URL(`/c/${encodeURIComponent(token)}`, request.url);
    back.searchParams.set("e", "1");
    return NextResponse.redirect(back, 303);
  }
  const agent = await userAgent();
  const session = await db().platform((tx) =>
    createSession(tx, {
      userId: used.userId,
      tenantId: used.tenantId,
      role: "crew",
      method: "crew_link",
      ...(agent ? { userAgent: agent } : {}),
    }),
  );
  const response = NextResponse.redirect(new URL("/crew", request.url), 303);
  response.cookies.set(SESSION_COOKIE, session.token, cookieOptions(session.expiresAt));
  return response;
}
