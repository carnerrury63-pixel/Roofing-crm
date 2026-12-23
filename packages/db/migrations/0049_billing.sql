-- 0049: online subscription billing (Stripe) and the RooferPrime subscription agreement.
-- Platform-level like 0036: no grants to app_user, so no company can read or change any of it directly.

-- Which Stripe price a plan sells at (set by platform staff from their Stripe account; empty = not sold online).
-- platform_plans already has stripe_price_monthly / stripe_price_annual.

ALTER TABLE tenant_subscriptions
  ADD COLUMN stripe_price_id text,
  ADD COLUMN cancel_at_period_end boolean NOT NULL DEFAULT false,
  ADD COLUMN last_payment_failed_at timestamptz,
  ADD COLUMN last_paid_at timestamptz,
  ADD COLUMN billing_email text CHECK (billing_email IS NULL OR length(billing_email) <= 200);

-- Every message Stripe sends, once. A repeat delivery of the same event changes nothing.
CREATE TABLE billing_events (
  id          text PRIMARY KEY CHECK (length(id) <= 100),
  type        text NOT NULL CHECK (length(type) <= 100),
  tenant_id   uuid REFERENCES tenants (id),
  note        text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_events_tenant ON billing_events (tenant_id, received_at DESC);

-- The subscription agreement between RooferPrime and each roofing company. Versions are never edited once
-- published; a new version is a new row, and companies accept it before their next plan change.
CREATE TABLE platform_terms (
  version      integer PRIMARY KEY CHECK (version >= 1),
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body         text NOT NULL CHECK (length(body) BETWEEN 50 AND 100000),
  published_at timestamptz NOT NULL DEFAULT now(),
  published_by uuid REFERENCES users (id)
);

-- Who accepted which version for which company, with the exact text they saw (by fingerprint).
CREATE TABLE terms_acceptances (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    uuid NOT NULL REFERENCES tenants (id),
  version      integer NOT NULL REFERENCES platform_terms (version),
  user_id      uuid NOT NULL REFERENCES users (id),
  signer_name  text NOT NULL CHECK (length(signer_name) BETWEEN 2 AND 120),
  signer_title text NOT NULL DEFAULT '' CHECK (length(signer_title) <= 120),
  body_sha256  text NOT NULL CHECK (body_sha256 ~ '^[0-9a-f]{64}$'),
  ip           text CHECK (ip IS NULL OR length(ip) <= 100),
  user_agent   text CHECK (user_agent IS NULL OR length(user_agent) <= 400),
  accepted_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, version)
);

INSERT INTO platform_terms (version, title, body) VALUES (1, 'RooferPrime Subscription Agreement (starter draft)',
'STARTER DRAFT — have a lawyer review before charging real customers.

1. The service. RooferPrime provides roofing business software ("the Service") to the company named on this account ("the Company") on the plan the Company picks. Every plan includes the full roofing platform; plans differ by the number of full-access users and the support level. Crew, subcontractor and homeowner logins are not counted.

2. Billing. The plan price is charged in advance each month (or year, if chosen) to the payment method on file, until cancelled. Prices are shown before checkout. Taxes may apply. A changed plan is prorated. Promotions apply only as described in their own terms.

3. Failed payments. If a payment fails, the Company keeps full access during a grace period (14 days unless agreed otherwise) while payment is retried. After the grace period the account becomes read-only: the Company can still see and export its data, but can''t add or change records, until the balance is paid.

4. Cancellation. The Company can cancel at any time from Billing. Access continues to the end of the period already paid, then the account becomes read-only. Paid periods are not refunded unless required by law or agreed in writing. A commitment term, if one was agreed, still applies.

5. Users. The Company may not have more full-access users than its plan allows. Turning a person off frees their seat.

6. Company data. The Company owns its data, including customer, job and price information. RooferPrime uses it only to provide the Service, keeps each company''s data separate from every other company''s, and does not sell it. The Company can export its data while the account is open and for 90 days after it closes. The Company is responsible for having the right to store the customer information it enters.

7. Acceptable use. No unlawful use, no attempts to reach other companies'' data, no reselling the Service, and no messages to people who haven''t agreed to receive them.

8. Availability and changes. RooferPrime works to keep the Service available and secure but does not promise it will be uninterrupted. Features may change; a change that takes away a paid-for core feature will be announced at least 30 days ahead. Changes to this agreement are published as a new version and accepted before the next plan change; continuing to use the Service after 30 days'' notice also accepts it.

9. Limits. The Service is provided as is. To the extent the law allows, RooferPrime''s total liability is limited to the fees the Company paid in the 12 months before the claim, and neither side is liable for indirect or lost-profit damages.

10. Payment processing. Card and bank payments are handled by Stripe. RooferPrime never sees or stores full card or bank account numbers.');

REVOKE ALL ON billing_events, platform_terms, terms_acceptances FROM PUBLIC;
