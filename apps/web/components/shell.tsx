import { can, ROLE_LABELS, type SessionUser } from "@reroof/auth";
import type { Branding } from "@reroof/theme";
import { InstallHint } from "@/components/install-hint";
import { BrandMark, brandStyle } from "@/lib/brand";
import {
  PRODUCT_ICON,
  PRODUCT_LOGO,
  PRODUCT_NAME,
  SINGLE_COMPANY_SITE,
  THEME_CHOICE,
  canvassOpenTo,
} from "@/lib/product";

type Section =
  | "weather"
  | "email"
  | "files"
  | "home"
  | "appointments"
  | "pipeline"
  | "dashboard"
  | "company"
  | "admin"
  | "new"
  | "pricing"
  | "statuses"
  | "photos"
  | "carriers"
  | "billing"
  | "integrations"
  | "goals"
  | "fields"
  | "books"
  | "commissions"
  | "divisionsettings"
  | "outbox"
  | "calendar"
  | "crews"
  | "setup"
  | "search"
  | "more"
  | "scanner"
  | "restorationprices";

const SOON: string[] = [];

const icon = {
  pipeline: <path d="M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  door: (
    <>
      <path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </>
  ),
  home: <path d="M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.2-4.2" />
    </>
  ),
  swap: <path d="M7 7h11l-3-3M17 17H6l3 3" />,
  inbox: <path d="M4 13l2.5-7h11L20 13v6H4zM4 13h4.5l1.5 2.5h4l1.5-2.5H20" />,
  camera: (
    <>
      <path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </>
  ),
  cloud: (
    <>
      <path d="M7 18h10.5a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 7.3 9.6 4.2 4.2 0 0 0 7 18z" />
      <path d="M9 21l1-1.5M13 21l1-1.5" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="18.5" cy="12" r="1.4" />
    </>
  ),
  tag: (
    <>
      <path d="M3 12V4h8l10 10-8 8z" />
      <circle cx="7.5" cy="8.5" r="1.3" />
    </>
  ),
};

function Icon({ name }: { name: keyof typeof icon }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {icon[name]}
    </svg>
  );
}

/**
 * The frame every working screen sits in. Desktop: sidebar. Phone: top bar and a bottom
 * tab bar, like an app. Same links, same order, same actions on both.
 */
export function Shell({
  user,
  branding,
  section,
  title,
  actions,
  children,
}: {
  user: SessionUser;
  branding: Branding & { logoUrl?: string | null };
  section: Section;
  title: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const current = user.divisions.find((d) => d.division === user.division);
  const canSwitch = user.divisions.length > 1;
  const canAdd = can(user.role, "jobs.edit");
  const canPrice = can(user.role, "settings.manage");
  const canOutbox = can(user.role, "outbox.approve");
  const canCalendar = can(user.role, "schedule.manage");
  const canCrews = can(user.role, "crew.manage");
  const hasHome = can(user.role, "books.view") || user.role === "sales";

  return (
    <div className="shell" style={brandStyle(branding)} data-division={user.division ?? undefined}>
      <nav className="side" aria-label="Main">
        <a className="brand side-brand" href="/">
          {branding.logoUrl ? (
            <img className="brand-logo brand-logo-wide" src={branding.logoUrl} alt={branding.companyName} />
          ) : (
            <>
              <BrandMark />
              <span>{branding.companyName}</span>
            </>
          )}
        </a>
        {current && (
          <div className="division-box">
            <span className="division-chip" data-division={current.division}>
              {current.label}
            </span>
            {canSwitch && (
              <a className="division-switch" href="/divisions">
                Switch
              </a>
            )}
          </div>
        )}
        {user.canSearchAllDivisions && (
          <form className="side-search" role="search" action="/search">
            <input
              name="q"
              type="search"
              placeholder="Search all divisions"
              aria-label="Search customers in all divisions"
              maxLength={100}
            />
          </form>
        )}
        {hasHome && (
          <a href="/home" aria-current={section === "home" ? "page" : undefined}>
            Home
          </a>
        )}
        <p className="side-label">Sales</p>
        <a href="/" aria-current={section === "pipeline" ? "page" : undefined}>
          Pipeline
        </a>
        {canAdd && (
          <a href="/jobs/new" aria-current={section === "new" ? "page" : undefined}>
            New lead
          </a>
        )}
        {canvassOpenTo(user) && <a href="/canvass">PrimeCanvas</a>}
        <a href="/appointments" aria-current={section === "appointments" ? "page" : undefined}>
          {can(user.role, "jobs.view_all") ? "Appointments" : "My appointments"}
        </a>
        {(can(user.role, "books.view") || user.role === "sales") && (
          <a href="/dashboard" aria-current={section === "dashboard" ? "page" : undefined}>
            {can(user.role, "books.view") ? "Dashboard" : "My numbers"}
          </a>
        )}
        <p className="side-label">Production</p>
        {canCalendar && (
          <a href="/calendar" aria-current={section === "calendar" ? "page" : undefined}>
            {user.division === "restoration" ? "Calendar" : "Install calendar"}
          </a>
        )}
        {canCrews && (
          <a href="/crews" aria-current={section === "crews" ? "page" : undefined}>
            Crews
          </a>
        )}
        <a href="/photos" aria-current={section === "photos" ? "page" : undefined}>
          FieldCam
        </a>
        <a href="/weather" aria-current={section === "weather" ? "page" : undefined}>
          Weather
        </a>
        {can(user.role, "jobs.edit") && (
          <a href="/files" aria-current={section === "files" ? "page" : undefined}>
            Files
          </a>
        )}
        {(can(user.role, "books.view") || canOutbox || can(user.role, "commissions.view_own")) && (
          <p className="side-label">Office</p>
        )}
        {can(user.role, "books.view") && (
          <a href="/books" aria-current={section === "books" ? "page" : undefined}>
            Books
          </a>
        )}
        {(can(user.role, "books.view") || can(user.role, "commissions.view_own")) && (
          <a href="/commissions" aria-current={section === "commissions" ? "page" : undefined}>
            {can(user.role, "books.view") || can(user.role, "commissions.view_all") ? "Commissions" : "My commissions"}
          </a>
        )}
        {canOutbox && (
          <a href="/outbox" aria-current={section === "outbox" ? "page" : undefined}>
            Outbox
          </a>
        )}
        {canPrice && <p className="side-label">Settings</p>}
        {canPrice && (
          <a href="/settings/company" aria-current={section === "company" ? "page" : undefined}>
            Company settings
          </a>
        )}
        {canPrice && user.division !== "restoration" && (
          <a href="/settings/pricing" aria-current={section === "pricing" ? "page" : undefined}>
            Pricing
          </a>
        )}
        {canPrice && (
          <a href="/settings/statuses" aria-current={section === "statuses" ? "page" : undefined}>
            Custom statuses
          </a>
        )}
        {canPrice && (
          <a href="/settings/carriers" aria-current={section === "carriers" ? "page" : undefined}>
            Insurance carriers
          </a>
        )}
        {user.role === "owner" && (
          <a href="/settings/divisions" aria-current={section === "divisionsettings" ? "page" : undefined}>
            Divisions
          </a>
        )}
        {canPrice && (
          <a href="/onboarding" aria-current={section === "setup" ? "page" : undefined}>
            Company setup
          </a>
        )}
        {canPrice && (
          <a href="/settings/email" aria-current={section === "email" ? "page" : undefined}>
            Email
          </a>
        )}
        {canPrice && (
          <a href="/settings/fields" aria-current={section === "fields" ? "page" : undefined}>
            Job fields
          </a>
        )}
        {canPrice && (
          <a href="/settings/goals" aria-current={section === "goals" ? "page" : undefined}>
            Sales goals
          </a>
        )}
        {canPrice && (
          <a href="/settings/integrations" aria-current={section === "integrations" ? "page" : undefined}>
            Integrations
          </a>
        )}
        {canPrice && !SINGLE_COMPANY_SITE && (
          <a href="/settings/billing" aria-current={section === "billing" ? "page" : undefined}>
            Billing
          </a>
        )}
        {canPrice && user.division === "restoration" && (
          <a href="/settings/restoration-prices" aria-current={section === "restorationprices" ? "page" : undefined}>
            Restoration prices
          </a>
        )}
        {canPrice && user.division === "restoration" && (
          <a href="/settings/scanner" aria-current={section === "scanner" ? "page" : undefined}>
            Scanner app
          </a>
        )}
        {user.isPlatformAdmin && (
          <>
            <p className="side-label">Platform</p>
            <a href="/admin" aria-current={section === "admin" ? "page" : undefined}>
              Platform admin
            </a>
          </>
        )}
        {SOON.length > 0 && (
          <>
            <p className="side-label">Coming next</p>
            <ul className="side-soon">
              {SOON.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </>
        )}
        {THEME_CHOICE && (
          <a className="side-appearance" href="/settings/appearance">
            Appearance
          </a>
        )}
        {PRODUCT_LOGO && PRODUCT_ICON && (
          <p className="side-product" title={PRODUCT_NAME}>
            <img src={PRODUCT_ICON} alt="" width={16} height={16} />
            <span>Powered by {PRODUCT_NAME}</span>
          </p>
        )}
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

      {/* Phone top bar */}
      <header className="mobile-bar">
        <a className="brand" href="/" aria-label={`${branding.companyName} home`}>
          {branding.logoUrl ? (
            <img className="brand-logo brand-logo-bar" src={branding.logoUrl} alt="" />
          ) : (
            <BrandMark />
          )}
        </a>
        {current &&
          (canSwitch ? (
            <a className="division-chip division-chip-btn" data-division={current.division} href="/divisions">
              {current.label}
              <span aria-hidden="true">▾</span>
            </a>
          ) : (
            <span className="division-chip" data-division={current.division}>
              {current.label}
            </span>
          ))}
        <form method="post" action="/api/auth/logout" className="mobile-out">
          <button className="link-btn" type="submit">
            Sign out
          </button>
        </form>
      </header>

      <main className="main">
        <header className="topbar">
          <h1 className="page-title">{title}</h1>
          {actions}
        </header>
        <InstallHint />
        {!SINGLE_COMPANY_SITE && <BillingNotice user={user} canFix={canPrice} />}
        {children}
      </main>

      {/* Phone tab bar: the same destinations as the sidebar; the rest are under More. */}
      <nav className="tabbar" aria-label="Main">
        {hasHome && (
          <a href="/home" aria-current={section === "home" ? "page" : undefined}>
            <Icon name="home" />
            Home
          </a>
        )}
        <a href="/" aria-current={section === "pipeline" ? "page" : undefined}>
          <Icon name="pipeline" />
          Pipeline
        </a>
        {canAdd && (
          <a href="/jobs/new" aria-current={section === "new" ? "page" : undefined}>
            <Icon name="plus" />
            New lead
          </a>
        )}
        {canvassOpenTo(user) && (
          <a href="/canvass">
            <Icon name="door" />
            Canvas
          </a>
        )}
        <a href="/photos" aria-current={section === "photos" ? "page" : undefined}>
          <Icon name="camera" />
          FieldCam
        </a>
        <a href="/weather" aria-current={section === "weather" ? "page" : undefined}>
          <Icon name="cloud" />
          Weather
        </a>
        {canOutbox && (
          <a href="/outbox" aria-current={section === "outbox" ? "page" : undefined}>
            <Icon name="inbox" />
            Outbox
          </a>
        )}
        {user.canSearchAllDivisions && !hasHome && (
          <a href="/search" aria-current={section === "search" ? "page" : undefined}>
            <Icon name="search" />
            Search all
          </a>
        )}
        <a
          href="/more"
          aria-current={
            section === "more" ||
            section === "pricing" ||
            section === "calendar" ||
            section === "crews" ||
            section === "setup" ||
            section === "statuses" ||
            section === "carriers" ||
            section === "books" ||
            section === "commissions" ||
            section === "appointments" ||
            section === "search" ||
            section === "dashboard" ||
            section === "company" ||
            section === "admin" ||
            section === "divisionsettings" ||
            section === "scanner" ||
            section === "restorationprices"
              ? "page"
              : undefined
          }
        >
          <Icon name="more" />
          More
        </a>
      </nav>
    </div>
  );
}

/** Late payment or read-only account: a notice on every page, with the way to fix it. */
function BillingNotice({ user, canFix }: { user: SessionUser; canFix: boolean }) {
  if (user.readOnly) {
    return (
      <p className="notice notice-error" role="alert">
        This account is read-only until billing is sorted out. You can still look at and export everything.{" "}
        {canFix ? <a href="/settings/billing">Go to Billing</a> : "Ask your owner to update billing."}
      </p>
    );
  }
  if (user.billingStatus === "past_due") {
    return (
      <p className="notice notice-warn" role="status">
        A subscription payment didn&apos;t go through. Everything still works for now.{" "}
        {canFix ? <a href="/settings/billing">Update payment</a> : "Ask your owner to update billing."}
      </p>
    );
  }
  return null;
}
