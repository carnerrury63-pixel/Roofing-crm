// Online subscription billing (Stripe, faked here), the subscription agreement, and automatic account management.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  acceptTerms,
  applyStripeEvent,
  billingConfig,
  billingOverview,
  changePlan,
  formEncode,
  getSubscription,
  inviteTeamMember,
  publishTerms,
  runBillingHousekeeping,
  savePlan,
  setCancellation,
  setSubscription,
  signStripePayload,
  startCheckout,
  stripeClient,
  verifyStripeWebhook,
  type Database,
  type StripeFetch,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

/** A pretend Stripe that records every call and answers like Stripe does. */
function fakeStripe() {
  const calls: { method: string; url: string; body: string }[] = [];
  let n = 0;
  const fetchImpl: StripeFetch = async (url, init) => {
    calls.push({ method: init.method, url, body: init.body ?? "" });
    const path = url.replace("https://api.stripe.com/v1", "").split("?")[0] ?? "";
    let json: unknown = {};
    if (path === "/customers") json = { id: `cus_test${++n}` };
    else if (path === "/checkout/sessions")
      json = { id: `cs_test${++n}`, url: `https://checkout.stripe.com/c/pay/cs_test${n}` };
    else if (path === "/billing_portal/sessions") json = { url: "https://billing.stripe.com/p/session/test" };
    else if (path.startsWith("/subscriptions/"))
      json = {
        id: path.split("/")[2],
        customer: "cus_x",
        status: "active",
        items: { data: [{ id: "si_1", price: { id: "price_old" } }] },
      };
    return { status: 200, json: async () => json };
  };
  return { stripe: stripeClient("sk_test_fake", fetchImpl), calls };
}

const event = (id: string, type: string, object: Record<string, unknown>) => ({ id, type, data: { object } });
const TODAY = "2027-02-01";

describe("billing switch", () => {
  it("is off without a key, refuses live keys unless approved, and knows test mode", () => {
    expect(billingConfig({})).toMatchObject({ enabled: false });
    expect(billingConfig({ STRIPE_SECRET_KEY: "nonsense" })).toMatchObject({ enabled: false });
    expect(billingConfig({ STRIPE_SECRET_KEY: "sk_live_abc" })).toMatchObject({ enabled: false });
    expect(billingConfig({ STRIPE_SECRET_KEY: "sk_live_abc", BILLING_LIVE: "on" })).toMatchObject({
      enabled: true,
      mode: "live",
    });
    expect(billingConfig({ STRIPE_SECRET_KEY: "sk_test_abc", STRIPE_WEBHOOK_SECRET: "whsec_1" })).toMatchObject({
      enabled: true,
      mode: "test",
      webhookSecret: "whsec_1",
    });
  });

  it("encodes nested values the way Stripe expects", () => {
    expect(decodeURIComponent(formEncode({ a: 1, line_items: [{ price: "p", quantity: 1 }], m: { t: "x" } }))).toBe(
      "a=1&line_items[0][price]=p&line_items[0][quantity]=1&m[t]=x",
    );
  });
});

describe("Stripe messages are checked", () => {
  const secret = "whsec_test";
  const payload = JSON.stringify(event("evt_1", "invoice.paid", { customer: "cus_1" }));
  const now = 1_800_000_000;

  it("accepts a correctly signed, recent message", () => {
    expect(verifyStripeWebhook(payload, signStripePayload(payload, secret, now), secret, now)?.id).toBe("evt_1");
  });
  it("refuses a wrong signature, a changed body, an old message, or no signature", () => {
    expect(verifyStripeWebhook(payload, signStripePayload(payload, "whsec_other", now), secret, now)).toBeNull();
    expect(
      verifyStripeWebhook(payload.replace("cus_1", "cus_2"), signStripePayload(payload, secret, now), secret, now),
    ).toBeNull();
    expect(verifyStripeWebhook(payload, signStripePayload(payload, secret, now - 3600), secret, now)).toBeNull();
    expect(verifyStripeWebhook(payload, null, secret, now)).toBeNull();
  });
});

describe("subscription agreement", () => {
  it("must be signed with the current version, by name, and records the exact text", async () => {
    const before = await billingOverview(db, a.tenantId, TODAY);
    expect(before?.needsTerms).toBe(true);
    const sign = (over: Partial<Parameters<typeof acceptTerms>[1]> = {}) =>
      acceptTerms(db, {
        tenantId: a.tenantId,
        userId: a.ownerId,
        version: 1,
        signerName: "Pat Owner",
        signerTitle: "Owner",
        agreed: true,
        ip: "203.0.113.5",
        userAgent: "test",
        ...over,
      });
    expect(await sign({ agreed: false })).toMatch(/agree/);
    expect(await sign({ signerName: " " })).toMatch(/name/);
    expect(await sign({ version: 2 })).toMatch(/updated/);
    expect(await sign()).toBeNull();
    const after = await billingOverview(db, a.tenantId, TODAY);
    expect(after).toMatchObject({ needsTerms: false, accepted: { version: 1, signerName: "Pat Owner" } });
    const row = await db.platform((tx) =>
      tx.one<{ body_sha256: string }>("SELECT body_sha256 FROM terms_acceptances WHERE tenant_id = $1", [a.tenantId]),
    );
    expect(row?.body_sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("starting a subscription", () => {
  it("needs the agreement, a plan sold online, and no more users than the plan allows", async () => {
    const { stripe } = fakeStripe();
    const go = (tenantId: string, planKey = "professional") =>
      startCheckout(db, stripe, {
        tenantId,
        userId: a.ownerId,
        planKey,
        email: "pat@example.test",
        appUrl: "https://app.test",
        today: TODAY,
      });
    expect(await go(b.tenantId)).toEqual({ error: "Read and sign the subscription agreement first." });
    expect(await go(a.tenantId)).toMatchObject({ error: expect.stringMatching(/isn't available online/) });
  });

  it("sends the owner to Stripe's page with the right plan, card and bank options, and makes the customer once", async () => {
    for (const [key, name, cents, users, price] of [
      ["professional", "Professional", 29900, 15, "price_prof123456"],
      ["growth", "Growth", 49900, 30, "price_grow123456"],
    ] as const) {
      expect(
        await savePlan(
          db,
          {
            key,
            name,
            monthlyCents: cents,
            annualCents: null,
            userLimit: users,
            support: "x",
            customPrice: false,
            active: true,
            stripePriceMonthly: price,
          },
          a.ownerId,
        ),
      ).toBeNull();
    }
    const { stripe, calls } = fakeStripe();
    const r = await startCheckout(db, stripe, {
      tenantId: a.tenantId,
      userId: a.ownerId,
      planKey: "professional",
      email: "pat@example.test",
      appUrl: "https://app.test",
      today: TODAY,
    });
    expect(r).toMatchObject({ url: expect.stringMatching(/^https:\/\/checkout\.stripe\.com\//) });
    const checkout = decodeURIComponent(calls.find((c) => c.url.endsWith("/checkout/sessions"))?.body ?? "");
    expect(checkout).toContain("line_items[0][price]=price_prof123456");
    expect(checkout).toContain("payment_method_types[0]=card");
    expect(checkout).toContain("payment_method_types[1]=us_bank_account");
    expect(checkout).toContain(`metadata[tenant_id]=${a.tenantId}`);
    expect(calls.filter((c) => c.url.endsWith("/customers"))).toHaveLength(1);
    // A second try reuses the saved customer.
    await startCheckout(db, stripe, {
      tenantId: a.tenantId,
      userId: a.ownerId,
      planKey: "professional",
      email: null,
      appUrl: "https://app.test",
      today: TODAY,
    });
    expect(calls.filter((c) => c.url.endsWith("/customers"))).toHaveLength(1);
  });

  it("refuses a plan smaller than the users the company already has", async () => {
    await savePlan(
      db,
      {
        key: "tiny",
        name: "Tiny",
        monthlyCents: 100,
        annualCents: null,
        userLimit: 1,
        support: "x",
        customPrice: false,
        active: true,
        stripePriceMonthly: "price_tiny123456",
      },
      a.ownerId,
    );
    await inviteTeamMember(db, {
      tenantId: a.tenantId,
      name: "Second Person",
      email: "second@a.example.test",
      phone: "",
      title: "",
      role: "sales",
      divisions: ["roofing"],
      invitedBy: a.ownerId,
    });
    const { stripe } = fakeStripe();
    const r = await startCheckout(db, stripe, {
      tenantId: a.tenantId,
      userId: a.ownerId,
      planKey: "tiny",
      email: null,
      appUrl: "https://app.test",
      today: TODAY,
    });
    expect(r).toMatchObject({ error: expect.stringMatching(/Tiny allows 1/) });
  });
});

describe("what Stripe tells us keeps the account in step", () => {
  const sub = (status: string, price = "price_prof123456", extra: Record<string, unknown> = {}) => ({
    id: "sub_A",
    customer: "",
    status,
    current_period_end: Date.parse("2027-03-01T00:00:00Z") / 1000,
    items: { data: [{ id: "si_1", price: { id: price } }] },
    metadata: { tenant_id: "" },
    ...extra,
  });
  let customer = "";

  it("a new subscription makes the account active on its plan", async () => {
    customer =
      (
        await db.platform((tx) =>
          tx.one<{ c: string }>("SELECT stripe_customer_id AS c FROM tenant_subscriptions WHERE tenant_id = $1", [
            a.tenantId,
          ]),
        )
      )?.c ?? "";
    expect(customer).toMatch(/^cus_/);
    const r = await applyStripeEvent(
      db,
      event("evt_s1", "customer.subscription.created", { ...sub("active"), customer }),
    );
    expect(r).toBe("applied");
    const s = await getSubscription(db, a.tenantId);
    expect(s).toMatchObject({
      status: "active",
      planKey: "professional",
      currentPeriodEnd: "2027-03-01",
      userLimit: 15,
    });
    expect(
      await applyStripeEvent(db, event("evt_s1", "customer.subscription.created", { ...sub("active"), customer })),
    ).toBe("duplicate");
  });

  it("ignores messages that don't match a company, or name a company whose customer is someone else", async () => {
    expect(await applyStripeEvent(db, event("evt_x1", "invoice.paid", { customer: "cus_nobody" }))).toBe("ignored");
    await db.platform((tx) =>
      tx.query("UPDATE tenant_subscriptions SET stripe_customer_id = 'cus_b_real' WHERE tenant_id = $1", [b.tenantId]),
    );
    expect(
      await applyStripeEvent(
        db,
        event("evt_x2", "invoice.payment_failed", { customer: "cus_imposter", metadata: { tenant_id: b.tenantId } }),
      ),
    ).toBe("ignored");
    expect((await getSubscription(db, b.tenantId))?.status).not.toBe("past_due");
  });

  it("a failed payment starts the grace period; full access continues until it ends, then read-only", async () => {
    await db.platform((tx) =>
      tx.query("UPDATE tenant_subscriptions SET grace_days = 14 WHERE tenant_id = $1", [a.tenantId]),
    );
    expect(await applyStripeEvent(db, event("evt_f1", "invoice.payment_failed", { customer }))).toBe("applied");
    const s = await getSubscription(db, a.tenantId);
    expect(s?.status).toBe("past_due");
    const since = s?.pastDueSince as string;
    const day = (n: number) => new Date(Date.parse(`${since}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    expect((await billingOverview(db, a.tenantId, day(10)))?.graceDaysLeft).toBe(4);
    expect((await runBillingHousekeeping(db, day(14))).restricted).not.toContain(a.tenantId);
    expect((await runBillingHousekeeping(db, day(15))).restricted).toContain(a.tenantId);
    expect((await getSubscription(db, a.tenantId))?.status).toBe("restricted");
    expect((await billingOverview(db, a.tenantId, day(15)))?.readOnly).toBe(true);
  });

  it("paying gives full access back", async () => {
    expect(await applyStripeEvent(db, event("evt_p1", "invoice.paid", { customer }))).toBe("applied");
    expect(await getSubscription(db, a.tenantId)).toMatchObject({ status: "active", pastDueSince: null });
  });

  it("a plan change in Stripe moves the plan and user limit; cancelling makes it read-only at the end", async () => {
    await applyStripeEvent(
      db,
      event("evt_u1", "customer.subscription.updated", { ...sub("active", "price_grow123456"), customer }),
    );
    expect(await getSubscription(db, a.tenantId)).toMatchObject({ planKey: "growth", userLimit: 30 });
    const limit = await db.platform((tx) =>
      tx.one<{ user_limit: number }>("SELECT user_limit FROM tenants WHERE id = $1", [a.tenantId]),
    );
    expect(limit?.user_limit).toBe(30);
    await applyStripeEvent(
      db,
      event("evt_u2", "customer.subscription.updated", {
        ...sub("active", "price_grow123456", { cancel_at_period_end: true }),
        customer,
      }),
    );
    expect((await billingOverview(db, a.tenantId, TODAY))?.cancelAtPeriodEnd).toBe(true);
    await applyStripeEvent(
      db,
      event("evt_d1", "customer.subscription.deleted", { ...sub("canceled", "price_grow123456"), customer }),
    );
    expect((await billingOverview(db, a.tenantId, TODAY))?.readOnly).toBe(true);
  });
});

describe("owner's plan changes and cancelling", () => {
  it("changes plan through Stripe, refuses too-small plans and cancelling inside a commitment", async () => {
    await applyStripeEvent(
      db,
      event("evt_r1", "customer.subscription.updated", {
        id: "sub_A",
        customer: (
          await db.platform((tx) =>
            tx.one<{ c: string }>("SELECT stripe_customer_id AS c FROM tenant_subscriptions WHERE tenant_id = $1", [
              a.tenantId,
            ]),
          )
        )?.c,
        status: "active",
        items: { data: [{ id: "si_1", price: { id: "price_prof123456" } }] },
      }),
    );
    const { stripe, calls } = fakeStripe();
    expect(await changePlan(db, stripe, { tenantId: a.tenantId, userId: a.ownerId, planKey: "tiny" })).toMatch(
      /allows 1/,
    );
    expect(await changePlan(db, stripe, { tenantId: a.tenantId, userId: a.ownerId, planKey: "growth" })).toBeNull();
    expect(decodeURIComponent(calls.at(-1)?.body ?? "")).toContain("items[0][price]=price_grow123456");
    expect((await getSubscription(db, a.tenantId))?.planKey).toBe("growth");

    await db.platform((tx) =>
      tx.query("UPDATE tenant_subscriptions SET commitment_ends_on = '2027-12-31' WHERE tenant_id = $1", [a.tenantId]),
    );
    expect(
      await setCancellation(db, stripe, { tenantId: a.tenantId, userId: a.ownerId, cancel: true, today: TODAY }),
    ).toMatch(/commitment/);
    await db.platform((tx) =>
      tx.query("UPDATE tenant_subscriptions SET commitment_ends_on = NULL WHERE tenant_id = $1", [a.tenantId]),
    );
    expect(
      await setCancellation(db, stripe, { tenantId: a.tenantId, userId: a.ownerId, cancel: true, today: TODAY }),
    ).toBeNull();
    expect(decodeURIComponent(calls.at(-1)?.body ?? "")).toContain("cancel_at_period_end=true");
  });

  it("a new agreement version must be signed before the next plan change", async () => {
    expect(await publishTerms(db, { title: "Agreement v2", body: "Updated terms. ".repeat(10) }, a.ownerId)).toBeNull();
    const { stripe } = fakeStripe();
    expect(await changePlan(db, stripe, { tenantId: a.tenantId, userId: a.ownerId, planKey: "professional" })).toMatch(
      /updated subscription agreement/,
    );
    expect((await billingOverview(db, a.tenantId, TODAY))?.needsTerms).toBe(true);
  });
});

describe("trials and accounts nobody pays for", () => {
  it("a trial that ends with no payment starts the grace period; beta and complimentary are never touched", async () => {
    const ok = await setSubscription(
      db,
      {
        tenantId: b.tenantId,
        planKey: "professional",
        status: "trial",
        billing: "monthly",
        priceCentsOverride: null,
        userLimitOverride: null,
        promoCode: null,
        trialEndsOn: "2027-01-15",
        commitmentEndsOn: null,
        graceDays: 7,
        notes: "",
      },
      a.ownerId,
    );
    expect(ok).toBeNull();
    await db.platform((tx) =>
      tx.query("UPDATE tenant_subscriptions SET stripe_subscription_id = NULL WHERE tenant_id = $1", [b.tenantId]),
    );
    const r = await runBillingHousekeeping(db, "2027-01-20");
    expect(r.trialsEnded).toContain(b.tenantId);
    expect(await getSubscription(db, b.tenantId)).toMatchObject({ status: "past_due", pastDueSince: "2027-01-15" });
    expect((await runBillingHousekeeping(db, "2027-01-23")).restricted).toContain(b.tenantId);

    const untouched = await db.platform((tx) =>
      tx.query<{ status: string }>("SELECT status FROM tenant_subscriptions WHERE status IN ('beta', 'complimentary')"),
    );
    await runBillingHousekeeping(db, "2030-01-01");
    const still = await db.platform((tx) =>
      tx.query<{ status: string }>("SELECT status FROM tenant_subscriptions WHERE status IN ('beta', 'complimentary')"),
    );
    expect(still.length).toBe(untouched.length);
  });
});
