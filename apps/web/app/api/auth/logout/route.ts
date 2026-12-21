import { NextResponse } from "next/server";
import { revokeSession } from "@reroof/auth";
import { db, sameOrigin, SESSION_COOKIE } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const token = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  if (token) await revokeSession(db(), decodeURIComponent(token));
  const response = NextResponse.redirect(new URL("/login?out=1", request.url), 303);
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
