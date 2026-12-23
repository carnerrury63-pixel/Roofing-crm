import { NextResponse } from "next/server";
import { applyStripeEvent, billingConfig, verifyStripeWebhook } from "@reroof/db";
import { db } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 * Stripe's messages about payments and subscriptions. Only messages signed with the webhook secret from the
 * hosting settings are accepted; anything else is refused. Each message is applied once.
 */
export async function POST(request: Request) {
  const config = billingConfig(process.env);
  if (!config.enabled || !config.webhookSecret) return new NextResponse("Not set up", { status: 503 });
  const payload = await request.text();
  if (payload.length > 1_000_000) return new NextResponse("Too large", { status: 413 });
  const event = verifyStripeWebhook(
    payload,
    request.headers.get("stripe-signature"),
    config.webhookSecret,
    Math.floor(Date.now() / 1000),
  );
  if (event === null) return new NextResponse("Bad signature", { status: 400 });
  const result = await applyStripeEvent(db(), event);
  return NextResponse.json({ received: true, result });
}
