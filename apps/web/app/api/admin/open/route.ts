import { NextResponse } from "next/server";
import { platformSwitchTenant, revokeSession } from "@reroof/auth";
import { cookieOptions, currentWorkingUser, db, sameOrigin, SESSION_COOKIE } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Platform staff step into another company to set it up. Recorded in that company's history. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null || !user.isPlatformAdmin) return new NextResponse("Not found", { status: 404 });
  const tenantId = String((await request.formData()).get("tenant") ?? "");
  if (!UUID.test(tenantId)) return new NextResponse("Bad request", { status: 400 });

  const session = await platformSwitchTenant(db(), {
    adminUserId: user.userId,
    tenantId,
    reason: "Platform owner opened the company from the Companies page.",
  });
  const old = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  if (old) await revokeSession(db(), decodeURIComponent(old));
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.set(SESSION_COOKIE, session.token, cookieOptions(session.expiresAt));
  return response;
}
