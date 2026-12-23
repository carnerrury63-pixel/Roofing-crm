import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { mailKey } from "@reroof/db";
import { authorizeUrl, providerConfig } from "@/lib/mail-providers";
import { currentWorkingUser, pageOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Sends the owner to Google or Microsoft to allow sending email. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  if (!can(user.role, "settings.manage") || user.readOnly) return new NextResponse("Not allowed", { status: 403 });
  const { provider } = await params;
  if (provider !== "google" && provider !== "microsoft") return new NextResponse("Not found", { status: 404 });
  const cfg = providerConfig(provider);
  const back = new URL("/settings/email", request.url);
  if (!cfg || !mailKey()) {
    back.searchParams.set("e", "setup");
    return NextResponse.redirect(back, 303);
  }
  const state = randomBytes(24).toString("base64url");
  const origin = await pageOrigin();
  const res = NextResponse.redirect(authorizeUrl(provider, cfg, `${origin}/api/mail/callback/${provider}`, state), 303);
  // The state comes back with the answer; it must match, and only for this browser, or the answer is ignored.
  res.cookies.set("rp_mail_state", `${state}.${provider}.${user.userId}`, {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax",
    path: "/api/mail/callback",
    maxAge: 600,
  });
  return res;
}
