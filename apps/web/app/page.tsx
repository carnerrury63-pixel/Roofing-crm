import { ROLE_LABELS } from "@reroof/auth";
import { BrandMark, brandStyle } from "@/lib/brand";
import { requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await requireUser();
  const branding = await tenantBranding(user.tenantId);

  return (
    <div className="shell" style={brandStyle(branding)}>
      <nav className="side" aria-label="Main">
        <div className="brand" style={{ padding: "6px 10px 18px" }}>
          <BrandMark />
          {branding.companyName}
        </div>
        <a href="/" aria-current="page">
          Pipeline
        </a>
        <p style={{ margin: "18px 10px 6px", fontSize: 12, color: "var(--muted)" }}>Coming next</p>
        <ul
          style={{
            margin: 0,
            padding: "0 10px",
            listStyle: "none",
            fontSize: 14,
            color: "var(--muted)",
            lineHeight: 2.2,
          }}
        >
          <li>Install calendar</li>
          <li>Outbox</li>
          <li>Crews</li>
          <li>Settings</li>
        </ul>
      </nav>
      <main className="main">
        <div className="topbar">
          <h1 style={{ fontSize: 22, marginRight: "auto" }}>Pipeline</h1>
          <span style={{ color: "var(--muted)", fontSize: 14 }}>
            {user.name} · {ROLE_LABELS[user.role]}
          </span>
          <form method="post" action="/api/auth/logout">
            <button className="btn btn-quiet" type="submit">
              Sign out
            </button>
          </form>
        </div>
        <div className="empty">
          <strong>No jobs yet</strong>
          Your customers and jobs appear here once they move over from the original CRM.
        </div>
      </main>
    </div>
  );
}
