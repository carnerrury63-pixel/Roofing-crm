import type { SessionUser } from "@reroof/auth";
import type { Branding } from "@reroof/theme";
import { Shell } from "@/components/shell";

export const STEPS = [
  { key: "company", label: "Company", href: "/onboarding/company" },
  { key: "story", label: "Story", href: "/onboarding/story" },
  { key: "products", label: "Products", href: "/onboarding/products" },
  { key: "warranty", label: "Warranty", href: "/onboarding/warranty" },
  { key: "financing", label: "Financing", href: "/onboarding/financing" },
  { key: "team", label: "Team", href: "/onboarding/team" },
] as const;
export type StepKey = (typeof STEPS)[number]["key"];

/** The frame for each setup page: where you are, and the way back to the checklist. */
export function SetupFrame({
  user,
  branding,
  step,
  title,
  intro,
  notice,
  errors,
  children,
}: {
  user: SessionUser;
  branding: Branding & { logoUrl?: string | null };
  step: StepKey;
  title: string;
  intro: string;
  notice?: string | null;
  errors?: string[];
  children: React.ReactNode;
}) {
  const at = STEPS.findIndex((s) => s.key === step);
  const next = STEPS[at + 1];
  return (
    <Shell user={user} branding={branding} section="setup" title={title}>
      <nav className="setup-steps" aria-label="Setup steps">
        <a href="/onboarding">Checklist</a>
        {STEPS.map((s, i) => (
          <a key={s.key} href={s.href} aria-current={s.key === step ? "step" : undefined}>
            {i + 1}. {s.label}
          </a>
        ))}
      </nav>
      <p className="setup-intro">{intro}</p>
      {notice && <p className="notice notice-ok">{notice}</p>}
      {errors && errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {children}
      {next && (
        <p className="setup-next">
          Next: <a href={next.href}>{next.label}</a> · <a href="/onboarding">Back to the checklist</a>
        </p>
      )}
    </Shell>
  );
}

/** Reads ?e= (a JSON list or object of messages) safely. */
export function readErrors(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string").slice(0, 20);
    if (v && typeof v === "object")
      return Object.values(v)
        .filter((x): x is string => typeof x === "string")
        .slice(0, 20);
  } catch {
    return [];
  }
  return [];
}
