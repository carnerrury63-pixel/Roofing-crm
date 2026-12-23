import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { currentMailbox, MAIL_PROVIDER_NAMES, mailKey } from "@reroof/db";
import { Shell } from "@/components/shell";
import { providerConfig } from "@/lib/mail-providers";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

const PROBLEMS: Record<string, string> = {
  setup:
    "Email connecting isn't set up on the server yet. The app keys from Google or Microsoft need to be added first.",
  declined: "You didn't allow sending, so nothing was connected.",
  state: "That sign-in didn't match this page. Start again from the Connect button.",
  owner: "Only the owner can connect email.",
  none: "Connect a mailbox first.",
};

/** Connect the company's own Gmail or Outlook so quotes, agreements and other approved email go out from it. */
export default async function EmailSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const q = await searchParams;
  const [branding, [box, tz]] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const zone = await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings");
      return [await currentMailbox(tx), zone?.time_zone ?? "America/Chicago"] as const;
    }),
  ]);
  const ready = { google: providerConfig("google") !== null, microsoft: providerConfig("microsoft") !== null };
  const keyOk = mailKey() !== null;
  const when = (d: Date) =>
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: tz,
    }).format(d);
  const problem = q.problem ?? (q.e ? PROBLEMS[q.e] : null);
  return (
    <Shell user={user} branding={branding} section="email" title="Email">
      <p className="muted">
        Send quotes, agreements and other approved email from your own Gmail or Outlook address, for free. Replies come
        back to your own inbox. The CRM can only send. It can&apos;t read your email.
      </p>
      {q.m === "connected" && <p className="notice notice-ok">Connected. Email will go out from this address.</p>}
      {q.m === "disconnected" && (
        <p className="notice notice-ok">Disconnected. Nothing will be sent until you connect again.</p>
      )}
      {q.m === "test" && <p className="notice notice-ok">Test email sent. Check the inbox.</p>}
      {problem && (
        <p className="notice notice-error" role="alert">
          {problem}
        </p>
      )}
      <section className="panel">
        {box ? (
          <>
            <h2 className="section-title">Connected</h2>
            <dl className="facts">
              <div>
                <dt>Sends from</dt>
                <dd>{box.email}</dd>
              </div>
              <div>
                <dt>Service</dt>
                <dd>{MAIL_PROVIDER_NAMES[box.provider]}</dd>
              </div>
              <div>
                <dt>Connected</dt>
                <dd>
                  {when(box.connectedAt)}
                  {box.connectedByName ? ` by ${box.connectedByName}` : ""}
                </dd>
              </div>
              <div>
                <dt>Last sent</dt>
                <dd>{box.lastSentAt ? when(box.lastSentAt) : "Nothing yet"}</dd>
              </div>
            </dl>
            {box.lastError && (
              <p className="notice notice-error" role="alert">
                {box.lastError}
              </p>
            )}
            <div className="row-actions">
              <form method="post" action="/api/mail">
                <input type="hidden" name="action" value="test" />
                <button className="btn btn-primary">Send me a test email</button>
              </form>
              <form method="post" action="/api/mail">
                <input type="hidden" name="action" value="disconnect" />
                <button className="btn btn-quiet">Disconnect</button>
              </form>
            </div>
            <p className="muted small">
              Only email approved after you connected goes out by itself. Older messages in the Outbox go when someone
              presses Send now.
            </p>
          </>
        ) : (
          <>
            <h2 className="section-title">Connect your email</h2>
            <p>Pick where your company email lives. You&apos;ll sign in there and tap Allow.</p>
            <div className="row-actions">
              <a
                className={`btn btn-primary${ready.google && keyOk ? "" : " is-disabled"}`}
                href={ready.google && keyOk ? "/api/mail/connect/google" : undefined}
              >
                Connect Gmail
              </a>
              <a
                className={`btn btn-primary${ready.microsoft && keyOk ? "" : " is-disabled"}`}
                href={ready.microsoft && keyOk ? "/api/mail/connect/microsoft" : undefined}
              >
                Connect Outlook
              </a>
            </div>
            {(!ready.google || !ready.microsoft || !keyOk) && (
              <p className="muted small">
                {!keyOk || (!ready.google && !ready.microsoft)
                  ? "Not available yet: the free app keys from Google and Microsoft still need to be added to the server."
                  : !ready.google
                    ? "Gmail isn't available yet: Google's free app key still needs to be added."
                    : "Outlook isn't available yet: Microsoft's free app key still needs to be added."}
              </p>
            )}
            <p className="muted small">
              Works with Gmail, Google Workspace, Outlook.com and Microsoft 365. Until Google finishes reviewing the
              CRM, Google shows a &ldquo;not verified&rdquo; screen first. Tap Advanced, then continue.
            </p>
          </>
        )}
      </section>
    </Shell>
  );
}
