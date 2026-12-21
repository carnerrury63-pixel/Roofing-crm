-- 0001: tenants, users, memberships, settings, audit log, API keys, job numbers.
--
-- Isolation model
--   * The app connects as the database owner, but every tenant request runs inside
--     a transaction that does SET LOCAL ROLE app_user and sets app.tenant_id.
--   * app_user has no BYPASSRLS. Every tenant table has ROW LEVEL SECURITY forced on,
--     with policies that compare tenant_id to app.current_tenant().
--   * If app.tenant_id is not set, app.current_tenant() is NULL and every policy
--     matches nothing: a missing tenant can never mean "all tenants".

CREATE SCHEMA IF NOT EXISTS app;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

-- The owner must be able to SET ROLE app_user.
DO $$
BEGIN
  EXECUTE format('GRANT app_user TO %I', current_user);
END
$$;

GRANT USAGE ON SCHEMA app TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;

CREATE OR REPLACE FUNCTION app.current_tenant() RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;

GRANT EXECUTE ON FUNCTION app.current_tenant() TO app_user;

-- ---------------------------------------------------------------------------
-- Platform level (no app_user access)
-- ---------------------------------------------------------------------------

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$'),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  plan        text NOT NULL DEFAULT 'standard',
  user_limit  integer NOT NULL DEFAULT 25 CHECK (user_limit > 0),
  is_demo     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Global identity. A person can belong to more than one tenant.
CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL CHECK (email = lower(email) AND position('@' IN email) > 1),
  name           text NOT NULL,
  password_hash  text,
  is_platform_admin boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (email);

-- ---------------------------------------------------------------------------
-- Tenant level
-- ---------------------------------------------------------------------------

CREATE TABLE memberships (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  user_id     uuid NOT NULL REFERENCES users (id),
  role        text NOT NULL CHECK (role IN ('owner', 'manager', 'sales', 'production', 'office', 'crew')),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited', 'disabled')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX memberships_user_idx ON memberships (user_id);

CREATE TABLE tenant_settings (
  tenant_id        uuid PRIMARY KEY DEFAULT app.current_tenant() REFERENCES tenants (id),
  company_name     text NOT NULL DEFAULT 'Your Roofing Company',
  tagline          text NOT NULL DEFAULT '',
  logo_path        text,
  primary_color    text NOT NULL DEFAULT '#2563EB' CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  secondary_color  text NOT NULL DEFAULT '#1E293B' CHECK (secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  time_zone        text NOT NULL DEFAULT 'America/Chicago',
  is_sample        boolean NOT NULL DEFAULT true,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  actor_user_id  uuid REFERENCES users (id),
  action         text NOT NULL,
  entity         text NOT NULL,
  entity_id      text,
  data           jsonb NOT NULL DEFAULT '{}'::jsonb,
  at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_tenant_at_idx ON audit_log (tenant_id, at DESC);

CREATE TABLE api_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  name        text NOT NULL,
  prefix      text NOT NULL UNIQUE,
  key_hash    text NOT NULL,
  scopes      text[] NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);
CREATE INDEX api_keys_tenant_idx ON api_keys (tenant_id);

CREATE TABLE tenant_counters (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  name        text NOT NULL,
  next_value  bigint NOT NULL,
  PRIMARY KEY (tenant_id, name)
);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships', 'tenant_settings', 'audit_log', 'api_keys', 'tenant_counters']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO app_user
         USING (tenant_id = app.current_tenant())
         WITH CHECK (tenant_id = app.current_tenant())', t);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON memberships, tenant_settings, api_keys TO app_user;
GRANT SELECT, INSERT, UPDATE ON tenant_counters TO app_user;
-- The audit log is append-only for the app.
GRANT SELECT, INSERT ON audit_log TO app_user;

-- Users are global, so app_user sees only people who belong to the current tenant,
-- and only their non-secret columns. Password hashes are read by the owner-level
-- login path, never by tenant queries.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_in_tenant ON users FOR SELECT TO app_user
  USING (EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = users.id AND m.tenant_id = app.current_tenant()
  ));
-- The owner (login, onboarding, platform admin) needs a policy too, because RLS is forced.
CREATE POLICY users_owner_all ON users FOR ALL TO PUBLIC
  USING (current_user <> 'app_user') WITH CHECK (current_user <> 'app_user');
GRANT SELECT (id, email, name, created_at) ON users TO app_user;

-- Owner-level access to tenant tables (platform admin and onboarding paths).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['memberships', 'tenant_settings', 'audit_log', 'api_keys', 'tenant_counters']
  LOOP
    EXECUTE format(
      'CREATE POLICY owner_all ON %I FOR ALL TO PUBLIC
         USING (current_user <> ''app_user'') WITH CHECK (current_user <> ''app_user'')', t);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Job numbers: plain numbers from 1001, sequential per tenant, never reused.
-- The UPDATE ... RETURNING takes a row lock, so concurrent sales cannot collide.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.next_counter(counter_name text, first_value bigint)
RETURNS bigint
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid := app.current_tenant();
  v bigint;
BEGIN
  IF tid IS NULL THEN
    RAISE EXCEPTION 'no tenant in context';
  END IF;
  INSERT INTO tenant_counters (tenant_id, name, next_value)
  VALUES (tid, counter_name, first_value)
  ON CONFLICT (tenant_id, name) DO NOTHING;
  UPDATE tenant_counters
     SET next_value = next_value + 1
   WHERE tenant_id = tid AND name = counter_name
  RETURNING next_value - 1 INTO v;
  RETURN v;
END
$$;

GRANT EXECUTE ON FUNCTION app.next_counter(text, bigint) TO app_user;
