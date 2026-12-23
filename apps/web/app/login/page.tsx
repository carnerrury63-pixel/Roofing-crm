import { redirect } from "next/navigation";
import { PRODUCT_TAGLINE } from "@/lib/product";
import { BrandMark, ProductLogo, brandStyle } from "@/lib/brand";
import { currentUser, loginBranding } from "@/lib/server";
import { anyEmailSignIn, EmailSignInButtons } from "@/components/email-sign-in";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  missing: "Enter your email and password.",
  invalid: "That email and password don't match. Try again.",
  locked: "Too many tries. Wait 15 minutes, then try again.",
  no_access: "Your account isn't active here. Ask your owner to invite you.",
  choose: "You work with more than one company. Pick one to open.",
  use_email: "Your company has you sign in with your work email. Tap Sign in with Google or Microsoft below.",
  declined: "Sign-in was cancelled. Try again when you're ready.",
  state: "That sign-in took too long or came from another window. Try again.",
  email_setup: "Signing in with Google or Microsoft isn't switched on yet. Use your password for now.",
  provider: "Google or Microsoft couldn't finish signing you in. Try again.",
};

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function LoginPage({ searchParams }: Props) {
  if (await currentUser()) redirect("/");
  const params = await searchParams;
  const via = params.via === "google" || params.via === "microsoft" ? params.via : null;
  const label = params.p === "Microsoft" ? "Microsoft" : "Google";
  const error =
    params.e === "not_linked"
      ? `That ${label} account isn't set up to sign in here yet. Use the invite link your company sent you, or sign in with your password and link it under More, Your sign-in.`
      : params.e === "provider" && params.problem
        ? params.problem.slice(0, 200)
        : params.e
          ? ERRORS[params.e]
          : undefined;
  const company = await loginBranding(params.c);
  const choices = (params.t ?? "")
    .split(",")
    .filter(Boolean)
    .map((pair) => {
      const [slug, name] = pair.split("~");
      return { slug: decodeURIComponent(slug ?? ""), name: decodeURIComponent(name ?? "") };
    });

  return (
    <main className="auth" style={brandStyle(company?.branding)}>
      <div className="auth-card">
        {company?.branding.logoUrl ? (
          <img className="auth-logo" src={company.branding.logoUrl} alt={company.branding.companyName} />
        ) : company ? (
          <div className="brand">
            <BrandMark />
            {company.branding.companyName}
          </div>
        ) : (
          <div className="product-head">
            <ProductLogo />
            {PRODUCT_TAGLINE && <p className="product-tagline">{PRODUCT_TAGLINE}</p>}
          </div>
        )}
        <div>
          <h1>Welcome back</h1>
          <p className="sub">Sign in to see today&apos;s jobs.</p>
        </div>
        {params.set === "1" && <p className="notice notice-ok">Password saved. Sign in with it now.</p>}
        {params.out === "1" && <p className="notice notice-ok">You&apos;re signed out.</p>}
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        {via && choices.length > 0 ? (
          <div className="stack">
            {choices.map((c) => (
              <a
                key={c.slug}
                className="btn btn-primary"
                href={`/api/auth/email/${via}?mode=signin&tenant=${encodeURIComponent(c.slug)}`}
              >
                Open {c.name}
              </a>
            ))}
          </div>
        ) : null}
        {!(via && choices.length > 0) && anyEmailSignIn() && (
          <>
            <EmailSignInButtons mode="signin" {...(company && params.c ? { tenant: company.slug } : {})} />
            <p className="auth-or">or use your password</p>
          </>
        )}
        {!(via && choices.length > 0) && (
          <form className="stack" method="post" action="/api/auth/login">
            {company && params.c && choices.length === 0 && (
              <>
                <input type="hidden" name="tenant" value={company.slug} />
                <input type="hidden" name="c" value={company.slug} />
              </>
            )}
            <label>
              Email
              <input name="email" type="email" autoComplete="username" required maxLength={320} />
            </label>
            <label>
              Password
              <input name="password" type="password" autoComplete="current-password" required maxLength={200} />
            </label>
            {choices.length > 0 && (
              <label>
                Company
                <select
                  name="tenant"
                  required
                  style={{
                    height: 46,
                    borderRadius: 10,
                    background: "var(--surface)",
                    color: "var(--text-strong)",
                    border: "1px solid var(--border-strong)",
                    padding: "0 12px",
                    font: "inherit",
                  }}
                >
                  {choices.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="btn btn-primary" type="submit">
              Sign in
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
