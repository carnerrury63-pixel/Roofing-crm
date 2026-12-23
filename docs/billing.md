# Subscription billing, agreement and automatic account management (Dec 23, 2026)

RooferPrime charges roofing companies monthly through Stripe. Stripe keeps the card or bank account (ACH) and
does the charging; the app only ever sends people to Stripe's own pages, so no card or bank numbers touch
RooferPrime. Dad's Generations site has no billing (single-company site).

## What a company owner sees (Settings → Billing, owners only)

- Plan, status, full-access users used of the limit, trial end, next charge or end date, commitment.
- **Subscription agreement**: read, type full name and title, tick "I agree". Stored with version, who, when,
  IP, browser and a fingerprint of the exact text. Needed before the first subscription, and again before the
  next plan change after a new version is published.
- **Pick a plan** → Stripe Checkout (card or bank account). A free trial still running carries over as Stripe
  trial days.
- **Change plan** → Stripe changes the price and prorates. Refused if the company has more users than the new
  plan allows.
- **Card, bank account and receipts** → Stripe's billing portal.
- **Cancel at the end of this month** (or undo). Refused while a commitment term is running.

## What runs by itself

- Stripe's messages (`/api/billing/webhook`, signed; repeats ignored) keep status, plan, user limit, next charge
  and cancellation in step: trialing → trial, active → active, past_due → payment late, unpaid → read-only,
  canceled → cancelled (read-only). A payment received clears a late status.
- Daily job (`/api/cron/billing`, needs `CRON_SECRET`):
  - a trial that ended with no payment set up → payment late (grace period starts on the trial end date);
  - payment late longer than the grace period (14 days by default, per company) → read-only.
  - Beta and complimentary accounts are never touched.
- **Late payment**: a notice on every page; everything keeps working; Billing shows the days left.
- **Read-only**: every person can still open and export everything, but every change (51 office routes) is
  refused and sent to Billing; the owner can always reach Billing to pay. Crews can still finish jobs already
  underway. Platform staff are never locked out. Paying gives full access back immediately.

## Platform admin

- Plans tab: each plan's Stripe monthly price id (empty = not sold online).
- Agreement tab: current text, publish a new version (old versions never change), who signed which version.
- Overview says honestly whether billing is off, in test mode, or live.

## Safety switches

- No `STRIPE_SECRET_KEY` → billing off; pages say so; nobody is charged.
- A live key (`sk_live_`) is refused unless `BILLING_LIVE=on` is also set, so real charges need a deliberate
  second step.
- The webhook only accepts messages signed with `STRIPE_WEBHOOK_SECRET`, at most 5 minutes old.

## To turn it on in test mode (free, no real money)

1. Make a free Stripe account; stay in **Test mode**.
2. Products: create Professional $299/mo, Growth $499/mo, Enterprise $799/mo (recurring monthly). Copy each
   price id (`price_…`) into Admin → Plans.
3. Developers → API keys: copy the secret key (`sk_test_…`) into Vercel as `STRIPE_SECRET_KEY`.
4. Developers → Webhooks: add `https://<site>/api/billing/webhook` with events `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.paid`, `invoice.payment_failed`. Copy the signing secret (`whsec_…`) into Vercel as
   `STRIPE_WEBHOOK_SECRET`.
5. Settings → Billing → Customer portal: turn on payment-method updates, invoices and cancellation. Bank
   payments: turn on "ACH Direct Debit" under Payment methods.
6. Redeploy. Try it with Stripe's test card 4242 4242 4242 4242.

Going live later = a live key plus `BILLING_LIVE=on`, after the owner approves and a lawyer has reviewed the
agreement (the starter text says so at the top).

## Database

`0049_billing.sql`: subscription columns (Stripe price, cancel at period end, last paid / failed, billing
email), `billing_events` (each Stripe message once), `platform_terms` (agreement versions, starter draft as
version 1), `terms_acceptances`. All platform-only (no company can read them directly).

## Tests

- `packages/db/test/billing.test.ts` (16): switch and live-key guard, Stripe encoding, webhook signatures
  (wrong, changed, old, missing), agreement rules, checkout (agreement first, price needed, too many users,
  card + bank, customer made once), Stripe messages (active, duplicates ignored, wrong company ignored, failed
  payment → grace → read-only, paid → back, plan change moves user limit, cancel → read-only), owner plan
  change and cancel rules, new agreement version, trials ending, beta/complimentary untouched.
- `tools/pressure-test/billing-sim.mjs` (19 checks, end to end on the test copy): agreement, forged messages
  refused, late notice, daily job secret, read-only on pages and changes (forms and scripts), Billing still
  open, salespeople blocked, paying restores access.
- Security suite 753/753 (92 routes), role audit 0 problems, 2,600 consecutive randomized runs, 0 server errors.
