import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { can } from "@reroof/auth";
import { lockToken, mailKey, saveMailbox } from "@reroof/db";
import { finishEmailSignIn, isEmailSignInAnswer } from "@/lib/email-signin";
import { finishConnect, providerConfig } from "@/lib/mail-providers";
import { currentWorkingUser, inDivision, pageOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Google or Microsoft sends the owner back here after they allow (or don't allow) sending. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const back = new URL("/settings/email", request.url);
  const fail = (code: string) => {
    back.searchParams.set("e", code);
    const res = NextResponse.redirect(back, 303);
    res.cookies.set("rp_mail_state", "", { path: "/api/mail/callback", maxAge: 0 });
    return res;
  };
  if (provider !== "google" && provider !== "microsoft") return new NextResponse("Not found", { status: 404 });
  // Signing in to the CRM with email comes back to this same address.
  if (await isEmailSignInAnswer(request, provider)) return finishEmailSignIn(request, provider);
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  if (!can(user.role, "settings.manage") || user.readOnly) return fail("owner");
  const url = new URL(request.url);
  if (url.searchParams.get("error")) return fail("declined");
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const saved = (await cookies()).get("rp_mail_state")?.value ?? "";
  const [savedState = "", savedProvider = "", savedUser = ""] = saved.split(".");
  if (!code || !state || !same(state, savedState) || savedProvider !== provider || savedUser !== user.userId) {
    return fail("state");
  }
  const cfg = providerConfig(provider);
  const key = mailKey();
  if (!cfg || !key) return fail("setup");
  const done = await finishConnect(provider, cfg, code, `${await pageOrigin()}/api/mail/callback/${provider}`);
  if ("problem" in done) {
    back.searchParams.set("problem", done.problem);
    return fail("provider");
  }
  await inDivision(user, (tx) =>
    saveMailbox(tx, {
      provider,
      email: done.email,
      displayName: done.name,
      tokenLocked: lockToken(done.refreshToken, key),
      userId: user.userId,
    }),
  );
  back.searchParams.set("m", "connected");
  const res = NextResponse.redirect(back, 303);
  res.cookies.set("rp_mail_state", "", { path: "/api/mail/callback", maxAge: 0 });
  return res;
}
