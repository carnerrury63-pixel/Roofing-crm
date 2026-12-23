import { identitiesForUser, PROVIDER_LABEL } from "@reroof/db";
import { Shell } from "@/components/shell";
import { EmailSignInButtons, anyEmailSignIn } from "@/components/email-sign-in";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

const NOTES: Record<string, string> = {
  declined: "Linking was cancelled.",
  state: "That took too long or came from another window. Try again.",
  email_setup: "Signing in with Google or Microsoft isn't switched on yet.",
};

/** Each person: how they sign in, and linking their work email. */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const branding = await tenantBranding(user.tenantId);
  const q = await searchParams;
  const [linked, me] = await Promise.all([
    db().platform((tx) => identitiesForUser(tx, user.userId)),
    db().platform((tx) => tx.one<{ email: string }>("SELECT email FROM users WHERE id = $1", [user.userId])),
  ]);
  const has = new Set(linked.map((i) => i.provider));
  const label = q.p === "Microsoft" ? "Microsoft" : "Google";
  const problem =
    q.e === "wrong_account"
      ? `You signed in as ${(q.got ?? "").slice(0, 120)}. Use the account for ${(q.want ?? "").slice(0, 120)}, the address your company has for you.`
      : q.e === "provider" && q.problem
        ? q.problem.slice(0, 200)
        : q.e
          ? (NOTES[q.e] ?? null)
          : null;

  return (
    <Shell user={user} branding={branding} section="more" title="Your sign-in">
      <section className="panel">
        <p className="muted">
          You&apos;re {me?.email}. Sign in with that work email&apos;s Google or Microsoft account and you won&apos;t
          need a separate password. When you allow it, estimates and updates you send go out from your address. The CRM
          can&apos;t read your email.
        </p>
        {q.m === "linked" && (
          <p className="notice notice-ok">{label} is linked. Estimates and updates you send go from your address.</p>
        )}
        {q.m === "linked_nosend" && (
          <p className="notice notice-warn">
            {label} is linked for signing in, but sending wasn&apos;t allowed. Link it again and allow sending to send
            from your address.
          </p>
        )}
        {problem && (
          <p className="notice notice-error" role="alert">
            {problem}
          </p>
        )}
        {linked.length > 0 && (
          <ul className="portal-links">
            {linked.map((i) => (
              <li key={i.id}>
                <span>
                  <strong>{PROVIDER_LABEL[i.provider]}</strong> · {i.email}
                  <span className="muted">
                    {" "}
                    · {i.blockedAt ? "needs signing in again" : i.canSend ? "signs in and sends" : "signs in only"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {linked.length > 0 && user.role !== "owner" && (
          <p className="small muted">Your password no longer works here. You sign in with your email account.</p>
        )}
        {anyEmailSignIn() ? (
          <>
            {!has.has("google") && <EmailSignInButtons mode="link" verb="Link" only="google" />}
            {!has.has("microsoft") && <EmailSignInButtons mode="link" verb="Link" only="microsoft" />}
            {linked.some((i) => i.blockedAt || !i.canSend) && (
              <EmailSignInButtons
                mode="link"
                verb="Allow sending again"
                only={linked.find((i) => i.blockedAt || !i.canSend)?.provider}
              />
            )}
          </>
        ) : (
          <p className="small muted">
            Signing in with Google or Microsoft will show up here once it&apos;s switched on.
          </p>
        )}
      </section>
    </Shell>
  );
}
