import { MIN_PASSWORD_LENGTH } from "@reroof/auth";
import { PRODUCT_NAME, THEME_CHOICE } from "@/lib/product";
import { ThemePicker } from "@/components/theme-picker";
import { BrandMark, brandStyle } from "@/lib/brand";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  expired: "This link has expired or was already used. Ask for a new one.",
  weak: `Use at least ${MIN_PASSWORD_LENGTH} characters, and don't just repeat one character.`,
  mismatch: "The two passwords don't match.",
};

type Props = {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
};

export default async function SetupPage({ params, searchParams }: Props) {
  const { token } = await params;
  const { e } = await searchParams;
  const error = e ? ERRORS[e] : undefined;

  return (
    <main className="auth" style={brandStyle()}>
      <div className="auth-card">
        <div className="brand">
          <BrandMark />
          {PRODUCT_NAME}
        </div>
        <div>
          <h1>Choose your password</h1>
          <p className="sub">At least {MIN_PASSWORD_LENGTH} characters. A short sentence works well.</p>
        </div>
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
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
