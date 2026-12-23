// A small Stripe client for subscription billing. No Stripe package: plain HTTPS calls to Stripe's API with the
// secret key from the hosting settings. `fetch` is passed in so tests never reach Stripe.
// Card and bank details are only ever typed into Stripe's own pages (Checkout and the billing portal).
import { createHmac, timingSafeEqual } from "node:crypto";

export type BillingConfig =
  | { enabled: true; mode: "test" | "live"; secretKey: string; webhookSecret: string | null }
  | { enabled: false; reason: string };

/**
 * Billing is on only with a Stripe secret key. Live keys (real charges) are refused unless the owner has also
 * turned on BILLING_LIVE=on, so a pasted live key can't start charging people by accident.
 */
export function billingConfig(env: Record<string, string | undefined>): BillingConfig {
  const key = env.STRIPE_SECRET_KEY?.trim();
  if (!key) return { enabled: false, reason: "Online billing isn't connected yet." };
  const mode =
    key.startsWith("sk_live_") || key.startsWith("rk_live_")
      ? "live"
      : key.startsWith("sk_test_") || key.startsWith("rk_test_")
        ? "test"
        : null;
  if (mode === null)
    return { enabled: false, reason: "The Stripe key in the hosting settings isn't a Stripe secret key." };
  if (mode === "live" && env.BILLING_LIVE !== "on")
    return {
      enabled: false,
      reason: "A live Stripe key is set, but live billing hasn't been approved (BILLING_LIVE).",
    };
  return { enabled: true, mode, secretKey: key, webhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || null };
}

export type StripeFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string | undefined },
) => Promise<{
  status: number;
  json: () => Promise<unknown>;
}>;

export class StripeError extends Error {}

/** Stripe's form encoding: nested keys as a[b][0]=c. */
export function formEncode(data: Record<string, unknown>, prefix = ""): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object")
          parts.push(formEncode(item as Record<string, unknown>, `${key}[${i}]`));
        else parts.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === "object") {
      parts.push(formEncode(v as Record<string, unknown>, key));
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.filter(Boolean).join("&");
}

export type Stripe = ReturnType<typeof stripeClient>;

export function stripeClient(secretKey: string, fetchImpl: StripeFetch = fetch as unknown as StripeFetch) {
  async function call<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    data?: Record<string, unknown>,
    idem?: string,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2024-06-20",
    };
    if (idem) headers["Idempotency-Key"] = idem;
    const body = data ? formEncode(data) : undefined;
    const url = `https://api.stripe.com/v1${path}${method === "GET" && body ? `?${body}` : ""}`;
    const res = await fetchImpl(url, { method, headers, body: method === "GET" ? undefined : body });
    const json = (await res.json()) as { error?: { message?: string } } & T;
    if (res.status >= 400) throw new StripeError(json.error?.message ?? `Stripe answered ${res.status}`);
    return json;
  }
  return {
    createCustomer: (p: { name: string; email: string | null; tenantId: string }) =>
      call<{ id: string }>(
        "POST",
        "/customers",
        { name: p.name, email: p.email ?? undefined, metadata: { tenant_id: p.tenantId } },
        `customer-${p.tenantId}`,
      ),
    createCheckout: (p: {
      customer: string;
      price: string;
      tenantId: string;
      planKey: string;
      successUrl: string;
      cancelUrl: string;
      trialDays?: number;
      coupon?: string;
    }) =>
      call<{ id: string; url: string }>("POST", "/checkout/sessions", {
        mode: "subscription",
        customer: p.customer,
        client_reference_id: p.tenantId,
        line_items: [{ price: p.price, quantity: 1 }],
        payment_method_types: ["card", "us_bank_account"],
        success_url: p.successUrl,
        cancel_url: p.cancelUrl,
        allow_promotion_codes: p.coupon ? undefined : "true",
        discounts: p.coupon ? [{ coupon: p.coupon }] : undefined,
        metadata: { tenant_id: p.tenantId, plan_key: p.planKey },
        subscription_data: {
          metadata: { tenant_id: p.tenantId, plan_key: p.planKey },
          trial_period_days: p.trialDays && p.trialDays > 0 ? p.trialDays : undefined,
        },
      }),
    createPortal: (p: { customer: string; returnUrl: string }) =>
      call<{ url: string }>("POST", "/billing_portal/sessions", { customer: p.customer, return_url: p.returnUrl }),
    getSubscription: (id: string) => call<StripeSubscription>("GET", `/subscriptions/${encodeURIComponent(id)}`),
    changePrice: async (subscriptionId: string, price: string, planKey: string) => {
      const sub = await call<StripeSubscription>("GET", `/subscriptions/${encodeURIComponent(subscriptionId)}`);
      const item = sub.items?.data?.[0]?.id;
      if (!item) throw new StripeError("That subscription has no plan on it.");
      return call<StripeSubscription>("POST", `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        items: [{ id: item, price }],
        proration_behavior: "create_prorations",
        metadata: { plan_key: planKey },
      });
    },
    setCancelAtPeriodEnd: (subscriptionId: string, cancel: boolean) =>
      call<StripeSubscription>("POST", `/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        cancel_at_period_end: cancel ? "true" : "false",
      }),
  };
}

export type StripeSubscription = {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  trial_end?: number | null;
  metadata?: Record<string, string>;
  items?: { data?: { id: string; price?: { id: string } }[] };
};

/**
 * Checks that a webhook message really came from Stripe (Stripe-Signature header: t=…,v1=…), and isn't an old
 * one replayed. Returns the parsed event, or null.
 */
export function verifyStripeWebhook(
  payload: string,
  header: string | null,
  secret: string,
  nowSeconds: number,
  toleranceSeconds = 300,
): { id: string; type: string; data: { object: Record<string, unknown> } } | null {
  if (!header) return null;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v ?? "");
  if (!Number.isFinite(t) || sigs.length === 0) return null;
  if (Math.abs(nowSeconds - t) > toleranceSeconds) return null;
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex"));
  const ok = sigs.some((s) => {
    const got = Buffer.from(s);
    return got.length === want.length && timingSafeEqual(got, want);
  });
  if (!ok) return null;
  try {
    const e = JSON.parse(payload) as { id?: unknown; type?: unknown; data?: { object?: unknown } };
    if (
      typeof e.id !== "string" ||
      typeof e.type !== "string" ||
      typeof e.data?.object !== "object" ||
      e.data.object === null
    )
      return null;
    return e as { id: string; type: string; data: { object: Record<string, unknown> } };
  } catch {
    return null;
  }
}

/** For tests and tools: the header Stripe would send for this payload. */
export function signStripePayload(payload: string, secret: string, t: number): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
}
