import { can, ROLE_LABELS, type SessionUser } from "@reroof/auth";
import type { Branding } from "@reroof/theme";
import { BrandMark, brandStyle } from "@/lib/brand";

type Section = "pipeline" | "new" | "pricing" | "outbox";

const SOON = ["Install calendar", "Crews", "Company settings"];

/** The frame every office screen sits in: sidebar, top bar, then the page. */
export function Shell({
  user,
  branding,
  section,
  title,
  actions,
  children,
}: {
  user: SessionUser;
  branding: Branding;
  section: Section;
  title: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="shell" style={brandStyle(branding)}>
      <nav className="side" aria-label="Main">
        <a className="brand side-brand" href="/">
          <BrandMark />
          <span>{branding.companyName}</span>
        </a>
        <a href="/" aria-current={section === "pipeline" ? "page" : undefined}>
          Pipeline
        </a>
        {can(user.role, "jobs.edit") && (
          <a href="/jobs/new" aria-current={section === "new" ? "page" : undefined}>
            New lead
          </a>
        )}
        {can(user.role, "outbox.approve") && (
          <a href="/outbox" aria-current={section === "outbox" ? "page" : undefined}>
            Outbox
          </a>
        )}
        {can(user.role, "settings.manage") && (
          <a href="/settings/pricing" aria-current={section === "pricing" ? "page" : undefined}>
            Pricing
          </a>
        )}
        <p className="side-label">Coming next</p>
        <ul className="side-soon">
          {SOON.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
        <div className="side-foot">
          <span className="side-user">
            {user.name}
            <small>{ROLE_LABELS[user.role]}</small>
          </span>
          <form method="post" action="/api/auth/logout">
            <button className="link-btn" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </nav>
      <main className="main">
        <header className="topbar">
          <h1 className="page-title">{title}</h1>
          {actions}
        </header>
        {children}
      </main>
    </div>
  );
}
