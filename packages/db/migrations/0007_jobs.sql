-- 0007: customers, properties, jobs and their stage history. Re-Roof only (retail and insurance).

CREATE TABLE customers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  name        text NOT NULL CHECK (length(trim(name)) > 0),
  email       text CHECK (email IS NULL OR position('@' IN email) > 1),
  phone       text CHECK (phone IS NULL OR phone ~ '^\+1[2-9][0-9]{9}$'),
  locale      text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'es')),
  -- Consent to texts, with when it was given (TCPA). No consent, no automated texts.
  sms_consent_at timestamptz,
  is_demo     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX customers_tenant_name_idx ON customers (tenant_id, lower(name));

CREATE TABLE properties (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  customer_id  uuid NOT NULL,
  street       text NOT NULL,
  city         text NOT NULL,
  state        text NOT NULL CHECK (state ~ '^[A-Z]{2}$'),
  zip          text NOT NULL CHECK (zip ~ '^[0-9]{5}$'),
  market_id    uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, market_id) REFERENCES markets (tenant_id, id)
);

CREATE TABLE jobs (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              uuid NOT NULL DEFAULT app.current_tenant(),
  customer_id            uuid NOT NULL,
  property_id            uuid NOT NULL,
  track                  text NOT NULL CHECK (track IN ('retail', 'insurance')),
  stage                  text NOT NULL DEFAULT 'lead',
  -- Plain number from 1001, given at Sold, never before.
  job_number             integer,
  sales_rep_id           uuid,
  source                 text NOT NULL DEFAULT 'manual',
  selected_option_key    text,
  -- Color choices per material role, as price-list item numbers, e.g. {"field":"02MLVIA3BO"}.
  selections             jsonb NOT NULL DEFAULT '{}'::jsonb,
  price_cents            integer CHECK (price_cents IS NULL OR price_cents >= 0),
  deposit_verified_cents integer NOT NULL DEFAULT 0 CHECK (deposit_verified_cents >= 0),
  contract_signed_on     date,
  crew_id                uuid,
  supplier_id            uuid,
  install_date           date,
  is_demo                boolean NOT NULL DEFAULT false,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, job_number),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id),
  FOREIGN KEY (tenant_id, property_id) REFERENCES properties (tenant_id, id),
  FOREIGN KEY (tenant_id, sales_rep_id) REFERENCES memberships (tenant_id, user_id),
  FOREIGN KEY (tenant_id, crew_id) REFERENCES crews (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id),
  CHECK (stage IN ('lead', 'needs_measurement', 'measured', 'presented', 'sold', 'claim_filed',
    'adjuster_meeting', 'scope_received', 'supplement', 'ready', 'scheduled', 'in_progress',
    'complete', 'depreciation_release', 'closed', 'lost')),
  -- Sold and later stages always carry a number; earlier ones never do.
  CHECK ((stage IN ('lead', 'needs_measurement', 'measured', 'presented')) = (job_number IS NULL)
         OR (stage = 'lost'))
);
CREATE INDEX jobs_tenant_stage_idx ON jobs (tenant_id, stage);

CREATE TABLE stage_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  job_id         uuid NOT NULL,
  from_stage     text,
  to_stage       text NOT NULL,
  actor_user_id  uuid,
  warnings       text[] NOT NULL DEFAULT '{}',
  at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id)
);
CREATE INDEX stage_events_job_idx ON stage_events (tenant_id, job_id, at);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers', 'properties', 'jobs', 'stage_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO app_user
         USING (tenant_id = app.current_tenant())
         WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format(
      'CREATE POLICY owner_all ON %I FOR ALL TO PUBLIC
         USING (current_user <> ''app_user'') WITH CHECK (current_user <> ''app_user'')', t);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON customers, properties, jobs TO app_user;
-- Stage history is append-only.
GRANT SELECT, INSERT ON stage_events TO app_user;
