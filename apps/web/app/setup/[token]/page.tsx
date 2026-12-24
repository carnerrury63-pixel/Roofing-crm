import { MIN_PASSWORD_LENGTH } from "@reroof/auth";
import { PRODUCT_NAME, THEME_CHOICE } from "@/lib/product";
import { ThemePicker } from "@/components/theme-picker";
import { BrandMark, brandStyle } from "@/lib/brand";
import { anyEmailSignIn, EmailSignInButtons } from "@/components/email-sign-in";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  expired: "This link has expired or was already used. Ask for a new one.",
  weak: `Use at least ${MIN_PASSWORD_LENGTH} characters, and don't just repeat one character.`,
  mismatch: "The two passwords don't match.",
  declined: "Sign-in was cancelled. Try again when you're ready.",
  state: "That sign-in took too long or came from another window. Try again.",
  email_setup: "Signing in with Google or Microsoft isn't switched on yet. Choose a password for now.",
};

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
};

export default async function SetupPage({ params, searchParams }: Props) {
  const { token } = await params;
  const q = await searchParams;
  const e = q.e;
  const error =
    e === "wrong_account"
      ? `You signed in as ${(q.got ?? "").slice(0, 120)}. Use the account for ${(q.want ?? "").slice(0, 120)}, the address you were invited with.`
      : e === "provider" && q.problem
        ? q.problem.slice(0, 200)
        : e
          ? ERRORS[e]
          : undefined;
  const email = anyEmailSignIn();

  return (
    <main className="auth" style={brandStyle()}>
      <div className="auth-card">
        <div className="brand">
          <BrandMark />
          {PRODUCT_NAME}
        </div>
        {email ? (
          <div>
            <h1>Sign in with your work email</h1>
            <p className="sub">
              Use the email account your company gave you. When you tap Allow, the CRM can also send estimates and
              updates from your address. It can&apos;t read your email.
            </p>
          </div>
        ) : (
          <div>
            <h1>Choose your password</h1>
            <p className="sub">At least {MIN_PASSWORD_LENGTH} characters. A short sentence works well.</p>
          </div>
        )}
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        {email && (
          <>
            <EmailSignInButtons mode="invite" token={token} verb="Continue" />
            <p className="auth-or">or choose a password</p>
          </>
        )}
        <form className="stack" method="post" action="/api/auth/setup">
          <input type="hidden" name="token" value={token} />
          <label>
            New password
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={200}
            />
          </label>
          <label>
            Type it again
            <input
              name="confirm"
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={200}
            />
          </label>
          {THEME_CHOICE && (
            <ThemePicker legend="How should the app look? You can change this later under More, Appearance." />
          )}
          <button className="btn btn-primary" type="submit">
            Save password
          </button>
        </form>
      </div>
    </main>
  );
}
