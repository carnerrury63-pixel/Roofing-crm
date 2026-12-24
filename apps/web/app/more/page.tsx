import { divisionEnabled } from "@reroof/db";
import { can, ROLE_LABELS } from "@reroof/auth";
import { Shell } from "@/components/shell";
import { SINGLE_COMPANY_SITE, THEME_CHOICE, canvassOpenTo } from "@/lib/product";
import { requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Phone "More" tab: everything in the desktop sidebar that doesn't fit in the tab bar. */
export default async function MorePage() {
  const user = await requireUser();
  const branding = await tenantBranding(user.tenantId);
  const current = user.divisions.find((d) => d.division === user.division);

  return (
    <Shell user={user} branding={branding} section="more" title="More">
      <ul className="more-list">
        {canvassOpenTo(user) && (
          <li>
            <a href="/canvass">
              PrimeCanvas
              <span className="muted">Door knocking map</span>
            </a>
          </li>
        )}
        <li>
          <a href="/weather">
            Weather
            <span className="muted">Hail maps and install-day forecasts</span>
          </a>
        </li>
        <li>
          <a href="/appointments">{can(user.role, "jobs.view_all") ? "Appointments" : "My appointments"}</a>
        </li>
        {user.canSearchAllDivisions && (
          <li>
            <a href="/search">Search all divisions</a>
          </li>
        )}
        <li>
          <a href="/account">
            Your sign-in
            <span className="muted">Sign in with your work email</span>
          </a>
        </li>
        {THEME_CHOICE && (
          <li>
            <a href="/settings/appearance">Appearance (light or dark)</a>
          </li>
        )}
        <li>
          <a href="/install">Put the app on your phone</a>
        </li>
        {user.isPlatformAdmin && (
          <li>
            <a href="/admin">
              Companies
              <span className="muted">Add or open a contractor</span>
            </a>
          </li>
        )}
        {user.divisions.length > 1 && (
          <li>
            <a href="/divisions">
              Switch division
              <span className="muted">{current?.label}</span>
            </a>
          </li>
        )}
        {can(user.role, "jobs.edit") && (
          <li>
            <a href="/files">Files</a>
          </li>
        )}
        {(can(user.role, "books.view") || user.role === "sales") && (
          <li>
            <a href="/dashboard">{can(user.role, "books.view") ? "Dashboard" : "My numbers"}</a>
          </li>
        )}
        {can(user.role, "books.view") && (
          <li>
            <a href="/books">Books</a>
          </li>
        )}
        {(can(user.role, "books.view") || can(user.role, "commissions.view_own")) && (
          <li>
            <a href="/commissions">{can(user.role, "books.view") ? "Commissions" : "My commissions"}</a>
          </li>
        )}
        {can(user.role, "schedule.manage") && (
          <li>
            <a href="/calendar">{user.division === "restoration" ? "Calendar" : "Install calendar"}</a>
          </li>
        )}
        {can(user.role, "crew.manage") && (
          <li>
            <a href="/crews">Crews</a>
          </li>
        )}
        {user.role === "owner" && divisionEnabled("restoration") && (
          <li>
            <a href="/settings/divisions">Divisions</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/company">Company Settings</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/onboarding">Company setup checklist</a>
          </li>
        )}
        {can(user.role, "settings.manage") && user.division !== "restoration" && (
          <li>
            <a href="/settings/pricing">Pricing</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/statuses">Custom statuses</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/checklists">Checklists</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/carriers">Insurance carriers</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/email">Email</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/fields">Job fields</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/goals">Sales goals</a>
          </li>
        )}
        {can(user.role, "settings.manage") && (
          <li>
            <a href="/settings/integrations">Integrations</a>
          </li>
        )}
        {can(user.role, "settings.manage") && !SINGLE_COMPANY_SITE && (
          <li>
            <a href="/settings/billing">Billing</a>
          </li>
        )}
        {can(user.role, "settings.manage") && user.division === "restoration" && (
          <li>
            <a href="/settings/restoration-prices">Restoration prices</a>
          </li>
        )}
        {can(user.role, "settings.manage") && user.division === "restoration" && (
          <li>
            <a href="/settings/scanner">Scanner app</a>
          </li>
        )}
      </ul>
      <div className="more-user">
        <span>
          {user.name}
          <small className="muted"> · {ROLE_LABELS[user.role]}</small>
        </span>
        <form method="post" action="/api/auth/logout">
          <button className="btn btn-quiet" type="submit">
            Sign out
          </button>
        </form>
      </div>
    </Shell>
  );
}
