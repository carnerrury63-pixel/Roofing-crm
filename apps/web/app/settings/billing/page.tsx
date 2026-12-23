import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { billingConfig, billingOverview } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { SINGLE_COMPANY_SITE } from "@/lib/product";
import { db, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const DONE: Record<string, string> = {
  started: "Thanks! Your subscription is being set up. It shows here as soon as the payment service confirms it.",
  signed: "Agreement signed.",
  changed: "Plan changed. The difference is charged or credited on your next bill.",
  cancelled: "Your subscription will end at the end of the month you've paid for. You can undo this until then.",
  resumed: "Your subscription will keep going.",
};

const STATUS: Record<string, string> = {
  beta: "Early access (no charge)",
  trial: "Free trial",
  active: "Active",
  past_due: "Payment late",
  restricted: "Read-only (unpaid)",
  cancelled: "Cancelled (read-only)",
  complimentary: "Complimentary (no charge)",
};

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

const date = (d: string | null) =>
  d
    ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : "";

/** The company owner's plan, payment method, agreement and cancellation. Payments happen on Stripe's pages. */
export default async function BillingPage({ searchParams }: Props) {
  const user = await requireUser();
  if (SINGLE_COMPANY_SITE || !can(user.role, "settings.manage")) redirect("/");
  const q = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const [branding, b] = await Promise.all([tenantBranding(user.tenantId), billingOverview(db(), user.tenantId, today)]);
  if (b === null) redirect("/");
  const config = billingConfig(process.env);
  const errors = readErrors(q.e);
  const subscribed = b.hasPaymentSetUp && b.status !== "cancelled";

  return (
    <Shell user={user} branding={branding} section="billing" title="Billing">
      {q.m && DONE[q.m] && <p className="notice notice-ok">{DONE[q.m]}</p>}
      {q.locked && !b.readOnly && <p className="notice notice-ok">Your account has full access again.</p>}
      {errors.length > 0 && (
        <div className="notice notice-error" role="alert">
          {errors.map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {!config.enabled && (
        <p className="notice notice-warn">
          {config.reason} Nobody is charged. Your account stays as it is below until online billing is turned on.
        </p>
      )}
      {config.enabled && config.mode === "test" && (
        <p className="notice notice-warn">Billing is in test mode: use Stripe test cards; no real money moves.</p>
      )}

      <section className="panel">
        <h2 className="section-title">Your subscription</h2>
        <dl className="facts facts-wide">
          <div>
            <dt>Plan</dt>
            <dd>
              {b.planName}
              {b.monthlyCents !== null && ["active", "past_due", "restricted"].includes(b.status)
                ? ` · ${money(b.monthlyCents)} a month`
                : ""}
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{STATUS[b.status] ?? b.status}</dd>
          </div>
          <div>
            <dt>Full-access users</dt>
            <dd className={b.usersUsed >= b.userLimit ? "warn-text" : undefined}>
              {b.usersUsed} of {b.userLimit} (crews and homeowners don&apos;t count)
            </dd>
          </div>
          {b.status === "trial" && b.trialEndsOn && (
            <div>
              <dt>Trial ends</dt>
              <dd>{date(b.trialEndsOn)}</dd>
            </div>
          )}
          {subscribed && b.currentPeriodEnd && (
            <div>
              <dt>{b.cancelAtPeriodEnd ? "Ends on" : "Next charge"}</dt>
              <dd>{date(b.currentPeriodEnd)}</dd>
            </div>
          )}
          {b.commitmentEndsOn && b.commitmentEndsOn >= today && (
            <div>
              <dt>Commitment through</dt>
              <dd>{date(b.commitmentEndsOn)}</dd>
            </div>
          )}
        </dl>
        {b.graceDaysLeft !== null && (
          <p className="notice notice-error" role="alert">
            A payment didn&apos;t go through. Everything keeps working for {b.graceDaysLeft} more{" "}
            {b.graceDaysLeft === 1 ? "day" : "days"}; after that the account becomes read-only until it&apos;s paid.
            Update your card or bank account below.
          </p>
        )}
        {b.readOnly && (
          <p className="notice notice-error" role="alert">
            The account is read-only: everyone can still look at and export everything, but nothing can be added or
            changed until a subscription is paid.
          </p>
        )}
        {config.enabled && subscribed && (
          <div className="status-actions">
            <form method="post" action="/api/billing">
              <input type="hidden" name="action" value="portal" />
              <button className="btn btn-sm" type="submit">
                Card, bank account and receipts
              </button>
            </form>
            <form method="post" action="/api/billing">
              <input type="hidden" name="action" value={b.cancelAtPeriodEnd ? "resume" : "cancel"} />
              <button className="btn btn-quiet btn-sm" type="submit">
                {b.cancelAtPeriodEnd ? "Keep my subscription" : "Cancel at the end of this month"}
              </button>
            </form>
          </div>
        )}
      </section>

      {b.terms && (
        <section className="panel" id="agreement">
          <h2 className="section-title">Subscription agreement</h2>
          {b.accepted && (
            <p className="small">
              Signed by {b.accepted.signerName}
              {b.accepted.signerTitle ? `, ${b.accepted.signerTitle}` : ""} on {date(b.accepted.acceptedAt)} (version{" "}
              {b.accepted.version}).
            </p>
          )}
          {b.needsTerms ? (
            <>
              <p className="small">
                {b.accepted
                  ? "The agreement has been updated. Read and sign the new version before changing your plan."
                  : "Read and sign before starting a subscription."}
              </p>
              <details open>
                <summary>
                  {b.terms.title} (version {b.terms.version})
                </summary>
                <pre className="terms-text">{b.terms.body}</pre>
              </details>
              <form method="post" action="/api/billing" className="form-grid">
                <input type="hidden" name="action" value="accept_terms" />
                <input type="hidden" name="version" value={b.terms.version} />
                <label>
                  Your full name
                  <input
                    name="signer_name"
                    required
                    minLength={2}
                    maxLength={120}
                    defaultValue={user.name}
                    autoComplete="name"
                  />
                </label>
                <label>
                  Your title
                  <input name="signer_title" maxLength={120} placeholder="Owner" />
                </label>
                <label className="check">
                  <input type="checkbox" name="agree" value="yes" required /> I&apos;ve read the agreement and agree to
                  it for my company.
                </label>
                <button className="btn btn-primary" type="submit">
                  Sign the agreement
                </button>
              </form>
            </>
          ) : (
            <details>
              <summary>Read the agreement you signed</summary>
              <pre className="terms-text">{b.terms.body}</pre>
            </details>
          )}
        </section>
      )}

      {b.status !== "complimentary" && (
        <section className="panel">
          <h2 className="section-title">{subscribed ? "Change plan" : "Pick a plan"}</h2>
          <p className="small">
            Every plan has the whole roofing platform. Plans differ by full-access users and support. Pay by card or
            bank account (ACH) on Stripe&apos;s secure page; RooferPrime never sees your card or bank numbers.
          </p>
          <ul className="plan-list">
            {b.plans.map((p) => {
              const current = subscribed && p.key === b.planKey;
              const tooSmall = b.usersUsed > p.userLimit;
              const ready = config.enabled && p.onlineReady && !b.needsTerms && !tooSmall && !current;
              return (
                <li key={p.key} className={current ? "plan current" : "plan"}>
                  <strong>{p.name}</strong>
                  <span>{money(p.monthlyCents)} a month</span>
                  <span className="small">
                    {p.userLimit} full-access users · {p.support}
                  </span>
                  {current ? (
                    <span className="status-ok">Your plan</span>
                  ) : (
                    <form method="post" action="/api/billing">
                      <input type="hidden" name="action" value={subscribed ? "change_plan" : "checkout"} />
                      <input type="hidden" name="plan" value={p.key} />
                      <button className="btn btn-primary btn-sm" type="submit" disabled={!ready}>
                        {subscribed ? `Switch to ${p.name}` : `Start ${p.name}`}
                      </button>
                      {tooSmall && <span className="small"> You have more users than this plan allows.</span>}
                      {config.enabled && !p.onlineReady && <span className="small"> Not sold online yet.</span>}
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
          {b.needsTerms && config.enabled && <p className="small">Sign the agreement above to continue.</p>}
          <p className="small">Need more than 60 users? Ask about Corporate.</p>
        </section>
      )}
    </Shell>
  );
}
