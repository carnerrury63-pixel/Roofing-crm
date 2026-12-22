import { cookies } from "next/headers";
import { Shell } from "@/components/shell";
import { requireUser, tenantBranding } from "@/lib/server";
import { isTheme, THEME_COOKIE } from "@/lib/theme-choice";

export const dynamic = "force-dynamic";

const CHOICES = [
  {
    value: "auto",
    label: "Match my phone",
    note: "Gray when your phone is in light mode, Dark when it's in dark mode.",
  },
  { value: "light", label: "Light", note: "White background." },
  { value: "gray", label: "Gray", note: "Mid charcoal gray background." },
  { value: "dark", label: "Dark", note: "Midnight navy background." },
] as const;

/** Each person picks how the app looks on this phone or computer. */
export default async function AppearancePage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const user = await requireUser();
  const branding = await tenantBranding(user.tenantId);
  const saved = (await cookies()).get(THEME_COOKIE)?.value;
  const current = isTheme(saved) ? saved : "auto";
  const { m } = await searchParams;

  return (
    <Shell user={user} branding={branding} section="more" title="Appearance">
      <section className="panel">
        <p className="muted">Pick how the app looks. This only changes it for you, on this phone or computer.</p>
        {m === "saved" && <p className="notice notice-ok">Saved.</p>}
        <form className="stack" method="post" action="/api/appearance">
          <fieldset className="theme-pick">
            <legend className="sr-only">Appearance</legend>
            {CHOICES.map((c) => (
              <label key={c.value} className="theme-option">
                <input type="radio" name="theme" value={c.value} defaultChecked={current === c.value} />
                <span className={`theme-swatch theme-swatch-${c.value}`} aria-hidden="true" />
                <span>
                  <strong>{c.label}</strong>
                  <span className="muted small">{c.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <button className="btn btn-primary" type="submit">
            Save
          </button>
        </form>
      </section>
    </Shell>
  );
}
