import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { divisionEnabled, RESTORABLE, type RestorableSection } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { db, pageOrigin, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

type Item = { href: string; title: string; about: string; show: boolean; restore?: RestorableSection };

/**
 * Company Settings: every way a company makes the CRM its own, in one place. Each page keeps working
 * defaults, so a new company can start right away; nothing here can skip a required step or change
 * how money is calculated.
 */
export default async function CompanySettingsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage") && !can(user.role, "users.manage") && !can(user.role, "crew.manage")) {
    redirect("/more");
  }
  const query = await searchParams;
  const branding = await tenantBranding(user.tenantId);
  const errors = readErrors(query.e);
  const manage = can(user.role, "settings.manage");
  const restored = query.m?.startsWith("restored-") ? query.m.slice("restored-".length) : null;
  const slug = manage
    ? ((
        await db().platform((tx) => tx.one<{ slug: string }>("SELECT slug FROM tenants WHERE id = $1", [user.tenantId]))
      )?.slug ?? null)
    : null;
  const origin = await pageOrigin();

  const sections: { title: string; items: Item[] }[] = [
    {
      title: "Company and brand",
      items: [
        {
          href: "/onboarding/company",
          title: "Company profile and logo",
          about: "Name, colors, logo, phone, licenses",
          show: manage,
        },
        {
          href: "/onboarding/story",
          title: "Your story",
          about: "Years in business and what makes you different, for presentations",
          show: manage,
        },
        {
          href: "/onboarding/warranty",
          title: "Warranty",
          about: "Your workmanship warranty, shown to homeowners",
          show: manage,
        },
      ],
    },
    {
      title: "Team and access",
      items: [
        {
          href: "/onboarding/team",
          title: "Team and roles",
          about: "Invite office people, set their role, turn access off",
          show: can(user.role, "users.manage"),
        },
        {
          href: "/crews",
          title: "Crews",
          about: "Crews, members, phones, insurance certificates",
          show: can(user.role, "crew.manage"),
        },
        {
          href: "/settings/divisions",
          title: "Sides of the business",
          about: "Who works in which side",
          show: manage && divisionEnabled("restoration"),
        },
      ],
    },
    {
      title: "Sales and pricing",
      items: [
        {
          href: "/settings/pricing",
          title: "Pricing and profit targets",
          about: "Price lists, shingle options, labor rates, commission, profit target and floor",
          show: manage,
          restore: "pricing",
        },
        {
          href: "/settings/checklists",
          title: "Checklists",
          about: "Your inspection checklist and your install checklist, in your own words",
          show: manage,
          restore: "checklists",
        },
        {
          href: "/settings/documents",
          title: "Contracts and documents",
          about: "Your own contract and any papers homeowners sign. Upload PDFs or paste text; no limit",
          show: manage,
        },
        {
          href: "/settings/agreement",
          title: "Agreement terms",
          about: "The terms on the agreement homeowners sign on screen",
          show: manage,
          restore: "agreement",
        },
        {
          href: "/settings/commissions",
          title: "Commission plans",
          about: "Company vs self-generated lead rates, special rates per person, contract or profit, when it's paid",
          show: manage,
          restore: "commissions",
        },
        {
          href: "/settings/approvals",
          title: "Money and approval rules",
          about: "Who can override steps, discount, approve under the floor, give credits and refunds",
          show: manage,
          restore: "approvals",
        },
        {
          href: "/onboarding/products",
          title: "Products",
          about: "The shingle lines you sell and their warranties",
          show: manage,
        },
        {
          href: "/onboarding/financing",
          title: "Financing",
          about: "Down payment and financing price shown on quotes",
          show: manage,
        },
      ],
    },
    {
      title: "Production",
      items: [
        {
          href: "/settings/statuses",
          title: "Custom statuses",
          about: "Your own labels inside each stage, like Waiting on HOA",
          show: manage,
        },
        {
          href: "/calendar",
          title: "Install calendar",
          about: "Work days, jobs per day, lead time, days off",
          show: can(user.role, "schedule.manage"),
          restore: "calendar",
        },
      ],
    },
    {
      title: "Insurance",
      items: [
        {
          href: "/settings/carriers",
          title: "Insurance carriers",
          about: "Carriers and their claims email",
          show: manage,
        },
      ],
    },
    {
      title: "Messages",
      items: [
        {
          href: "/outbox",
          title: "Outbox and sending choices",
          about: "Which messages send on their own and which wait for approval",
          show: can(user.role, "outbox.approve"),
          restore: "messages",
        },
      ],
    },
  ];

  return (
    <Shell user={user} branding={branding} section="company" title="Company Settings">
      <p className="muted">
        Everything here starts with sensible defaults, so you can work right away and change things when you&apos;re
        ready. Settings never skip required steps or change how prices and profit are calculated.
      </p>
      {slug && (
        <section className="panel">
          <h2 className="section-title">Your team&apos;s sign-in link</h2>
          <p className="small muted">Share this with your team. It opens the sign-in page with your logo and colors.</p>
          <p className="mono">
            {origin}/login?c={slug}
          </p>
        </section>
      )}
      {restored && restored in RESTORABLE && (
        <p className="notice notice-ok">
          Restored the defaults for {RESTORABLE[restored as RestorableSection].split(":")[0]}.
        </p>
      )}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {sections
        .map((s) => ({ ...s, items: s.items.filter((i) => i.show) }))
        .filter((s) => s.items.length > 0)
        .map((s) => (
          <section key={s.title} className="panel">
            <h2 className="section-title">{s.title}</h2>
            <ul className="settings-list">
              {s.items.map((i) => (
                <li key={i.href}>
                  <a className="settings-link" href={i.href}>
                    <strong>{i.title}</strong>
                    <span className="muted small">{i.about}</span>
                  </a>
                  {i.restore && manage && (
                    <details className="restore">
                      <summary>Restore defaults</summary>
                      <form method="post" action="/api/settings/restore" className="restore-form">
                        <input type="hidden" name="section" value={i.restore} />
                        <p className="small">
                          Puts back: {RESTORABLE[i.restore].split(": ")[1]}. Quotes already made and jobs already sold
                          keep their numbers.
                        </p>
                        <label className="check-line small">
                          <input type="checkbox" name="confirm" value="yes" required /> Yes, restore the defaults
                        </label>
                        <button className="btn btn-sm" type="submit">
                          Restore
                        </button>
                      </form>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
    </Shell>
  );
}
