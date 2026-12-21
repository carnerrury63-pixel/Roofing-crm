import { BrandMark, brandStyle } from "@/lib/brand";
import { requireSignedIn, safeNext, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const BLURB: Record<string, string> = {
  roofing: "Roof leads, measurements, presentations and installs",
  restoration: "Interior jobs, room scans, estimates and repairs",
};

const ERRORS: Record<string, string> = {
  denied: "You don't have access to that division. Ask your owner.",
};

/** Shown after sign-in to anyone with more than one division, and from "Switch". */
export default async function DivisionsPage({ searchParams }: Props) {
  const user = await requireSignedIn();
  const params = await searchParams;
  const branding = await tenantBranding(user.tenantId);
  const next = safeNext(params.next);
  const error = params.e ? ERRORS[params.e] : undefined;

  return (
    <main className="auth" style={brandStyle(branding)}>
      <div className="auth-card">
        <div className="brand">
          <BrandMark />
          {branding.companyName}
        </div>
        <div>
          <h1>Where are you working?</h1>
          <p className="sub">Each side has its own customers and jobs. You can switch any time.</p>
        </div>
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        {user.divisions.length === 0 ? (
          <p className="notice notice-error" role="alert">
            You don&apos;t have access to a division yet. Ask your owner to add you to Roofing or Restoration.
          </p>
        ) : (
          <div className="division-picker">
            {user.divisions.map((d) => (
              <form key={d.division} method="post" action="/api/division">
                <input type="hidden" name="division" value={d.division} />
                <input type="hidden" name="next" value={next} />
                <button
                  className="division-card"
                  data-division={d.division}
                  type="submit"
                  aria-current={user.division === d.division ? "true" : undefined}
                >
                  <span className="division-card-name">{d.label}</span>
                  <span className="division-card-blurb">{BLURB[d.division]}</span>
                  {user.division === d.division && <span className="division-card-now">You&apos;re here now</span>}
                </button>
              </form>
            ))}
          </div>
        )}
        <form method="post" action="/api/auth/logout">
          <button className="link-btn" type="submit">
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
