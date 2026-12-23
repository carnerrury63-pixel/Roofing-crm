// Online subscription billing and the subscription agreement. Stripe holds the card or bank account and charges
// it each month; Stripe tells us what happened (webhooks) and this file keeps each company's subscription, user
// limit and access in step. A daily housekeeping run handles what nobody tells us: trials that ran out and
// grace periods that ended.
import { createHash } from "node:crypto";
import type { Database, PlatformTx } from "./tenant-db.js";
import { StripeError, type Stripe, type StripeSubscription } from "./stripe.js";
import type { SubscriptionStatus } from "./subscriptions.js";

/** Read-only statuses: the company sees and exports its data but can't add or change records. */
export const READ_ONLY_STATUSES: readonly SubscriptionStatus[] = ["restricted", "cancelled"];
export const isReadOnly = (status: string | null | undefined) =>
  status !== null && status !== undefined && (READ_ONLY_STATUSES as readonly string[]).includes(status);

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const fromUnix = (s: unknown) => (typeof s === "number" ? new Date(s * 1000).toISOString().slice(0, 10) : null);

async function audit(tx: PlatformTx, actor: string | null, action: string, tenantId: string | null, data: unknown) {
  await tx.query("INSERT INTO platform_audit (actor_user_id, action, tenant_id, data) VALUES ($1, $2, $3, $4)", [
    actor,
    action,
    tenantId,
    JSON.stringify(data),
  ]);
}

// ---------- Subscription agreement ----------

export type Terms = { version: number; title: string; body: string; publishedAt: string };
export type TermsAcceptance = { version: number; signerName: string; signerTitle: string; acceptedAt: string };

export async function currentTerms(db: Database): Promise<Terms | null> {
  const r = await db.platform((tx) =>
    tx.one<{ version: number; title: string; body: string; published_at: Date }>(
      "SELECT version, title, body, published_at FROM platform_terms ORDER BY version DESC LIMIT 1",
    ),
  );
  return r ? { version: r.version, title: r.title, body: r.body, publishedAt: r.published_at.toISOString() } : null;
}

/** The latest version this company accepted (any version), or null. */
export async function lastAcceptance(db: Database, tenantId: string): Promise<TermsAcceptance | null> {
  const r = await db.platform((tx) =>
    tx.one<{ version: number; signer_name: string; signer_title: string; accepted_at: Date }>(
      `SELECT version, signer_name, signer_title, accepted_at FROM terms_acceptances
        WHERE tenant_id = $1 ORDER BY version DESC LIMIT 1`,
      [tenantId],
    ),
  );
  return r
    ? {
        version: r.version,
        signerName: r.signer_name,
        signerTitle: r.signer_title,
        acceptedAt: r.accepted_at.toISOString(),
      }
    : null;
}

/** The company owner accepts the current agreement. The text they saw is fingerprinted so it can be proven later. */
export async function acceptTerms(
  db: Database,
  input: {
    tenantId: string;
    userId: string;
    version: number;
    signerName: string;
    signerTitle: string;
    agreed: boolean;
    ip: string | null;
    userAgent: string | null;
  },
): Promise<string | null> {
  const name = input.signerName.trim().replace(/\s+/g, " ");
  if (!input.agreed) return "Check the box to agree.";
  if (name.length < 2 || name.length > 120) return "Type your full name to sign.";
  return db.platform(async (tx) => {
    const t = await tx.one<{ version: number; body: string }>(
      "SELECT version, body FROM platform_terms ORDER BY version DESC LIMIT 1",
    );
    if (t === null) return "There's no agreement to accept yet.";
    if (t.version !== input.version) return "The agreement was just updated. Read the new version and sign again.";
    await tx.query(
      `INSERT INTO terms_acceptances (tenant_id, version, user_id, signer_name, signer_title, body_sha256, ip, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (tenant_id, version) DO NOTHING`,
      [
        input.tenantId,
        t.version,
        input.userId,
        name,
        input.signerTitle.trim().slice(0, 120),
        sha256(t.body),
        input.ip?.slice(0, 100) ?? null,
        input.userAgent?.slice(0, 400) ?? null,
      ],
    );
    await audit(tx, input.userId, "terms.accepted", input.tenantId, { version: t.version, signer: name });
    return null;
  });
}

/** Platform staff publish a new version. Published versions are never edited. */
export async function publishTerms(
  db: Database,
  input: { title: string; body: string },
  actorUserId: string,
): Promise<string | null> {
  const title = input.title.trim().slice(0, 120);
  const body = input.body.replace(/\r\n/g, "\n").trim();
  if (!title) return "Give the agreement a title.";
  if (body.length < 50) return "The agreement text is too short.";
  if (body.length > 100_000) return "The agreement text is too long.";
  return db.platform(async (tx) => {
    const last = await tx.one<{ version: number; body: string }>(
      "SELECT version, body FROM platform_terms ORDER BY version DESC LIMIT 1 FOR UPDATE",
    );
    if (last && last.body === body) return "That's the same text as the current version.";
    const version = (last?.version ?? 0) + 1;
    await tx.query("INSERT INTO platform_terms (version, title, body, published_by) VALUES ($1, $2, $3, $4)", [
      version,
      title,
      body,
      actorUserId,
    ]);
    await audit(tx, actorUserId, "terms.published", null, { version, title });
    return null;
  });
}

// ---------- What the company owner sees ----------

export type SellablePlan = {
  key: string;
  name: string;
  monthlyCents: number;
  userLimit: number;
  support: string;
  onlineReady: boolean;
};

export type BillingOverview = {
  status: SubscriptionStatus;
  planKey: string;
  planName: string;
  monthlyCents: number | null;
  userLimit: number;
  usersUsed: number;
  trialEndsOn: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  commitmentEndsOn: string | null;
  pastDueSince: string | null;
  /** Days of full access left while a payment is late; null when not late. */
  graceDaysLeft: number | null;
  readOnly: boolean;
  hasPaymentSetUp: boolean;
  lastPaidAt: string | null;
  plans: SellablePlan[];
  terms: Terms | null;
  accepted: TermsAcceptance | null;
  needsTerms: boolean;
};

export async function billingOverview(db: Database, tenantId: string, today: string): Promise<BillingOverview | null> {
  const [row, plans, terms, accepted] = await Promise.all([
    db.platform((tx) =>
      tx.one<{
        status: SubscriptionStatus;
        plan_key: string;
        plan_name: string;
        monthly_cents: number | null;
        price_cents_override: number | null;
        user_limit: number;
        trial_ends_on: string | null;
        current_period_end: string | null;
        cancel_at_period_end: boolean;
        commitment_ends_on: string | null;
        past_due_since: string | null;
        grace_days: number;
        stripe_subscription_id: string | null;
        last_paid_at: Date | null;
        used: number;
      }>(
        `SELECT ts.status, ts.plan_key, p.name AS plan_name, p.monthly_cents, ts.price_cents_override,
                COALESCE(ts.user_limit_override, p.user_limit) AS user_limit, ts.trial_ends_on::text,
                ts.current_period_end::text, ts.cancel_at_period_end, ts.commitment_ends_on::text,
                ts.past_due_since::text, ts.grace_days, ts.stripe_subscription_id, ts.last_paid_at,
                (SELECT count(*)::int FROM memberships m WHERE m.tenant_id = ts.tenant_id AND m.role <> 'crew' AND m.status <> 'disabled') AS used
           FROM tenant_subscriptions ts JOIN platform_plans p ON p.key = ts.plan_key WHERE ts.tenant_id = $1`,
        [tenantId],
      ),
    ),
    db.platform((tx) =>
      tx.query<{
        key: string;
        name: string;
        monthly_cents: number;
        user_limit: number;
        support: string;
        stripe_price_monthly: string | null;
      }>(
        `SELECT key, name, monthly_cents, user_limit, support, stripe_price_monthly FROM platform_plans
          WHERE active AND NOT custom_price AND monthly_cents IS NOT NULL ORDER BY sort, key`,
      ),
    ),
    currentTerms(db),
    lastAcceptance(db, tenantId),
  ]);
  if (row === null) return null;
  const graceDaysLeft =
    row.status === "past_due" && row.past_due_since
      ? Math.max(0, row.grace_days - daysBetween(row.past_due_since, today))
      : null;
  return {
    status: row.status,
    planKey: row.plan_key,
    planName: row.plan_name,
    monthlyCents: row.price_cents_override ?? row.monthly_cents,
    userLimit: row.user_limit,
    usersUsed: row.used,
    trialEndsOn: row.trial_ends_on,
    currentPeriodEnd: row.current_period_end,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    commitmentEndsOn: row.commitment_ends_on,
    pastDueSince: row.past_due_since,
    graceDaysLeft,
    readOnly: isReadOnly(row.status),
    hasPaymentSetUp: row.stripe_subscription_id !== null,
    lastPaidAt: row.last_paid_at?.toISOString() ?? null,
    plans: plans.map((p) => ({
      key: p.key,
      name: p.name,
      monthlyCents: p.monthly_cents,
      userLimit: p.user_limit,
      support: p.support,
      onlineReady: Boolean(p.stripe_price_monthly),
    })),
    terms,
    accepted,
    needsTerms: terms !== null && (accepted === null || accepted.version < terms.version),
  };
}

// ---------- Actions the company owner takes ----------

type SubForAction = {
  status: SubscriptionStatus;
  plan_key: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  trial_ends_on: string | null;
  commitment_ends_on: string | null;
  user_limit_override: number | null;
  company_name: string;
  used: number;
};

async function subForAction(tx: PlatformTx, tenantId: string) {
  return tx.one<SubForAction>(
    `SELECT ts.status, ts.plan_key, ts.stripe_customer_id, ts.stripe_subscription_id, ts.trial_ends_on::text,
            ts.commitment_ends_on::text, ts.user_limit_override, s.company_name,
            (SELECT count(*)::int FROM memberships m WHERE m.tenant_id = ts.tenant_id AND m.role <> 'crew' AND m.status <> 'disabled') AS used
       FROM tenant_subscriptions ts JOIN tenant_settings s ON s.tenant_id = ts.tenant_id
      WHERE ts.tenant_id = $1 FOR UPDATE OF ts`,
    [tenantId],
  );
}

async function needsTerms(tx: PlatformTx, tenantId: string): Promise<boolean> {
  const r = await tx.one<{ current: number | null; accepted: number | null }>(
    `SELECT (SELECT max(version) FROM platform_terms) AS current,
            (SELECT max(version) FROM terms_acceptances WHERE tenant_id = $1) AS accepted`,
    [tenantId],
  );
  return r?.current != null && (r.accepted === null || r.accepted < r.current);
}

async function planForSale(tx: PlatformTx, key: string) {
  return tx.one<{ key: string; name: string; user_limit: number; stripe_price_monthly: string | null }>(
    "SELECT key, name, user_limit, stripe_price_monthly FROM platform_plans WHERE key = $1 AND active AND NOT custom_price",
    [key],
  );
}

const friendly = (e: unknown) =>
  e instanceof StripeError ? `Stripe said: ${e.message}` : "Couldn't reach the payment service. Try again in a minute.";

/**
 * Starts a subscription: makes the Stripe customer if needed and returns the address of Stripe's checkout page,
 * where the owner enters a card or bank account. Nothing is charged until they finish there.
 */
export async function startCheckout(
  db: Database,
  stripe: Stripe,
  input: { tenantId: string; userId: string; planKey: string; email: string | null; appUrl: string; today: string },
): Promise<{ url: string } | { error: string }> {
  const prep = await db.platform(async (tx) => {
    const sub = await subForAction(tx, input.tenantId);
    if (sub === null) return { error: "That company wasn't found." } as const;
    if (sub.stripe_subscription_id && !["cancelled"].includes(sub.status))
      return { error: "You already have a subscription. Use Change plan instead." } as const;
    if (sub.status === "complimentary")
      return { error: "This account is complimentary; there's nothing to pay." } as const;
    if (await needsTerms(tx, input.tenantId))
      return { error: "Read and sign the subscription agreement first." } as const;
    const plan = await planForSale(tx, input.planKey);
    if (plan === null) return { error: "Pick a plan." } as const;
    if (!plan.stripe_price_monthly)
      return { error: `${plan.name} isn't available online yet. Contact us to set it up.` } as const;
    const limit = sub.user_limit_override ?? plan.user_limit;
    if (sub.used > limit)
      return {
        error: `You have ${sub.used} full-access users and ${plan.name} allows ${limit}. Turn people off or pick a bigger plan.`,
      } as const;
    const trialDays =
      sub.status === "trial" && sub.trial_ends_on && sub.trial_ends_on > input.today
        ? daysBetween(input.today, sub.trial_ends_on)
        : 0;
    return { sub, plan, trialDays } as const;
  });
  if ("error" in prep) return { error: prep.error ?? "Something went wrong." };
  try {
    let customer = prep.sub.stripe_customer_id;
    if (!customer) {
      customer = (
        await stripe.createCustomer({ name: prep.sub.company_name, email: input.email, tenantId: input.tenantId })
      ).id;
      await db.platform((tx) =>
        tx.query(
          "UPDATE tenant_subscriptions SET stripe_customer_id = $2, billing_email = $3, updated_at = now() WHERE tenant_id = $1",
          [input.tenantId, customer, input.email],
        ),
      );
    }
    const session = await stripe.createCheckout({
      customer,
      price: prep.plan.stripe_price_monthly as string,
      tenantId: input.tenantId,
      planKey: prep.plan.key,
      successUrl: `${input.appUrl}/settings/billing?m=started`,
      cancelUrl: `${input.appUrl}/settings/billing`,
      trialDays: prep.trialDays,
    });
    await db.platform((tx) =>
      audit(tx, input.userId, "billing.checkout_started", input.tenantId, { plan: prep.plan.key, session: session.id }),
    );
    return { url: session.url };
  } catch (e) {
    return { error: friendly(e) };
  }
}

/** Stripe's own page for updating the card or bank account, seeing receipts, and invoices. */
export async function openBillingPortal(
  db: Database,
  stripe: Stripe,
  input: { tenantId: string; appUrl: string },
): Promise<{ url: string } | { error: string }> {
  const sub = await db.platform((tx) =>
    tx.one<{ stripe_customer_id: string | null }>(
      "SELECT stripe_customer_id FROM tenant_subscriptions WHERE tenant_id = $1",
      [input.tenantId],
    ),
  );
  if (!sub?.stripe_customer_id) return { error: "Start a subscription first." };
  try {
    return {
      url: (
        await stripe.createPortal({ customer: sub.stripe_customer_id, returnUrl: `${input.appUrl}/settings/billing` })
      ).url,
    };
  } catch (e) {
    return { error: friendly(e) };
  }
}

/** Moves to another plan. Stripe charges or credits the difference for the rest of the month. */
export async function changePlan(
  db: Database,
  stripe: Stripe,
  input: { tenantId: string; userId: string; planKey: string },
): Promise<string | null> {
  const prep = await db.platform(async (tx) => {
    const sub = await subForAction(tx, input.tenantId);
    if (sub === null) return "That company wasn't found.";
    if (!sub.stripe_subscription_id || sub.status === "cancelled") return "Start a subscription first.";
    if (sub.plan_key === input.planKey) return "You're already on that plan.";
    if (await needsTerms(tx, input.tenantId)) return "Read and sign the updated subscription agreement first.";
    const plan = await planForSale(tx, input.planKey);
    if (plan === null) return "Pick a plan.";
    if (!plan.stripe_price_monthly) return `${plan.name} isn't available online yet. Contact us to set it up.`;
    const limit = sub.user_limit_override ?? plan.user_limit;
    if (sub.used > limit)
      return `You have ${sub.used} full-access users and ${plan.name} allows ${limit}. Turn people off first.`;
    return { subId: sub.stripe_subscription_id, plan, from: sub.plan_key, limit };
  });
  if (typeof prep === "string") return prep;
  try {
    await stripe.changePrice(prep.subId, prep.plan.stripe_price_monthly as string, prep.plan.key);
  } catch (e) {
    return friendly(e);
  }
  await db.platform(async (tx) => {
    await tx.query(
      "UPDATE tenant_subscriptions SET plan_key = $2, stripe_price_id = $3, updated_at = now() WHERE tenant_id = $1",
      [input.tenantId, prep.plan.key, prep.plan.stripe_price_monthly],
    );
    await tx.query("UPDATE tenants SET user_limit = $2 WHERE id = $1", [input.tenantId, prep.limit]);
    await audit(tx, input.userId, "billing.plan_changed", input.tenantId, { from: prep.from, to: prep.plan.key });
  });
  return null;
}

/** Cancel at the end of the paid month (or undo that). A commitment term still has to run out first. */
export async function setCancellation(
  db: Database,
  stripe: Stripe,
  input: { tenantId: string; userId: string; cancel: boolean; today: string },
): Promise<string | null> {
  const sub = await db.platform((tx) => subForAction(tx, input.tenantId));
  if (sub === null) return "That company wasn't found.";
  if (!sub.stripe_subscription_id || sub.status === "cancelled") return "There's no active subscription.";
  if (input.cancel && sub.commitment_ends_on && sub.commitment_ends_on > input.today)
    return `Your commitment runs to ${sub.commitment_ends_on}. Contact us about ending early.`;
  try {
    await stripe.setCancelAtPeriodEnd(sub.stripe_subscription_id, input.cancel);
  } catch (e) {
    return friendly(e);
  }
  await db.platform(async (tx) => {
    await tx.query(
      `UPDATE tenant_subscriptions SET cancel_at_period_end = $2,
              cancel_requested_on = CASE WHEN $2 THEN $3::date END, updated_at = now() WHERE tenant_id = $1`,
      [input.tenantId, input.cancel, input.today],
    );
    await audit(
      tx,
      input.userId,
      input.cancel ? "billing.cancel_requested" : "billing.cancel_undone",
      input.tenantId,
      {},
    );
  });
  return null;
}

// ---------- What Stripe tells us ----------

const STATUS_FROM_STRIPE: Record<string, SubscriptionStatus | null> = {
  trialing: "trial",
  active: "active",
  past_due: "past_due",
  unpaid: "restricted",
  paused: "restricted",
  canceled: "cancelled",
  incomplete_expired: "cancelled",
  incomplete: null, // first payment still going through (bank payments take days): leave the status alone
};

async function tenantFor(tx: PlatformTx, obj: Record<string, unknown>): Promise<string | null> {
  const meta = (obj.metadata ?? {}) as Record<string, string>;
  const fromMeta = meta.tenant_id ?? (typeof obj.client_reference_id === "string" ? obj.client_reference_id : null);
  const customer = typeof obj.customer === "string" ? obj.customer : null;
  if (customer) {
    const r = await tx.one<{ tenant_id: string }>(
      "SELECT tenant_id FROM tenant_subscriptions WHERE stripe_customer_id = $1",
      [customer],
    );
    if (r) return r.tenant_id;
  }
  if (fromMeta && /^[0-9a-f-]{36}$/i.test(fromMeta)) {
    const r = await tx.one<{ tenant_id: string; stripe_customer_id: string | null }>(
      "SELECT tenant_id, stripe_customer_id FROM tenant_subscriptions WHERE tenant_id = $1",
      [fromMeta],
    );
    // A message naming a company whose Stripe customer is someone else is ignored.
    if (r && (r.stripe_customer_id === null || r.stripe_customer_id === customer)) return r.tenant_id;
  }
  return null;
}

async function applySubscription(tx: PlatformTx, tenantId: string, s: StripeSubscription, deleted: boolean) {
  const status = deleted ? "cancelled" : (STATUS_FROM_STRIPE[s.status] ?? null);
  const price = s.items?.data?.[0]?.price?.id ?? null;
  const plan = price
    ? await tx.one<{ key: string; user_limit: number; annual: boolean }>(
        `SELECT key, user_limit, stripe_price_annual = $1 AS annual FROM platform_plans
          WHERE stripe_price_monthly = $1 OR stripe_price_annual = $1`,
        [price],
      )
    : null;
  await tx.query(
    `UPDATE tenant_subscriptions SET
        status = COALESCE($2, status),
        stripe_customer_id = COALESCE(stripe_customer_id, $3),
        stripe_subscription_id = $4,
        stripe_price_id = COALESCE($5, stripe_price_id),
        plan_key = COALESCE($6, plan_key),
        billing = CASE WHEN $6 IS NULL THEN billing WHEN $7 THEN 'annual_upfront' ELSE 'monthly' END,
        current_period_end = COALESCE($8::date, current_period_end),
        trial_ends_on = CASE WHEN $2 = 'trial' THEN COALESCE($9::date, trial_ends_on) ELSE trial_ends_on END,
        cancel_at_period_end = $10,
        past_due_since = CASE WHEN COALESCE($2, status) IN ('past_due', 'restricted') THEN COALESCE(past_due_since, CURRENT_DATE) END,
        updated_at = now()
      WHERE tenant_id = $1`,
    [
      tenantId,
      status,
      s.customer,
      s.id,
      price,
      plan?.key ?? null,
      plan?.annual ?? false,
      fromUnix(s.current_period_end),
      fromUnix(s.trial_end),
      deleted ? false : Boolean(s.cancel_at_period_end),
    ],
  );
  if (plan) {
    await tx.query(
      `UPDATE tenants t SET user_limit = COALESCE(ts.user_limit_override, $2) FROM tenant_subscriptions ts
        WHERE ts.tenant_id = t.id AND t.id = $1`,
      [tenantId, plan.user_limit],
    );
  }
  return { status, plan: plan?.key ?? null };
}

/**
 * Applies one verified Stripe event. Each event id is handled once; repeats return "duplicate".
 */
export async function applyStripeEvent(
  db: Database,
  event: { id: string; type: string; data: { object: Record<string, unknown> } },
): Promise<"applied" | "duplicate" | "ignored"> {
  return db.platform(async (tx) => {
    const fresh = await tx.one(
      "INSERT INTO billing_events (id, type) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id",
      [event.id, event.type.slice(0, 100)],
    );
    if (fresh === null) return "duplicate";
    const obj = event.data.object;
    const tenantId = await tenantFor(tx, obj);
    const note = (n: string) =>
      tx.query("UPDATE billing_events SET tenant_id = $2, note = $3 WHERE id = $1", [
        event.id,
        tenantId,
        n.slice(0, 500),
      ]);
    if (tenantId === null) {
      await note("No company matches this message");
      return "ignored";
    }
    switch (event.type) {
      case "checkout.session.completed": {
        await tx.query(
          `UPDATE tenant_subscriptions SET stripe_customer_id = COALESCE(stripe_customer_id, $2),
                  stripe_subscription_id = COALESCE($3, stripe_subscription_id), updated_at = now() WHERE tenant_id = $1`,
          [
            tenantId,
            typeof obj.customer === "string" ? obj.customer : null,
            typeof obj.subscription === "string" ? obj.subscription : null,
          ],
        );
        await note("Checkout finished");
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const r = await applySubscription(
          tx,
          tenantId,
          obj as unknown as StripeSubscription,
          event.type.endsWith("deleted"),
        );
        await note(`Subscription ${r.status ?? "unchanged"}${r.plan ? ` on ${r.plan}` : ""}`);
        await audit(tx, null, "billing.stripe_update", tenantId, { event: event.type, status: r.status, plan: r.plan });
        break;
      }
      case "invoice.paid":
      case "invoice.payment_succeeded": {
        await tx.query(
          `UPDATE tenant_subscriptions SET last_paid_at = now(), past_due_since = NULL,
                  status = CASE WHEN status IN ('past_due', 'restricted') AND stripe_subscription_id IS NOT NULL THEN 'active' ELSE status END,
                  updated_at = now() WHERE tenant_id = $1`,
          [tenantId],
        );
        await note("Payment received");
        break;
      }
      case "invoice.payment_failed": {
        await tx.query(
          `UPDATE tenant_subscriptions SET last_payment_failed_at = now(), past_due_since = COALESCE(past_due_since, CURRENT_DATE),
                  status = CASE WHEN status IN ('active', 'trial') THEN 'past_due' ELSE status END, updated_at = now()
            WHERE tenant_id = $1`,
          [tenantId],
        );
        await note("Payment failed; grace period running");
        await audit(tx, null, "billing.payment_failed", tenantId, {});
        break;
      }
      default:
        await note("Not used");
        return "ignored";
    }
    return "applied";
  });
}

// ---------- Daily housekeeping ----------

export type HousekeepingResult = { trialsEnded: string[]; restricted: string[] };

/**
 * Once a day: a trial that ended with no payment set up starts its grace period; a late payment whose grace
 * period is over makes the account read-only. Beta and complimentary accounts are never touched. Paying again
 * (Stripe's message) gives full access back.
 */
export async function runBillingHousekeeping(db: Database, today: string): Promise<HousekeepingResult> {
  return db.platform(async (tx) => {
    const trials = await tx.query<{ tenant_id: string }>(
      `UPDATE tenant_subscriptions SET status = 'past_due', past_due_since = trial_ends_on, updated_at = now()
        WHERE status = 'trial' AND trial_ends_on < $1::date AND stripe_subscription_id IS NULL
        RETURNING tenant_id`,
      [today],
    );
    const late = await tx.query<{ tenant_id: string }>(
      `UPDATE tenant_subscriptions SET status = 'restricted', updated_at = now()
        WHERE status = 'past_due' AND past_due_since IS NOT NULL AND past_due_since + grace_days < $1::date
        RETURNING tenant_id`,
      [today],
    );
    for (const t of trials) await audit(tx, null, "billing.trial_ended", t.tenant_id, { on: today });
    for (const t of late) await audit(tx, null, "billing.read_only", t.tenant_id, { on: today });
    return { trialsEnded: trials.map((t) => t.tenant_id), restricted: late.map((t) => t.tenant_id) };
  });
}

/** For the admin page: every company's latest signed agreement. */
export async function listAcceptances(db: Database) {
  const rows = await db.platform((tx) =>
    tx.query<{
      tenant_id: string;
      company_name: string;
      version: number;
      signer_name: string;
      signer_title: string;
      accepted_at: Date;
    }>(
      `SELECT DISTINCT ON (a.tenant_id) a.tenant_id, s.company_name, a.version, a.signer_name, a.signer_title, a.accepted_at
         FROM terms_acceptances a JOIN tenant_settings s ON s.tenant_id = a.tenant_id
        ORDER BY a.tenant_id, a.version DESC`,
    ),
  );
  return rows
    .map((r) => ({
      tenantId: r.tenant_id,
      companyName: r.company_name,
      version: r.version,
      signerName: r.signer_name,
      signerTitle: r.signer_title,
      acceptedAt: r.accepted_at.toISOString(),
    }))
    .sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));
}

/** For the admin page: the latest Stripe messages for one company. */
export async function billingEvents(db: Database, tenantId: string, limit = 20) {
  return db.platform((tx) =>
    tx.query<{ id: string; type: string; note: string; received_at: Date }>(
      "SELECT id, type, note, received_at FROM billing_events WHERE tenant_id = $1 ORDER BY received_at DESC LIMIT $2",
      [tenantId, limit],
    ),
  );
}
