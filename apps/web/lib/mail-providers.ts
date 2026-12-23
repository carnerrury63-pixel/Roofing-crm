import "server-only";
import type { MailProvider } from "@reroof/db";

/**
 * Gmail and Outlook: asking the owner for send-only permission, turning the answer into a long-lived key,
 * swapping that key for a short-lived one, and sending. Google and Microsoft addresses can be pointed at a
 * stand-in (MAIL_PROVIDER_BASE) so tests never send real email.
 */

type Fetch = typeof fetch;

export type ProviderConfig = { clientId: string; clientSecret: string };

/** The app keys from Google Cloud or Microsoft Entra, from the server's settings. Null if not set up. */
export function providerConfig(
  p: MailProvider,
  env: Record<string, string | undefined> = process.env,
): ProviderConfig | null {
  const id = (p === "google" ? env.GOOGLE_CLIENT_ID : env.MICROSOFT_CLIENT_ID)?.trim();
  const secret = (p === "google" ? env.GOOGLE_CLIENT_SECRET : env.MICROSOFT_CLIENT_SECRET)?.trim();
  return id && secret ? { clientId: id, clientSecret: secret } : null;
}

const base = (env: Record<string, string | undefined> = process.env) =>
  env.MAIL_PROVIDER_BASE?.replace(/\/$/, "") || null;

function urls(p: MailProvider) {
  const stand = base();
  if (p === "google") {
    return {
      authorize: stand ? `${stand}/google/authorize` : "https://accounts.google.com/o/oauth2/v2/auth",
      token: stand ? `${stand}/google/token` : "https://oauth2.googleapis.com/token",
      send: stand ? `${stand}/google/send` : "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      revoke: stand ? `${stand}/google/revoke` : "https://oauth2.googleapis.com/revoke",
    };
  }
  return {
    authorize: stand
      ? `${stand}/microsoft/authorize`
      : "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: stand ? `${stand}/microsoft/token` : "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    send: stand ? `${stand}/microsoft/send` : "https://graph.microsoft.com/v1.0/me/sendMail",
    me: stand ? `${stand}/microsoft/me` : "https://graph.microsoft.com/v1.0/me",
  };
}

/** Only what's needed: send email, and who the mailbox is. Never reading anyone's email. */
const SCOPES: Record<MailProvider, string> = {
  google: "openid email profile https://www.googleapis.com/auth/gmail.send",
  microsoft: "offline_access openid email profile User.Read Mail.Send",
};

export function authorizeUrl(p: MailProvider, cfg: ProviderConfig, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES[p],
    state,
    prompt: p === "google" ? "consent" : "select_account",
  });
  if (p === "google") {
    q.set("access_type", "offline");
    q.set("include_granted_scopes", "true");
  }
  return `${urls(p).authorize}?${q.toString()}`;
}

type TokenAnswer = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
};

async function tokenCall(
  p: MailProvider,
  cfg: ProviderConfig,
  form: Record<string, string>,
  f: Fetch,
): Promise<TokenAnswer> {
  const res = await f(urls(p).token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...form }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const json = (await res.json().catch(() => ({}))) as TokenAnswer;
  if (!res.ok && !json.error) json.error = `http_${res.status}`;
  return json;
}

const claims = (idToken: string | undefined): Record<string, unknown> => {
  const part = idToken?.split(".")[1];
  if (!part) return {};
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

/** Turns the owner's "Allow" into the mailbox's address and long-lived key. */
export async function finishConnect(
  p: MailProvider,
  cfg: ProviderConfig,
  code: string,
  redirectUri: string,
  f: Fetch = fetch,
): Promise<{ email: string; name: string; refreshToken: string } | { problem: string }> {
  const t = await tokenCall(
    p,
    cfg,
    { grant_type: "authorization_code", code, redirect_uri: redirectUri, scope: SCOPES[p] },
    f,
  );
  if (t.error || !t.access_token) return { problem: "Google or Microsoft didn't finish connecting. Try again." };
  if (!t.refresh_token)
    return {
      problem:
        "The connection didn't include ongoing permission. Disconnect the CRM in your account settings and connect again.",
    };
  if (p === "google" && t.scope && !t.scope.includes("gmail.send")) {
    return { problem: "Sending wasn't allowed. Connect again and tick the box to send email." };
  }
  let email = "";
  let name = "";
  if (p === "google") {
    const c = claims(t.id_token);
    email = typeof c.email === "string" ? c.email : "";
    name = typeof c.name === "string" ? c.name : "";
    if (c.email_verified === false) return { problem: "That Google account's email isn't verified." };
  } else {
    const res = await f(urls("microsoft").me ?? "", {
      headers: { authorization: `Bearer ${t.access_token}` },
      signal: AbortSignal.timeout(15000),
    });
    const me = (await res.json().catch(() => ({}))) as {
      mail?: string;
      userPrincipalName?: string;
      displayName?: string;
    };
    email = me.mail || me.userPrincipalName || "";
    name = me.displayName ?? "";
  }
  if (!email.includes("@")) return { problem: "The mailbox's address couldn't be read. Try again." };
  return { email: email.toLowerCase(), name, refreshToken: t.refresh_token };
}

/** Signing in to the CRM: the same send-only permission, plus who the account is. */
export function signInUrl(
  p: MailProvider,
  cfg: ProviderConfig,
  redirectUri: string,
  state: string,
  opts: { consent: boolean; hint?: string },
): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPES[p],
    state,
    prompt: opts.consent ? "consent" : "select_account",
  });
  if (opts.hint) q.set("login_hint", opts.hint);
  if (p === "google") {
    q.set("access_type", "offline");
    q.set("include_granted_scopes", "true");
  }
  return `${urls(p).authorize}?${q.toString()}`;
}

export type SignedIn = {
  subject: string;
  email: string;
  name: string;
  refreshToken: string | null;
  canSend: boolean;
};

/** Turns Google's or Microsoft's answer into the account's permanent id, address and (maybe) a long-lived key. */
export async function finishSignIn(
  p: MailProvider,
  cfg: ProviderConfig,
  code: string,
  redirectUri: string,
  f: Fetch = fetch,
): Promise<SignedIn | { problem: string }> {
  const t = await tokenCall(
    p,
    cfg,
    { grant_type: "authorization_code", code, redirect_uri: redirectUri, scope: SCOPES[p] },
    f,
  );
  if (t.error || !t.access_token) return { problem: "Google or Microsoft didn't finish signing you in. Try again." };
  const c = claims(t.id_token);
  const scope = t.scope ?? "";
  if (p === "google") {
    const sub = typeof c.sub === "string" ? c.sub : "";
    const email = typeof c.email === "string" ? c.email.toLowerCase() : "";
    if (!sub || !email.includes("@")) return { problem: "Google didn't say who you are. Try again." };
    if (c.email_verified !== true) return { problem: "That Google account's email isn't verified." };
    return {
      subject: sub,
      email,
      name: typeof c.name === "string" ? c.name : "",
      refreshToken: t.refresh_token ?? null,
      canSend: scope.includes("gmail.send"),
    };
  }
  const res = await f(urls("microsoft").me ?? "", {
    headers: { authorization: `Bearer ${t.access_token}` },
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  const me = (await res?.json().catch(() => ({}))) as {
    id?: string;
    mail?: string;
    userPrincipalName?: string;
    displayName?: string;
  };
  const tid = typeof c.tid === "string" ? c.tid : "";
  const oid = typeof c.oid === "string" ? c.oid : (me.id ?? "");
  const email = (me.mail || me.userPrincipalName || "").toLowerCase();
  if (!res?.ok || !tid || !oid || !email.includes("@")) {
    return { problem: "Microsoft didn't say who you are. Try again." };
  }
  return {
    subject: `${tid}:${oid}`,
    email,
    name: me.displayName ?? "",
    refreshToken: t.refresh_token ?? null,
    canSend: /(^|\s)(https:\/\/graph\.microsoft\.com\/)?Mail\.Send(\s|$)/i.test(scope),
  };
}

/** A short-lived key to send with. "revoked" means the owner took the permission away. */
export async function accessToken(
  p: MailProvider,
  cfg: ProviderConfig,
  refreshToken: string,
  f: Fetch = fetch,
): Promise<{ token: string; newRefresh: string | null } | { problem: string; revoked: boolean }> {
  const t = await tokenCall(
    p,
    cfg,
    {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      ...(p === "microsoft" ? { scope: SCOPES.microsoft } : {}),
    },
    f,
  );
  if (t.error || !t.access_token) {
    const revoked = t.error === "invalid_grant" || t.error === "unauthorized_client";
    return {
      problem: revoked
        ? "The mailbox's permission was taken away or expired. Connect it again in Settings, Email."
        : "Couldn't reach Google or Microsoft. It will try again.",
      revoked,
    };
  }
  return {
    token: t.access_token,
    newRefresh: t.refresh_token && t.refresh_token !== refreshToken ? t.refresh_token : null,
  };
}

export type OutgoingFile = { name: string; type: string; bytes: Uint8Array };
export type Outgoing = {
  fromEmail: string;
  fromName: string;
  to: string;
  toName: string;
  subject: string;
  text: string;
  files: OutgoingFile[];
};

/** Header text that can't break out of its line, with non-English letters encoded. */
const headerSafe = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
const encodeWord = (s: string) =>
  /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
const address = (name: string, email: string) => {
  const n = headerSafe(name).replace(/"/g, "'");
  return n ? `${encodeWord(`"${n}"`)} <${headerSafe(email)}>` : `<${headerSafe(email)}>`;
};
const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, "$&\r\n");

/** The email as one MIME message (what Gmail wants). */
export function mimeMessage(m: Outgoing): string {
  const boundary = `rp_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
  const head = [
    `From: ${address(m.fromName, m.fromEmail)}`,
    `To: ${address(m.toName, m.to)}`,
    `Subject: ${encodeWord(headerSafe(m.subject))}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  const parts = [
    [
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrap76(Buffer.from(m.text, "utf8").toString("base64")),
    ].join("\r\n"),
    ...m.files.map((f) =>
      [
        `--${boundary}`,
        `Content-Type: ${f.type}; name="${headerSafe(f.name).replace(/"/g, "'")}"`,
        `Content-Disposition: attachment; filename="${headerSafe(f.name).replace(/"/g, "'")}"`,
        "Content-Transfer-Encoding: base64",
        "",
        wrap76(Buffer.from(f.bytes).toString("base64")),
      ].join("\r\n"),
    ),
  ];
  return `${head.join("\r\n")}\r\n\r\n${parts.join("\r\n")}\r\n--${boundary}--\r\n`;
}

/** Sends one email. permanent means trying again won't help (a bad address, too big). */
export async function sendEmail(
  p: MailProvider,
  token: string,
  m: Outgoing,
  f: Fetch = fetch,
): Promise<{ id: string | null } | { problem: string; permanent: boolean }> {
  try {
    const res =
      p === "google"
        ? await f(urls("google").send, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({ raw: Buffer.from(mimeMessage(m), "utf8").toString("base64url") }),
            signal: AbortSignal.timeout(30000),
          })
        : await f(urls("microsoft").send, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify({
              message: {
                subject: m.subject,
                body: { contentType: "Text", content: m.text },
                toRecipients: [{ emailAddress: { address: m.to, name: m.toName } }],
                attachments: m.files.map((file) => ({
                  "@odata.type": "#microsoft.graph.fileAttachment",
                  name: file.name,
                  contentType: file.type,
                  contentBytes: Buffer.from(file.bytes).toString("base64"),
                })),
              },
              saveToSentItems: true,
            }),
            signal: AbortSignal.timeout(30000),
          });
    if (res.ok) {
      const json = (await res.json().catch(() => ({}))) as { id?: string };
      return { id: json.id ?? null };
    }
    if (res.status === 400 || res.status === 413) {
      return {
        problem: "Google or Microsoft turned this email down. Check the address and attachments.",
        permanent: true,
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        problem: "The mailbox isn't allowed to send right now. Connect it again in Settings, Email.",
        permanent: false,
      };
    }
    if (res.status === 429)
      return { problem: "The mailbox hit its sending limit for now. It will try again.", permanent: false };
    return { problem: "Google or Microsoft had a problem. It will try again.", permanent: false };
  } catch {
    return { problem: "Couldn't reach Google or Microsoft. It will try again.", permanent: false };
  }
}
