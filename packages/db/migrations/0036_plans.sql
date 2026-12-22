-- 0036: subscription plans, each company's subscription, promotions, and a platform audit trail.
-- Platform-level tables: no company can read them (no grants to app_user). Only platform staff, through
-- the owner role, see and change them. tenants.user_limit stays the one number the seat rule enforces.

CREATE TABLE platform_plans (
  key            text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  monthly_cents  integer CHECK (monthly_cents IS NULL OR monthly_cents >= 0),
  annual_cents   integer CHECK (annual_cents IS NULL OR annual_cents >= 0),
  user_limit     integer NOT NULL CHECK (user_limit BETWEEN 1 AND 5000),
  support        text NOT NULL DEFAULT '' CHECK (length(support) <= 300),
  custom_price   boolean NOT NULL DEFAULT false,
  active         boolean NOT NULL DEFAULT true,
  sort           integer NOT NULL DEFAULT 0,
  stripe_price_monthly text,
  stripe_price_annual  text,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_plans (key, name, monthly_cents, user_limit, support, custom_price, sort) VALUES
  ('professional', 'Professional', 29900, 15, 'Email support, self-guided onboarding', false, 1),
  ('growth',       'Growth',       49900, 30, 'Priority support, onboarding call', false, 2),
  ('enterprise',   'Enterprise',   79900, 60, 'Priority support, guided onboarding and data move', false, 3),
  ('corporate',    'Corporate',    NULL,  100, 'Dedicated contact, custom onboarding', true, 4);

CREATE TABLE platform_promotions (
  code            text PRIMARY KEY CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{2,30}$'),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind            text NOT NULL CHECK (kind IN ('free_months', 'percent_off', 'amount_off', 'trial_days', 'complimentary')),
  value           integer NOT NULL DEFAULT 0 CHECK (value >= 0),
  -- For percent/amount off: how many months it lasts (NULL = for as long as the subscription runs).
  months          integer CHECK (months IS NULL OR months BETWEEN 1 AND 120),
  requires_annual boolean NOT NULL DEFAULT false,
  plans           text[] NOT NULL DEFAULT '{}',
  starts_on       date,
  ends_on         date,
  max_uses        integer CHECK (max_uses IS NULL OR max_uses > 0),
  uses            integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
  terms           text NOT NULL CHECK (length(terms) BETWEEN 10 AND 2000),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'percent_off' OR value BETWEEN 1 AND 100),
  CHECK (max_uses IS NULL OR uses <= max_uses)
);

CREATE TABLE tenant_subscriptions (
  tenant_id            uuid PRIMARY KEY REFERENCES tenants (id),
  plan_key             text NOT NULL REFERENCES platform_plans (key),
  status               text NOT NULL CHECK (status IN ('beta', 'trial', 'active', 'past_due', 'restricted', 'cancelled', 'complimentary')),
  billing              text NOT NULL DEFAULT 'monthly' CHECK (billing IN ('monthly', 'annual_upfront', 'annual_monthly')),
  -- Corporate or negotiated deals; NULL = the plan's price and users.
  price_cents_override integer CHECK (price_cents_override IS NULL OR price_cents_override >= 0),
  user_limit_override  integer CHECK (user_limit_override IS NULL OR user_limit_override BETWEEN 1 AND 5000),
  promo_code           text REFERENCES platform_promotions (code),
  trial_ends_on        date,
  commitment_ends_on   date,
  current_period_end   date,
  grace_days           integer NOT NULL DEFAULT 14 CHECK (grace_days BETWEEN 0 AND 90),
  past_due_since       date,
  cancel_requested_on  date,
  stripe_customer_id   text,
  stripe_subscription_id text,
  notes                text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
-- Every company that exists today is a beta account on Professional, keeping its current user limit.
-- Nobody becomes a paying subscription without a platform admin doing it on purpose.
INSERT INTO tenant_subscriptions (tenant_id, plan_key, status, user_limit_override, notes)
SELECT id, 'professional', CASE WHEN is_demo THEN 'complimentary' ELSE 'beta' END,
       CASE WHEN user_limit <> 15 THEN user_limit END,
       'Existing account when plans were added (Dec 2026); kept its user limit.'
  FROM tenants;

CREATE TABLE platform_audit (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid REFERENCES users (id),
  action        text NOT NULL,
  tenant_id     uuid REFERENCES tenants (id),
  data          jsonb NOT NULL DEFAULT '{}'::jsonb,
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX platform_audit_at ON platform_audit (at DESC);

-- No grants to app_user: companies can't read or change any of this.
REVOKE ALL ON platform_plans, platform_promotions, tenant_subscriptions, platform_audit FROM PUBLIC;
