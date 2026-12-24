import { notFound } from "next/navigation";
import {
  BILLING,
  billingConfig,
  currentTerms,
  listAcceptances,
  describePromotion,
  FEATURES,
  featuresByCompany,
  divisionEnabled,
  listCompanies,
  listPlans,
  listPromotions,
  platformMetrics,
  PROMO_KINDS,
  SUBSCRIPTION_STATUSES,
  adminCarrierReports,
  adminCarriers,
  formatPhone10,
} from "@reroof/db";
import { CarrierAdminForm } from "@/components/carrier-admin-form";
import { Shell } from "@/components/shell";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Query = {
  m?: string;
  e?: string;
  name?: string;
  tab?: string;
  open?: string;
  cq?: string;
  show?: string;
  added?: string;
  updated?: string;
  flagged?: string;
  links?: string;
  bad?: string;
};

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "companies", label: "Companies" },
  { key: "plans", label: "Plans" },
  { key: "promos", label: "Promotions" },
  { key: "agreement", label: "Agreement" },
  { key: "carriers", label: "Insurance carriers" },
  { key: "activity", label: "Activity" },
] as const;

const STATUS_LABEL: Record<string, string> = {
  beta: "Beta (no charge)",
  trial: "Free trial",
  active: "Paying",
  past_due: "Payment failed",
  restricted: "Restricted",
  cancelled: "Cancelled",
  complimentary: "Complimentary",
};
const BILLING_LABEL: Record<string, string> = {
  monthly: "Monthly",
  annual_upfront: "Yearly, paid up front",
  annual_monthly: "12-month commitment, paid monthly",
};
const KIND_LABEL: Record<string, string> = {
  free_months: "Free months",
  percent_off: "Percent off",
  amount_off: "Dollars off a month",
  trial_days: "Free trial days",
  complimentary: "Complimentary",
};
const DONE: Record<string, string> = {
  subscription: "Subscription saved.",
  plan: "Plan saved. Companies on it follow the new user number.",
  terms: "New agreement version published. Companies sign it before their next plan change.",
  promo: "Promotion saved.",
  seats: "User number saved.",
  report: "Report reviewed.",
  feature: "Feature saved. They see the change on their next click.",
};

const money = (c: number) =>
  (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const cents2 = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
const size = (b: number) =>
  b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`;
const when = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }).format(d) : "—";

/** Platform staff only: the SaaS business, every company's subscription, plans, promotions and the audit trail. */
export default async function AdminPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireUser();
  if (!user.isPlatformAdmin) notFound();
  const query = await searchParams;
  const tab = TABS.find((t) => t.key === query.tab)?.key ?? "overview";
  const billing = billingConfig(process.env);
  const [metrics, plans, promos, companies, branding, terms, signed, features] = await Promise.all([
    platformMetrics(db()),
    listPlans(db()),
    listPromotions(db()),
    listCompanies(db()),
    tenantBranding(user.tenantId),
    currentTerms(db()),
    listAcceptances(db()),
    featuresByCompany(db()),
  ]);
  const errors = (() => {
    try {
      return query.e ? (JSON.parse(query.e) as string[]) : [];
    } catch {
      return [];
    }
  })();
  const ownersOf = (id: string) => companies.find((c) => c.id === id)?.owners ?? [];

  return (
    <Shell user={user} branding={branding} section="admin" title="Platform admin">
      <div className="seg seg-scroll" role="group" aria-label="Admin sections">
        {TABS.map((t) => (
          <a key={t.key} href={`/admin?tab=${t.key}`} aria-current={tab === t.key ? "true" : undefined}>
            {t.label}
          </a>
        ))}
      </div>
      {query.m === "created" && (
        <div className="notice notice-ok">
          {query.name ?? "The company"} is set up as a beta account on Professional. The owner can sign in now.
        </div>
      )}
      {query.m && DONE[query.m] && <div className="notice notice-ok">{DONE[query.m]}</div>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          <ul className="tight">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {tab === "overview" && (
        <>
          <div className="books-tiles">
            <div className="books-tile">
              <span>Monthly recurring revenue</span>
              <strong>{money(metrics.mrrCents)}</strong>
              <small className="muted">Paying and payment-failed accounts</small>
            </div>
            <div className="books-tile">
              <span>Yearly run rate</span>
              <strong>{money(metrics.arrCents)}</strong>
            </div>
            <div className="books-tile">
              <span>Companies</span>
              <strong>{metrics.companies}</strong>
              <small className="muted">
                {Object.entries(metrics.byStatus)
                  .map(([k, v]) => `${v} ${STATUS_LABEL[k]?.toLowerCase() ?? k}`)
                  .join(" · ")}
              </small>
            </div>
            <div className="books-tile">
              <span>Full-access users</span>
              <strong>{metrics.usersTotal}</strong>
            </div>
            <div className="books-tile">
              <span>Payment failed</span>
              <strong>{metrics.pastDue}</strong>
            </div>
            <div className="books-tile">
              <span>Cancelled, last 30 days</span>
              <strong>{metrics.cancelledLast30}</strong>
            </div>
            <div className="books-tile">
              <span>Files stored</span>
              <strong>{size(metrics.storageBytes)}</strong>
              <small className="muted">Photos and uploaded documents</small>
            </div>
          </div>
          {billing.enabled ? (
            <p className={billing.mode === "test" ? "notice notice-warn" : "notice notice-ok"}>
              Online billing is on{billing.mode === "test" ? " in test mode (no real money moves)" : ""}. Revenue here
              is what subscriptions bring in at their set prices, before Stripe promotion codes.
            </p>
          ) : (
            <p className="notice notice-warn">
              {billing.reason} No company is charged. Revenue here is what the subscriptions would bring in at their set
              prices.
            </p>
          )}
          <section className="panel">
            <h2 className="section-title">Usage by company</h2>
            <div className="books-table-wrap">
              <table className="lines">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th className="num">Users</th>
                    <th className="num">Jobs</th>
                    <th className="num">New jobs, 30 days</th>
                    <th className="num">Messages, 30 days</th>
                    <th className="num">Files</th>
                    <th className="num">Monthly</th>
                    <th>Last active</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.rows.map((r) => (
                    <tr key={r.tenantId}>
                      <td>
                        <a href={`/admin?tab=companies&open=${r.tenantId}#c-${r.tenantId}`}>{r.companyName}</a>
                      </td>
                      <td>{r.subscription.planName}</td>
                      <td>{STATUS_LABEL[r.subscription.status]}</td>
                      <td className={`num${r.subscription.usersUsed >= r.subscription.userLimit ? " warn-text" : ""}`}>
                        {r.subscription.usersUsed} / {r.subscription.userLimit}
                      </td>
                      <td className="num">{r.jobs}</td>
                      <td className="num">{r.jobsLast30}</td>
                      <td className="num">{r.messagesLast30}</td>
                      <td className="num">{size(r.photoBytes + r.documentBytes)}</td>
                      <td className="num">{money(r.subscription.monthlyCents)}</td>
                      <td>{when(r.lastActive)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {tab === "companies" && (
        <>
          <section className="panel">
            <h2 className="section-title">Companies ({metrics.rows.length})</h2>
            <ul className="doc-list">
              {metrics.rows.map((r) => {
                const s = r.subscription;
                return (
                  <li key={r.tenantId} id={`c-${r.tenantId}`}>
                    <details open={query.open === r.tenantId}>
                      <summary>
                        <strong>{r.companyName}</strong>
                        <span className="pill">{STATUS_LABEL[s.status]}</span>
                        <span className="muted small">
                          {s.planName} · {s.usersUsed} of {s.userLimit} users · {money(s.monthlyCents)}/mo ·{" "}
                          {ownersOf(r.tenantId).join(", ") || "no owner yet"}
                        </span>
                      </summary>
                      <form className="form-grid admin-sub" method="post" action="/api/admin/subscription">
                        <input type="hidden" name="tenant" value={r.tenantId} />
                        <label>
                          Plan
                          <select name="plan" defaultValue={s.planKey}>
                            {plans.map((p) => (
                              <option key={p.key} value={p.key} disabled={!p.active && p.key !== s.planKey}>
                                {p.name} ({p.customPrice ? "custom" : `${money(p.monthlyCents ?? 0)}`}, {p.userLimit}{" "}
                                users)
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Status
                          <select name="status" defaultValue={s.status}>
                            {SUBSCRIPTION_STATUSES.map((x) => (
                              <option key={x} value={x}>
                                {STATUS_LABEL[x]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Billing
                          <select name="billing" defaultValue={s.billing}>
                            {BILLING.map((x) => (
                              <option key={x} value={x}>
                                {BILLING_LABEL[x]}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Agreed price a month (blank = plan price)
                          <input name="price" inputMode="decimal" defaultValue={cents2(s.priceCentsOverride)} />
                        </label>
                        <label>
                          Their own user number (blank = plan&apos;s)
                          <input name="users" inputMode="numeric" defaultValue={s.userLimitOverride ?? ""} />
                        </label>
                        <label>
                          Promotion code
                          <input name="promo" defaultValue={s.promoCode ?? ""} />
                        </label>
                        <label>
                          Trial ends
                          <input type="date" name="trial_ends" defaultValue={s.trialEndsOn ?? ""} />
                        </label>
                        <label>
                          Commitment ends
                          <input type="date" name="commit_ends" defaultValue={s.commitmentEndsOn ?? ""} />
                        </label>
                        <label>
                          Days of grace after a failed payment
                          <input name="grace" inputMode="numeric" defaultValue={s.graceDays} />
                        </label>
                        <label className="span-2">
                          Notes (staff only)
                          <input name="notes" maxLength={2000} defaultValue={s.notes} />
                        </label>
                        <div className="form-actions">
                          <button className="btn btn-primary btn-sm" type="submit">
                            Save subscription
                          </button>
                        </div>
                      </form>
                      {Object.entries(FEATURES).map(([key, label]) => {
                        const on = features[r.tenantId]?.includes(key) ?? false;
                        return (
                          <form key={key} className="admin-open" method="post" action="/api/admin/features">
                            <input type="hidden" name="tenant" value={r.tenantId} />
                            <input type="hidden" name="feature" value={key} />
                            <input type="hidden" name="on" value={on ? "0" : "1"} />
                            <span className="small">
                              {label}, in testing: <strong>{on ? "on" : "off"}</strong>
                            </span>
                            <button className="btn btn-sm" type="submit">
                              {on ? "Turn off" : "Turn on"}
                            </button>
                          </form>
                        );
                      })}
                      {r.tenantId === user.tenantId ? (
                        <p className="muted small">You&apos;re in this one.</p>
                      ) : (
                        <form className="admin-open" method="post" action="/api/admin/open">
                          <input type="hidden" name="tenant" value={r.tenantId} />
                          <label className="small">
                            Open this company for support (logged in their history)
                            <input
                              name="reason"
                              required
                              minLength={5}
                              maxLength={300}
                              placeholder="Why, e.g. Help set up price list"
                            />
                          </label>
                          <button className="btn btn-sm" type="submit">
                            Open
                          </button>
                        </form>
                      )}
                    </details>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="panel">
            <h2 className="section-title">Add a company</h2>
            <p className="small muted">New companies start as beta accounts on Professional, with no charge.</p>
            <form className="form-grid" method="post" action="/api/admin/companies" encType="multipart/form-data">
              <label>
                Company name
                <input name="company" required maxLength={120} />
              </label>
              <label>
                Short web name
                <span className="muted small">lowercase and dashes, like generations</span>
                <input name="slug" required maxLength={48} pattern="[a-z0-9][a-z0-9-]*[a-z0-9]" />
              </label>
              <label>
                Owner&apos;s name
                <input name="ownerName" required maxLength={120} />
              </label>
              <label>
                Owner&apos;s email
                <input name="ownerEmail" type="email" required maxLength={320} />
              </label>
              <label>
                Main color
                <input name="primary" type="color" defaultValue="#2563EB" />
              </label>
              <label>
                Second color
                <input name="secondary" type="color" defaultValue="#14233B" />
              </label>
              <fieldset className="checks">
                <legend>Sides of the business</legend>
                <label>
                  <input type="checkbox" name="division" value="roofing" defaultChecked /> Roofing
                </label>
                {divisionEnabled("restoration") && (
                  <label>
                    <input type="checkbox" name="division" value="restoration" /> Restoration
                  </label>
                )}
              </fieldset>
              <label>
                Logo
                <span className="muted small">optional · PNG, JPEG or WebP under 512 KB</span>
                <input name="logo" type="file" accept="image/png,image/jpeg,image/webp" />
              </label>
              <div className="form-actions">
                <button className="btn btn-primary" type="submit">
                  Add company
                </button>
              </div>
            </form>
          </section>
        </>
      )}

      {tab === "plans" && (
        <section className="panel">
          <h2 className="section-title">Plans</h2>
          <p className="small muted">
            Every plan includes the whole roofing platform. Plans differ by full-access users and support. Crews,
            subcontractors and homeowners never count as users.
          </p>
          <ul className="doc-list">
            {[...plans, null].map((p) => (
              <li key={p?.key ?? "new"}>
                <details open={p === null ? undefined : false}>
                  <summary>
                    <strong>{p ? p.name : "Add a plan"}</strong>
                    {p && (
                      <span className="muted small">
                        {p.customPrice ? "Custom price" : `${money(p.monthlyCents ?? 0)}/mo`} · {p.userLimit} users
                        {p.active ? "" : " · turned off"}
                      </span>
                    )}
                  </summary>
                  <form className="form-grid" method="post" action="/api/admin/plans">
                    <label>
                      Key (can&apos;t change)
                      <input
                        name="key"
                        defaultValue={p?.key ?? ""}
                        readOnly={p !== null}
                        required
                        pattern="[a-z][a-z0-9_]{1,30}"
                      />
                    </label>
                    <label>
                      Name
                      <input name="name" defaultValue={p?.name ?? ""} required maxLength={60} />
                    </label>
                    <label>
                      Monthly price
                      <input name="monthly" inputMode="decimal" defaultValue={cents2(p?.monthlyCents ?? null)} />
                    </label>
                    <label>
                      Yearly price paid up front (optional)
                      <input name="annual" inputMode="decimal" defaultValue={cents2(p?.annualCents ?? null)} />
                    </label>
                    <label>
                      Full-access users
                      <input name="users" inputMode="numeric" defaultValue={p?.userLimit ?? ""} required />
                    </label>
                    <label className="span-2">
                      Support and onboarding
                      <input name="support" defaultValue={p?.support ?? ""} maxLength={300} />
                    </label>
                    <label className="span-2">
                      Stripe monthly price id (from your Stripe account; empty = not sold online)
                      <input
                        name="stripe_price"
                        defaultValue={p?.stripePriceMonthly ?? ""}
                        placeholder="price_…"
                        pattern="price_[A-Za-z0-9]{6,80}"
                      />
                    </label>
                    <label className="check-line">
                      <input type="checkbox" name="custom" defaultChecked={p?.customPrice ?? false} /> Custom price (set
                      per company)
                    </label>
                    <label className="check-line">
                      <input type="checkbox" name="active" defaultChecked={p?.active ?? true} /> Offered to new
                      companies
                    </label>
                    <div className="form-actions">
                      <button className="btn btn-primary btn-sm" type="submit">
                        Save plan
                      </button>
                    </div>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "promos" && (
        <section className="panel">
          <h2 className="section-title">Promotions</h2>
          <p className="small muted">
            The terms you write are what a company sees before it agrees. Nothing is charged until billing is connected.
          </p>
          <ul className="doc-list">
            {[...promos, null].map((p) => (
              <li key={p?.code ?? "new"}>
                <details>
                  <summary>
                    <strong>{p ? p.code : "Add a promotion"}</strong>
                    {p && (
                      <span className="muted small">
                        {p.name} · {describePromotion(p)} · used {p.uses}
                        {p.maxUses ? ` of ${p.maxUses}` : ""}
                        {p.active ? "" : " · turned off"}
                      </span>
                    )}
                  </summary>
                  <form className="form-grid" method="post" action="/api/admin/promotions">
                    <label>
                      Code
                      <input
                        name="code"
                        defaultValue={p?.code ?? ""}
                        readOnly={p !== null}
                        required
                        maxLength={31}
                        placeholder="FOUNDING50"
                      />
                    </label>
                    <label>
                      Name
                      <input
                        name="name"
                        defaultValue={p?.name ?? ""}
                        required
                        maxLength={80}
                        placeholder="Founding customer"
                      />
                    </label>
                    <label>
                      What it gives
                      <select name="kind" defaultValue={p?.kind ?? "free_months"}>
                        {PROMO_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Amount (months, days, percent or dollars)
                      <input
                        name="value"
                        inputMode="decimal"
                        defaultValue={p ? (p.kind === "amount_off" ? (p.value / 100).toFixed(2) : p.value) : ""}
                      />
                    </label>
                    <label>
                      For how many months (blank = as long as they stay)
                      <input name="months" inputMode="numeric" defaultValue={p?.months ?? ""} />
                    </label>
                    <label>
                      Most times it can be used (blank = no limit)
                      <input name="max_uses" inputMode="numeric" defaultValue={p?.maxUses ?? ""} />
                    </label>
                    <label>
                      Starts
                      <input type="date" name="starts" defaultValue={p?.startsOn ?? ""} />
                    </label>
                    <label>
                      Ends
                      <input type="date" name="ends" defaultValue={p?.endsOn ?? ""} />
                    </label>
                    <fieldset className="checks span-2">
                      <legend>Plans (none checked = any plan)</legend>
                      {plans.map((pl) => (
                        <label key={pl.key}>
                          <input
                            type="checkbox"
                            name="plan"
                            value={pl.key}
                            defaultChecked={p?.plans.includes(pl.key)}
                          />{" "}
                          {pl.name}
                        </label>
                      ))}
                    </fieldset>
                    <label className="check-line span-2">
                      <input type="checkbox" name="annual" defaultChecked={p?.requiresAnnual ?? false} /> Needs a
                      12-month commitment
                    </label>
                    <label className="span-2">
                      Terms the company sees
                      <textarea
                        name="terms"
                        rows={4}
                        className="terms-box"
                        defaultValue={p?.terms ?? ""}
                        required
                        placeholder="First month free. Then $299 a month for the rest of a 12-month commitment. Cancel any time after the 12 months."
                      />
                    </label>
                    <label className="check-line">
                      <input type="checkbox" name="active" defaultChecked={p?.active ?? true} /> Turned on
                    </label>
                    <div className="form-actions">
                      <button className="btn btn-primary btn-sm" type="submit">
                        Save promotion
                      </button>
                    </div>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "agreement" && (
        <section className="panel">
          <h2 className="section-title">Subscription agreement</h2>
          <p className="small muted">
            Companies sign the current version before their first subscription and again before a plan change after a
            new version. Published versions are never edited; saving publishes a new version.
          </p>
          {terms && (
            <details>
              <summary>
                Current: {terms.title} (version {terms.version}, {terms.publishedAt.slice(0, 10)})
              </summary>
              <pre className="terms-text">{terms.body}</pre>
            </details>
          )}
          <form className="form-grid" method="post" action="/api/admin/terms">
            <label className="span-2">
              Title
              <input name="title" defaultValue={terms?.title ?? ""} required maxLength={120} />
            </label>
            <label className="span-2">
              Text
              <textarea name="body" rows={16} defaultValue={terms?.body ?? ""} required />
            </label>
            <div className="form-actions">
              <button className="btn btn-primary btn-sm" type="submit">
                Publish as a new version
              </button>
            </div>
          </form>
          <h3 className="section-title">Signed</h3>
          {signed.length === 0 ? (
            <p className="small muted">No company has signed yet.</p>
          ) : (
            <table className="lines">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Version</th>
                  <th>Signed by</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {signed.map((a) => (
                  <tr key={a.tenantId}>
                    <td>{a.companyName}</td>
                    <td className={terms && a.version < terms.version ? "warn-text" : undefined}>{a.version}</td>
                    <td>
                      {a.signerName}
                      {a.signerTitle ? `, ${a.signerTitle}` : ""}
                    </td>
                    <td>{a.acceptedAt.slice(0, 10)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {tab === "carriers" && <CarriersTab query={query} />}

      {tab === "activity" && (
        <section className="panel">
          <h2 className="section-title">Platform activity</h2>
          <p className="small muted">
            Every change to plans, promotions and subscriptions, and every time staff opened a company.
          </p>
          {metrics.audit.length === 0 ? (
            <p className="muted">Nothing yet.</p>
          ) : (
            <ul className="tight small admin-audit">
              {metrics.audit.map((a, i) => (
                <li key={i}>
                  <strong>{when(a.at)}</strong> · {a.action} · {a.actor ?? "system"}
                  {a.company ? ` · ${a.company}` : ""}
                  {a.action === "support.opened" ? ` · “${(a.data as { reason?: string }).reason ?? ""}”` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </Shell>
  );
}

const VSTATUS: Record<string, string> = {
  verified: "Verified",
  researched: "Researched",
  needs_review: "Needs review",
  unverified: "Unverified",
};

/** Platform staff: the shared carrier directory, what's due a recheck, and reports from companies. */
async function CarriersTab({ query }: { query: Query }) {
  const today = new Date().toISOString().slice(0, 10);
  const [carriers, reports] = await Promise.all([adminCarriers(db(), today), adminCarrierReports(db())]);
  const term = (query.cq ?? "").trim().toLowerCase();
  const show = query.show ?? "all";
  const list = carriers.filter(
    (c) =>
      (!term || c.name.toLowerCase().includes(term) || c.altNames.some((a) => a.toLowerCase().includes(term))) &&
      (show === "all"
        ? c.active
        : show === "due"
          ? c.due
          : show === "review"
            ? c.verificationStatus === "needs_review"
            : show === "archived"
              ? !c.active
              : true),
  );
  const due = carriers.filter((c) => c.due).length;
  return (
    <>
      {query.m === "imported" && (
        <p className="notice notice-ok">
          Import done: {query.added ?? 0} added, {query.updated ?? 0} updated, {query.flagged ?? 0} flagged for review
          (verified carriers aren&apos;t overwritten by unverified rows).
        </p>
      )}
      {query.m === "checked" && (
        <p className="notice notice-ok">
          Checked {query.links ?? 0} links. {query.bad ?? 0} didn&apos;t answer and were flagged for review; nothing was
          changed.
        </p>
      )}
      <div className="books-tiles">
        <div className="books-tile">
          <span>Carriers</span>
          <strong>{carriers.filter((c) => c.active).length}</strong>
        </div>
        <div className="books-tile">
          <span>Due a recheck (every {90} days)</span>
          <strong>{due}</strong>
        </div>
        <div className="books-tile">
          <span>Open reports</span>
          <strong>{reports.length}</strong>
        </div>
      </div>
      {reports.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Reports from companies</h2>
          <ul className="status-list">
            {reports.map((r) => (
              <li key={r.id}>
                <strong>{r.carrierName}</strong> · {r.field.replace("_", " ")} · {r.companyName} · {r.createdAt}
                <p className="small">{r.note}</p>
                <form method="post" action="/api/admin/carriers" className="status-actions">
                  <input type="hidden" name="action" value="report" />
                  <input type="hidden" name="id" value={r.id} />
                  <button className="btn btn-quiet btn-sm" name="approve" value="1" type="submit">
                    Flag carrier for review
                  </button>
                  <button className="link-btn" name="approve" value="0" type="submit">
                    Dismiss
                  </button>
                  <a className="small" href={`/admin/carriers/${r.carrierId}`}>
                    Open carrier
                  </a>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="panel">
        <div className="panel-head">
          <h2 className="section-title">Directory</h2>
          <form action="/admin" className="carrier-find">
            <input type="hidden" name="tab" value="carriers" />
            <input name="cq" defaultValue={query.cq ?? ""} placeholder="Find a carrier" aria-label="Find a carrier" />
            <select name="show" defaultValue={show} aria-label="Show">
              <option value="all">Active</option>
              <option value="due">Due a recheck</option>
              <option value="review">Needs review</option>
              <option value="archived">Archived</option>
            </select>
            <button className="btn btn-quiet btn-sm" type="submit">
              Show
            </button>
          </form>
        </div>
        <table className="lines">
          <thead>
            <tr>
              <th>Carrier</th>
              <th>Claims phone</th>
              <th>Status</th>
              <th className="num">Companies</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id}>
                <td>
                  <a href={`/admin/carriers/${c.id}`}>{c.name}</a>
                  {c.openReports > 0 && <span className="status-wait small"> · {c.openReports} report</span>}
                </td>
                <td className="mono">{c.claimsPhone ? formatPhone10(c.claimsPhone) : "—"}</td>
                <td>
                  {VSTATUS[c.verificationStatus] ?? c.verificationStatus}
                  {c.due && c.active ? <span className="muted small"> · due</span> : null}
                </td>
                <td className="num">{c.companiesUsing}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <h2 className="section-title">Check and import</h2>
        <div className="status-actions">
          <form method="post" action="/api/admin/carriers">
            <input type="hidden" name="action" value="check" />
            <button className="btn btn-quiet btn-sm" type="submit">
              Check every claims link now
            </button>
          </form>
          <a className="btn btn-quiet btn-sm" href="/api/admin/carriers/export">
            Download all as CSV
          </a>
        </div>
        <p className="small muted">
          The link check opens each carrier&apos;s claims website and flags any that don&apos;t answer. Phone numbers
          and emails can&apos;t be checked by machine: recheck those on the carrier&apos;s own site and mark the carrier
          verified with the source and date.
        </p>
        <form method="post" action="/api/admin/carriers" encType="multipart/form-data" className="ins-report">
          <input type="hidden" name="action" value="import" />
          <input type="file" name="csv" accept=".csv,text/csv" required />
          <button className="btn btn-quiet btn-sm" type="submit">
            Import CSV
          </button>
        </form>
      </section>
      <section className="panel">
        <details>
          <summary className="section-title">Add a carrier</summary>
          <CarrierAdminForm />
        </details>
      </section>
    </>
  );
}
