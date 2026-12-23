import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { peekSetupLink, signInWithIdentity, useSetupLinkForEmailSignIn } from "@reroof/auth";
import {
  identityBySubject,
  linkIdentity,
  lockToken,
  mailKey,
  noteIdentitySignIn,
  PROVIDER_LABEL,
  type MailProvider,
} from "@reroof/db";
import { finishSignIn, providerConfig, signInUrl } from "./mail-providers";
import { cookieOptions, currentUser, db, pageOrigin, SESSION_COOKIE } from "./server";

/**
 * Signing in to the CRM with your own Google or Microsoft email, linking it from an invite, or linking it while
 * signed in. Google and Microsoft send people back to the same address the email connection uses, so no extra
 * setup is needed with them; a separate cookie says which of the two this answer is for.
 */

export const AUTH_STATE_COOKIE = "rp_auth_state";
type Mode = "signin" | "invite" | "link";
const isMode = (m: string): m is Mode => m === "signin" || m === "invite" || m === "link";

/** True when this server has what email sign-in needs (the app keys and the locking key). */
export function emailSignInReady(p: MailProvider): boolean {
  return providerConfig(p) !== null && mailKey() !== null;
}

export const enc = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const dec = (s: string) => {
  try {
    return Buffer.from(s, "base64url").toString("utf8");
  } catch {
    return "";
  }
};
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};

async function emailOf(userId: string): Promise<string> {
  const r = await db().platform((tx) => tx.one<{ email: string }>("SELECT email FROM users WHERE id = $1", [userId]));
  return r?.email ?? "";
}

function whereBack(mode: Mode, ref: string): string {
  if (mode === "invite") return `/setup/${ref}`;
  if (mode === "link") return "/account";
  return "/login";
}

/** Sends the person to Google or Microsoft. */
export async function startEmailSignIn(request: Request, provider: MailProvider): Promise<NextResponse> {
  const url = new URL(request.url);
  const mode = url.searchParams.get("mode") ?? "signin";
  if (!isMode(mode)) return new NextResponse("Not found", { status: 404 });
  let ref = "";
  let hint: string | undefined;
  if (mode === "invite") {
    ref = url.searchParams.get("t") ?? "";
    const invite = await peekSetupLink(db(), ref);
    if (!invite) return NextResponse.redirect(new URL(`/setup/${encodeURIComponent(ref)}`, request.url), 303);
    hint = invite.email;
  } else if (mode === "link") {
    const user = await currentUser();
    if (!user) return NextResponse.redirect(new URL("/login", request.url), 303);
    ref = user.userId;
    hint = await emailOf(user.userId);
  } else {
    const tenant = url.searchParams.get("tenant") ?? "";
    ref = /^[a-z0-9-]{1,48}$/.test(tenant) ? tenant : "";
  }
  const cfg = providerConfig(provider);
  if (!cfg || !mailKey()) {
    return NextResponse.redirect(new URL(`${whereBack(mode, ref)}?e=email_setup`, request.url), 303);
  }
  const state = randomBytes(24).toString("base64url");
  const origin = await pageOrigin();
  // A fresh "Allow" (and so a long-lived key) when linking, or when asked to (the key was lost).
  const consent = mode !== "signin" || url.searchParams.get("again") === "1";
  const res = NextResponse.redirect(
    signInUrl(provider, cfg, `${origin}/api/mail/callback/${provider}`, state, {
      consent,
      ...(hint ? { hint } : {}),
    }),
    303,
  );
  res.cookies.set(AUTH_STATE_COOKIE, [state, mode, provider, enc(ref), consent ? "1" : "0"].join("."), {
    httpOnly: true,
    secure: origin.startsWith("https://"),
    sameSite: "lax",
    path: "/api/mail/callback",
    maxAge: 600,
  });
  return res;
}

/** Whether this answer from Google or Microsoft belongs to an email sign-in (and not the owner connecting email). */
export async function isEmailSignInAnswer(request: Request, provider: string): Promise<boolean> {
  const saved = (await cookies()).get(AUTH_STATE_COOKIE)?.value ?? "";
  const [state = "", , savedProvider = ""] = saved.split(".");
  const got = new URL(request.url).searchParams.get("state") ?? "";
  return savedProvider === provider && same(state, got);
}

/** Google or Microsoft sent the person back: sign them in, or link the account. */
export async function finishEmailSignIn(request: Request, provider: MailProvider): Promise<NextResponse> {
  const url = new URL(request.url);
  const saved = (await cookies()).get(AUTH_STATE_COOKIE)?.value ?? "";
  const [state = "", modeRaw = "", savedProvider = "", refEnc = "", consentFlag = "0"] = saved.split(".");
  const mode: Mode = isMode(modeRaw) ? modeRaw : "signin";
  const ref = dec(refEnc);
  const go = (path: string, q: Record<string, string> = {}) => {
    const to = new URL(path, request.url);
    for (const [k, v] of Object.entries(q)) to.searchParams.set(k, v.slice(0, 2000));
    const res = NextResponse.redirect(to, 303);
    res.cookies.set(AUTH_STATE_COOKIE, "", { path: "/api/mail/callback", maxAge: 0 });
    return res;
  };
  const back = whereBack(mode, ref);
  if (savedProvider !== provider || !same(state, url.searchParams.get("state") ?? "")) return go(back, { e: "state" });
  if (url.searchParams.get("error")) return go(back, { e: "declined" });
  const cfg = providerConfig(provider);
  const key = mailKey();
  if (!cfg || !key) return go(back, { e: "email_setup" });
  const who = await finishSignIn(
    provider,
    cfg,
    url.searchParams.get("code") ?? "",
    `${await pageOrigin()}/api/mail/callback/${provider}`,
  );
  if ("problem" in who) return go(back, { e: "provider", problem: who.problem });
  const tokenLocked = who.refreshToken ? lockToken(who.refreshToken, key) : null;
  const label = PROVIDER_LABEL[provider];

  if (mode === "invite" || mode === "link") {
    let userId: string;
    let wantEmail: string;
    if (mode === "invite") {
      const invite = await peekSetupLink(db(), ref);
      if (!invite) return go(back, { e: "expired" });
      userId = invite.userId;
      wantEmail = invite.email;
    } else {
      const user = await currentUser();
      if (!user || user.userId !== ref) return go("/login");
      userId = user.userId;
      wantEmail = await emailOf(user.userId);
    }
    // The account has to be the address the company knows them by; that's what the company can shut off.
    if (who.email !== wantEmail.toLowerCase()) return go(back, { e: "wrong_account", want: wantEmail, got: who.email });
    const linked = await db().platform((tx) =>
      linkIdentity(tx, {
        userId,
        provider,
        subject: who.subject,
        email: who.email,
        displayName: who.name,
        tokenLocked,
        canSend: who.canSend,
        actor: userId,
      }),
    );
    if ("problem" in linked) return go(back, { e: "provider", problem: linked.problem });
    if (mode === "link") return go("/account", { m: who.canSend ? "linked" : "linked_nosend", p: label });
    if (!(await useSetupLinkForEmailSignIn(db(), { token: ref, userId }))) return go(back, { e: "expired" });
  } else {
    const found = await db().platform((tx) => identityBySubject(tx, provider, who.subject));
    if (!found) return go("/login", { e: "not_linked", p: label, ...(ref ? { c: ref } : {}) });
    // Google only hands back a long-lived key on a fresh "Allow". If the old one stopped working, ask once more.
    if (!tokenLocked && (found.blockedAt || !found.canSend) && consentFlag !== "1") {
      const again = new URL(`/api/auth/email/${provider}`, request.url);
      again.searchParams.set("mode", "signin");
      again.searchParams.set("again", "1");
      if (ref) again.searchParams.set("tenant", ref);
      return go(`${again.pathname}${again.search}`);
    }
    await db().platform((tx) =>
      noteIdentitySignIn(tx, found.id, {
        email: who.email,
        displayName: who.name,
        tokenLocked,
        canSend: who.canSend,
      }),
    );
  }

  const result = await signInWithIdentity(db(), {
    provider,
    subject: who.subject,
    ...(mode === "signin" && ref ? { tenantSlug: ref } : {}),
    userAgent: request.headers.get("user-agent") ?? "",
  });
  if (!result.ok) {
    if (result.reason === "choose_tenant") {
      const t = result.tenants.map((x) => `${encodeURIComponent(x.slug)}~${encodeURIComponent(x.companyName)}`);
      return go("/login", { e: "choose", via: provider, t: t.join(",") });
    }
    return go("/login", { e: result.reason === "invalid" ? "not_linked" : result.reason, p: label });
  }
  const res = go("/home");
  res.cookies.set(SESSION_COOKIE, result.token, cookieOptions(result.expiresAt));
  return res;
}
