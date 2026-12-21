import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { setupStatus } from "@reroof/db";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The setup checklist: everything a new company fills in, with what's done and what's left. */
export default async function OnboardingPage() {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const [branding, steps] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => setupStatus(tx)),
  ]);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const division = user.divisions.find((d) => d.division === user.division)?.label ?? "";

  return (
    <Shell user={user} branding={branding} section="setup" title="Set up your company">
      <section className="panel setup-hero">
        <div>
          <p className="setup-count">
            {done} of {steps.length} done
          </p>
          <div className="setup-bar" aria-hidden="true">
            <span style={{ width: `${(done / steps.length) * 100}%` }} />
          </div>
          <p className="muted small">
            Everything here shows up in your presentations, homeowner messages and orders. You can come back and change
            any of it. Products, warranty, financing, prices and the calendar are for {division}; your company details,
            story and team are shared.
          </p>
        </div>
        {next && (
          <a className="btn btn-primary" href={next.href}>
            {done === 0 ? "Start" : "Continue"}: {next.label}
          </a>
        )}
      </section>
      <ol className="setup-list">
        {steps.map((s, i) => (
          <li key={s.key} className={s.done ? "done" : undefined}>
            <a href={s.href}>
              <span className="setup-mark" aria-hidden="true">
                {s.done ? "✓" : i + 1}
              </span>
              <span className="setup-text">
                <strong>{s.label}</strong>
                <span className="muted small">{s.detail}</span>
              </span>
              <span className="setup-status small">{s.done ? "Done" : "To do"}</span>
            </a>
          </li>
        ))}
      </ol>
    </Shell>
  );
}
