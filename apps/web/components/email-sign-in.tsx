import { emailSignInReady } from "@/lib/email-signin";

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z"
      />
      <path
        fill="#FBBC05"
        d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6.1C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.8-6.1z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.7-4.1-13.6-9.8l-7.8 6.1C6.6 42.6 14.6 48 24 48z"
      />
    </svg>
  );
}

function MicrosoftMark() {
  return (
    <svg viewBox="0 0 22 22" width="18" height="18" aria-hidden="true">
      <rect x="0" y="0" width="10" height="10" fill="#F25022" />
      <rect x="12" y="0" width="10" height="10" fill="#7FBA00" />
      <rect x="0" y="12" width="10" height="10" fill="#00A4EF" />
      <rect x="12" y="12" width="10" height="10" fill="#FFB900" />
    </svg>
  );
}

/** "Sign in with Google" / "Sign in with Microsoft". Shows nothing until the server has the keys for them. */
export function EmailSignInButtons({
  mode,
  token,
  tenant,
  verb = "Sign in",
  only,
}: {
  mode: "signin" | "invite" | "link";
  token?: string;
  tenant?: string;
  verb?: string;
  only?: "google" | "microsoft";
}) {
  const list = (["google", "microsoft"] as const).filter((p) => (!only || p === only) && emailSignInReady(p));
  if (list.length === 0) return null;
  const href = (p: string) => {
    const q = new URLSearchParams({ mode });
    if (token) q.set("t", token);
    if (tenant) q.set("tenant", tenant);
    return `/api/auth/email/${p}?${q.toString()}`;
  };
  return (
    <div className="email-signin">
      {list.map((p) => (
        <a key={p} className="email-signin-btn" href={href(p)}>
          {p === "google" ? <GoogleMark /> : <MicrosoftMark />}
          <span>
            {verb} with {p === "google" ? "Google" : "Microsoft"}
          </span>
        </a>
      ))}
    </div>
  );
}

/** True when at least one of the two is ready on this server. */
export const anyEmailSignIn = () => emailSignInReady("google") || emailSignInReady("microsoft");
