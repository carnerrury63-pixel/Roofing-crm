import type { Database, PlatformTx } from "./tenant-db.js";

export const SUBSCRIPTION_STATUSES = [
  "beta",
  "trial",
  "active",
  "past_due",
  "restricted",
  "cancelled",
  "complimentary",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export const BILLING = ["monthly", "annual_upfront", "annual_monthly"] as const;
export type Billing = (typeof BILLING)[number];
export const PROMO_KINDS = ["free_months", "percent_off", "amount_off", "trial_days", "complimentary"] as const;
export type PromoKind = (typeof PROMO_KINDS)[number];

/** Statuses that pay us. Beta, trial and complimentary accounts are $0 until someone changes them. */
const PAYING: SubscriptionStatus[] = ["active", "past_due"];

export type Plan = {
  key: string;
  name: string;
  monthlyCents: number | null;
  annualCents: number | null;
  userLimit: number;
  support: string;
  customPrice: boolean;
  active: boolean;
  sort: number;
  /** Stripe price this plan is sold at online; null = not sold online yet. */
  stripePriceMonthly: string | null;
};

export type Promotion = {
  code: string;
  name: string;
  kind: PromoKind;
  value: number;
  months: number | null;
  requiresAnnual: boolean;
  plans: string[];
  startsOn: string | null;
  endsOn: string | null;
  maxUses: number | null;
  uses: number;
  terms: string;
  active: boolean;
};

export type Subscription = {
  tenantId: string;
  planKey: string;
  planName: string;
  status: SubscriptionStatus;
  billing: Billing;
  priceCentsOverride: number | null;
  userLimitOverride: number | null;
  promoCode: string | null;
  trialEndsOn: string | null;
  commitmentEndsOn: string | null;
  currentPeriodEnd: string | null;
  graceDays: number;
  pastDueSince: string | null;
  cancelRequestedOn: string | null;
  notes: string;
  /** What the company is allowed and what it pays per month, all things considered. */
  userLimit: number;
  usersUsed: number;
  monthlyCents: number;
  supportLevel: string;
};

const d = (v: unknown) => (v === null || v === undefined ? null : String(v).slice(0, 10));

async function platformAudit(tx: PlatformTx, actor: string, action: string, tenantId: string | null, data: unknown) {
  await tx.query("INSERT INTO platform_audit (actor_user_id, action, tenant_id, data) VALUES ($1, $2, $3, $4)", [
    actor,
    action,
    tenantId,
    JSON.stringify(data),
  ]);
}

type PlanRow = {
  key: string;
  name: string;
  monthly_cents: number | null;
  annual_cents: number | null;
  user_limit: number;
  support: string;
  custom_price: boolean;
  active: boolean;
  sort: number;
  stripe_price_monthly: string | null;
};
const toPlan = (r: PlanRow): Plan => ({
  key: r.key,
  name: r.name,
  monthlyCents: r.monthly_cents,
  annualCents: r.annual_cents,
  userLimit: r.user_limit,
  support: r.support,
  customPrice: r.custom_price,
  active: r.active,
  sort: r.sort,
  stripePriceMonthly: r.stripe_price_monthly,
});

export async function listPlans(db: Database): Promise<Plan[]> {
  const rows = await db.platform((tx) => tx.query<PlanRow>("SELECT * FROM platform_plans ORDER BY sort, key"));
  return rows.map(toPlan);
}

/** The monthly amount a subscription brings in, before any promotion. */
export function monthlyValue(
  plan: Pick<Plan, "monthlyCents" | "annualCents">,
  sub: { billing: Billing; priceCentsOverride: number | null; status: SubscriptionStatus },
): number {
  if (!PAYING.includes(sub.status)) return 0;
  if (sub.priceCentsOverride !== null) return sub.priceCentsOverride;
  if (sub.billing === "annual_upfront" && plan.annualCents !== null) return Math.round(plan.annualCents / 12);
  return plan.monthlyCents ?? 0;
}

/** Platform staff change a plan's name, price, users or support. Companies on the plan follow, unless that would go below what one already uses. */
export async function savePlan(
  db: Database,
  input: {
    key: string;
    name: string;
    monthlyCents: number | null;
    annualCents: number | null;
    userLimit: number;
    support: string;
    customPrice: boolean;
    active: boolean;
    stripePriceMonthly?: string | null;
  },
  actorUserId: string,
): Promise<string | null> {
  const price = input.stripePriceMonthly?.trim() || null;
  if (price !== null && !/^price_[A-Za-z0-9]{6,80}$/.test(price)) return "Stripe price ids start with price_.";
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(input.key)) return "Plan key: lowercase letters and numbers only.";
  const name = input.name.trim().slice(0, 60);
  if (!name) return "Give the plan a name.";
  if (!Number.isInteger(input.userLimit) || input.userLimit < 1 || input.userLimit > 5000)
    return "Users must be a whole number from 1 to 5,000.";
  for (const c of [input.monthlyCents, input.annualCents])
    if (c !== null && (!Number.isInteger(c) || c < 0 || c > 100_000_000)) return "Prices must be dollar amounts.";
  if (!input.customPrice && input.monthlyCents === null) return "A standard plan needs a monthly price.";
  return db.platform(async (tx) => {
    // Companies on this plan without their own user number would get the new limit.
    const over = await tx.query<{ company_name: string; used: number }>(
      `SELECT s.company_name, count(m.user_id)::int AS used
         FROM tenant_subscriptions ts JOIN tenant_settings s ON s.tenant_id = ts.tenant_id
         LEFT JOIN memberships m ON m.tenant_id = ts.tenant_id AND m.role <> 'crew' AND m.status <> 'disabled'
        WHERE ts.plan_key = $1 AND ts.user_limit_override IS NULL
        GROUP BY ts.tenant_id, s.company_name HAVING count(m.user_id) > $2`,
      [input.key, input.userLimit],
    );
    if (over.length)
      return `${over.map((o) => `${o.company_name} (${o.used})`).join(", ")} already use more than ${input.userLimit} users. Give them their own user number first.`;
    await tx.query(
      `INSERT INTO platform_plans (key, name, monthly_cents, annual_cents, user_limit, support, custom_price, active, sort, stripe_price_monthly)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT COALESCE(max(sort), 0) + 1 FROM platform_plans), $9)
       ON CONFLICT (key) DO UPDATE SET name = $2, monthly_cents = $3, annual_cents = $4, user_limit = $5, support = $6,
         custom_price = $7, active = $8, stripe_price_monthly = $9, updated_at = now()`,
      [
        input.key,
        name,
        input.monthlyCents,
        input.annualCents,
        input.userLimit,
        input.support.trim().slice(0, 300),
        input.customPrice,
        input.active,
        price,
      ],
    );
    await tx.query(
      `UPDATE tenants t SET user_limit = $2 FROM tenant_subscriptions ts
        WHERE ts.tenant_id = t.id AND ts.plan_key = $1 AND ts.user_limit_override IS NULL`,
      [input.key, input.userLimit],
    );
    await platformAudit(tx, actorUserId, "plan.saved", null, { ...input, name });
    return null;
  });
}

type SubRow = {
  tenant_id: string;
  plan_key: string;
  plan_name: string;
  plan_monthly: number | null;
  plan_annual: number | null;
  plan_users: number;
  support: string;
  status: SubscriptionStatus;
  billing: Billing;
  price_cents_override: number | null;
  user_limit_override: number | null;
  promo_code: string | null;
  trial_ends_on: string | null;
  commitment_ends_on: string | null;
  current_period_end: string | null;
  grace_days: number;
  past_due_since: string | null;
  cancel_requested_on: string | null;
  notes: string;
  used: number;
};
const SUB_SQL = `SELECT ts.tenant_id, ts.plan_key, p.name AS plan_name, p.monthly_cents AS plan_monthly,
    p.annual_cents AS plan_annual, p.user_limit AS plan_users, p.support, ts.status, ts.billing,
    ts.price_cents_override, ts.user_limit_override, ts.promo_code, ts.trial_ends_on::text, ts.commitment_ends_on::text,
    ts.current_period_end::text, ts.grace_days, ts.past_due_since::text, ts.cancel_requested_on::text, ts.notes,
    (SELECT count(*)::int FROM memberships m WHERE m.tenant_id = ts.tenant_id AND m.role <> 'crew' AND m.status <> 'disabled') AS used
  FROM tenant_subscriptions ts JOIN platform_plans p ON p.key = ts.plan_key`;
const toSub = (r: SubRow): Subscription => {
  const sub = {
    billing: r.billing,
    priceCentsOverride: r.price_cents_override,
    status: r.status,
  };
  return {
    tenantId: r.tenant_id,
    planKey: r.plan_key,
    planName: r.plan_name,
    status: r.status,
    billing: r.billing,
    priceCentsOverride: r.price_cents_override,
    userLimitOverride: r.user_limit_override,
    promoCode: r.promo_code,
    trialEndsOn: d(r.trial_ends_on),
    commitmentEndsOn: d(r.commitment_ends_on),
    currentPeriodEnd: d(r.current_period_end),
    graceDays: r.grace_days,
    pastDueSince: d(r.past_due_since),
    cancelRequestedOn: d(r.cancel_requested_on),
    notes: r.notes,
    userLimit: r.user_limit_override ?? r.plan_users,
    usersUsed: r.used,
    monthlyCents: monthlyValue({ monthlyCents: r.plan_monthly, annualCents: r.plan_annual }, sub),
    supportLevel: r.support,
  };
};

/** A company's own subscription (the caller decides who may see it). */
export async function getSubscription(db: Database, tenantId: string): Promise<Subscription | null> {
  const r = await db.platform((tx) => tx.one<SubRow>(`${SUB_SQL} WHERE ts.tenant_id = $1`, [tenantId]));
  return r ? toSub(r) : null;
}

/**
 * Platform staff change a company's plan, status, billing or deal. The user limit follows the plan
 * (or the company's own number), and never drops below the full-access users it already has.
 */
export async function setSubscription(
  db: Database,
  input: {
    tenantId: string;
    planKey: string;
    status: SubscriptionStatus;
    billing: Billing;
    priceCentsOverride: number | null;
    userLimitOverride: number | null;
    promoCode: string | null;
    trialEndsOn: string | null;
    commitmentEndsOn: string | null;
    graceDays: number;
    notes: string;
  },
  actorUserId: string,
): Promise<string | null> {
  if (!SUBSCRIPTION_STATUSES.includes(input.status)) return "Pick a status.";
  if (!BILLING.includes(input.billing)) return "Pick how they're billed.";
  for (const day of [input.trialEndsOn, input.commitmentEndsOn])
    if (day !== null && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return "Dates must be real dates.";
  if (input.userLimitOverride !== null && (input.userLimitOverride < 1 || input.userLimitOverride > 5000))
    return "Users must be from 1 to 5,000.";
  if (input.priceCentsOverride !== null && (input.priceCentsOverride < 0 || input.priceCentsOverride > 100_000_000))
    return "Price must be a dollar amount.";
  if (!Number.isInteger(input.graceDays) || input.graceDays < 0 || input.graceDays > 90)
    return "Grace period is 0 to 90 days.";
  return db.platform(async (tx) => {
    const plan = await tx.one<PlanRow>("SELECT * FROM platform_plans WHERE key = $1", [input.planKey]);
    if (plan === null) return "That plan wasn't found.";
    if (plan.custom_price && input.priceCentsOverride === null && ["active", "past_due"].includes(input.status))
      return `${plan.name} is custom-priced. Enter the price agreed with this company.`;
    let promo: string | null = null;
    if (input.promoCode) {
      const code = input.promoCode.trim().toUpperCase();
      const p = await tx.one<{
        code: string;
        plans: string[];
        requires_annual: boolean;
        active: boolean;
        starts_on: string | null;
        ends_on: string | null;
        max_uses: number | null;
        uses: number;
      }>(
        "SELECT code, plans, requires_annual, active, starts_on::text, ends_on::text, max_uses, uses FROM platform_promotions WHERE code = $1",
        [code],
      );
      if (p === null || !p.active) return "That promotion code wasn't found or is turned off.";
      const today = new Date().toISOString().slice(0, 10);
      if ((p.starts_on && today < p.starts_on) || (p.ends_on && today > p.ends_on))
        return "That promotion isn't running today.";
      if (p.plans.length && !p.plans.includes(input.planKey)) return "That promotion isn't for this plan.";
      if (p.requires_annual && input.billing === "monthly") return "That promotion needs a 12-month commitment.";
      promo = p.code;
    }
    const limit = input.userLimitOverride ?? plan.user_limit;
    const used = await tx.one<{ n: number }>(
      "SELECT count(*)::int AS n FROM memberships WHERE tenant_id = $1 AND role <> 'crew' AND status <> 'disabled'",
      [input.tenantId],
    );
    if ((used?.n ?? 0) > limit)
      return `This company has ${used?.n} full-access users and ${plan.name} allows ${limit}. Turn people off or give them more users first.`;
    const before = await tx.one<{ promo_code: string | null; status: string; plan_key: string }>(
      "SELECT promo_code, status, plan_key FROM tenant_subscriptions WHERE tenant_id = $1 FOR UPDATE",
      [input.tenantId],
    );
    if (before === null) return "That company wasn't found.";
    if (promo && promo !== before.promo_code) {
      const took = await tx.one(
        "UPDATE platform_promotions SET uses = uses + 1 WHERE code = $1 AND (max_uses IS NULL OR uses < max_uses) RETURNING code",
        [promo],
      );
      if (took === null) return "That promotion has been used as many times as it allows.";
    }
    await tx.query(
      `UPDATE tenant_subscriptions SET plan_key = $2, status = $3, billing = $4, price_cents_override = $5,
              user_limit_override = $6, promo_code = $7, trial_ends_on = $8, commitment_ends_on = $9, grace_days = $10,
              notes = $11, past_due_since = CASE WHEN $3 = 'past_due' THEN COALESCE(past_due_since, CURRENT_DATE) END,
              updated_at = now()
        WHERE tenant_id = $1`,
      [
        input.tenantId,
        input.planKey,
        input.status,
        input.billing,
        input.priceCentsOverride,
        input.userLimitOverride,
        promo,
        input.trialEndsOn,
        input.commitmentEndsOn,
        input.graceDays,
        input.notes.trim().slice(0, 2000),
      ],
    );
    await tx.query("UPDATE tenants SET user_limit = $2 WHERE id = $1", [input.tenantId, limit]);
    await platformAudit(tx, actorUserId, "subscription.changed", input.tenantId, {
      from: { plan: before.plan_key, status: before.status },
      to: { plan: input.planKey, status: input.status, billing: input.billing, limit, promo },
    });
    return null;
  });
}

type PromoRow = {
  code: string;
  name: string;
  kind: PromoKind;
  value: number;
  months: number | null;
  requires_annual: boolean;
  plans: string[];
  starts_on: string | null;
  ends_on: string | null;
  max_uses: number | null;
  uses: number;
  terms: string;
  active: boolean;
};
export async function listPromotions(db: Database): Promise<Promotion[]> {
  const rows = await db.platform((tx) =>
    tx.query<PromoRow>(
      "SELECT code, name, kind, value, months, requires_annual, plans, starts_on::text, ends_on::text, max_uses, uses, terms, active FROM platform_promotions ORDER BY active DESC, created_at DESC",
    ),
  );
  return rows.map((r) => ({
    code: r.code,
    name: r.name,
    kind: r.kind,
    value: r.value,
    months: r.months,
    requiresAnnual: r.requires_annual,
    plans: r.plans,
    startsOn: d(r.starts_on),
    endsOn: d(r.ends_on),
    maxUses: r.max_uses,
    uses: r.uses,
    terms: r.terms,
    active: r.active,
  }));
}

/** In plain words, what a promotion does. Shown to staff and, later, to the company before it agrees. */
export function describePromotion(p: Pick<Promotion, "kind" | "value" | "months" | "requiresAnnual">): string {
  const months = p.months ? ` for ${p.months} month${p.months === 1 ? "" : "s"}` : "";
  const base =
    p.kind === "free_months"
      ? `${p.value} month${p.value === 1 ? "" : "s"} free`
      : p.kind === "percent_off"
        ? `${p.value}% off${months}`
        : p.kind === "amount_off"
          ? `$${(p.value / 100).toFixed(2)} off a month${months}`
          : p.kind === "trial_days"
            ? `${p.value}-day free trial, no card commitment`
            : "No charge (complimentary)";
  return p.requiresAnnual ? `${base}, with a 12-month commitment` : base;
}

export async function savePromotion(
  db: Database,
  input: Omit<Promotion, "uses">,
  actorUserId: string,
): Promise<string | null> {
  const code = input.code.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{2,30}$/.test(code)) return "Code: 3 to 31 letters, numbers or dashes.";
  if (!PROMO_KINDS.includes(input.kind)) return "Pick what the promotion does.";
  if (!input.name.trim()) return "Give the promotion a name.";
  if (input.terms.trim().length < 10)
    return "Write the terms the company will see (price, commitment, what happens after, how to cancel).";
  if (input.kind === "percent_off" && !(input.value >= 1 && input.value <= 100)) return "Percent off is 1 to 100.";
  if (["free_months", "trial_days", "amount_off"].includes(input.kind) && !(input.value > 0))
    return "Enter how many months, days or dollars.";
  if (input.startsOn && input.endsOn && input.startsOn > input.endsOn) return "The end date is before the start date.";
  return db.platform(async (tx) => {
    await tx.query(
      `INSERT INTO platform_promotions (code, name, kind, value, months, requires_annual, plans, starts_on, ends_on, max_uses, terms, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (code) DO UPDATE SET name = $2, kind = $3, value = $4, months = $5, requires_annual = $6, plans = $7,
         starts_on = $8, ends_on = $9, max_uses = $10, terms = $11, active = $12`,
      [
        code,
        input.name.trim().slice(0, 80),
        input.kind,
        input.value,
        input.months,
        input.requiresAnnual,
        input.plans,
        input.startsOn,
        input.endsOn,
        input.maxUses,
        input.terms.trim().slice(0, 2000),
        input.active,
      ],
    );
    await platformAudit(tx, actorUserId, "promotion.saved", null, { ...input, code });
    return null;
  });
}

export type CompanyUsage = {
  tenantId: string;
  companyName: string;
  slug: string;
  createdAt: Date;
  subscription: Subscription;
  jobs: number;
  jobsLast30: number;
  photoBytes: number;
  documentBytes: number;
  messagesLast30: number;
  lastActive: Date | null;
};

export type PlatformMetrics = {
  companies: number;
  byStatus: Record<string, number>;
  mrrCents: number;
  arrCents: number;
  usersTotal: number;
  cancelledLast30: number;
  pastDue: number;
  storageBytes: number;
  rows: CompanyUsage[];
  audit: { at: Date; action: string; actor: string | null; company: string | null; data: unknown }[];
};

/** The SaaS business at a glance. Counts and sizes only; no company's customer records. */
export async function platformMetrics(db: Database): Promise<PlatformMetrics> {
  return db.platform(async (tx) => {
    const subs = (await tx.query<SubRow>(SUB_SQL)).map(toSub);
    const usage = await tx.query<{
      id: string;
      slug: string;
      company_name: string;
      created_at: Date;
      jobs: number;
      jobs30: number;
      photo_bytes: string;
      doc_bytes: string;
      msgs30: number;
      last_active: Date | null;
    }>(
      `SELECT t.id, t.slug, s.company_name, t.created_at,
              (SELECT count(*)::int FROM jobs j WHERE j.tenant_id = t.id) AS jobs,
              (SELECT count(*)::int FROM jobs j WHERE j.tenant_id = t.id AND j.created_at > now() - interval '30 days') AS jobs30,
              (SELECT COALESCE(sum(octet_length(p.bytes) + COALESCE(octet_length(p.thumb), 0)), 0)::text FROM job_photos p WHERE p.tenant_id = t.id) AS photo_bytes,
              (SELECT COALESCE(sum(octet_length(d.pdf)), 0)::text FROM document_templates d WHERE d.tenant_id = t.id) AS doc_bytes,
              (SELECT count(*)::int FROM outbox o WHERE o.tenant_id = t.id AND o.created_at > now() - interval '30 days') AS msgs30,
              (SELECT max(se.last_seen_at) FROM sessions se WHERE se.tenant_id = t.id) AS last_active
         FROM tenants t JOIN tenant_settings s ON s.tenant_id = t.id
        WHERE t.status = 'active'
        ORDER BY t.created_at DESC`,
    );
    const rows: CompanyUsage[] = usage.flatMap((u) => {
      const sub = subs.find((x) => x.tenantId === u.id);
      return sub
        ? [
            {
              tenantId: u.id,
              companyName: u.company_name,
              slug: u.slug,
              createdAt: u.created_at,
              subscription: sub,
              jobs: u.jobs,
              jobsLast30: u.jobs30,
              photoBytes: Number(u.photo_bytes),
              documentBytes: Number(u.doc_bytes),
              messagesLast30: u.msgs30,
              lastActive: u.last_active,
            },
          ]
        : [];
    });
    const byStatus: Record<string, number> = {};
    for (const r of rows) byStatus[r.subscription.status] = (byStatus[r.subscription.status] ?? 0) + 1;
    const mrr = rows.reduce((s, r) => s + r.subscription.monthlyCents, 0);
    const cancelled = await tx.one<{ n: number }>(
      `SELECT count(DISTINCT tenant_id)::int AS n FROM platform_audit
        WHERE action = 'subscription.changed' AND data->'to'->>'status' = 'cancelled' AND at > now() - interval '30 days'`,
    );
    const audit = await tx.query<{
      at: Date;
      action: string;
      actor: string | null;
      company: string | null;
      data: unknown;
    }>(
      `SELECT a.at, a.action, u.email AS actor, s.company_name AS company, a.data
         FROM platform_audit a LEFT JOIN users u ON u.id = a.actor_user_id
         LEFT JOIN tenant_settings s ON s.tenant_id = a.tenant_id
        ORDER BY a.at DESC LIMIT 30`,
    );
    return {
      companies: rows.length,
      byStatus,
      mrrCents: mrr,
      arrCents: mrr * 12,
      usersTotal: rows.reduce((s, r) => s + r.subscription.usersUsed, 0),
      cancelledLast30: cancelled?.n ?? 0,
      pastDue: byStatus.past_due ?? 0,
      storageBytes: rows.reduce((s, r) => s + r.photoBytes + r.documentBytes, 0),
      rows,
      audit,
    };
  });
}
