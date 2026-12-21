-- 0020: insurance claims. Each company keeps its carriers with their claims email; each
-- insurance job has its claim details; and the certificate of completion is frozen when made,
-- signed by the homeowner and the company rep, then sent to the carrier through the outbox.

CREATE TABLE insurance_carriers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division(),
  name          text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  claims_email  text CHECK (claims_email IS NULL OR claims_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, division, id),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);
CREATE UNIQUE INDEX insurance_carriers_name_idx ON insurance_carriers (tenant_id, division, lower(name)) WHERE active;

CREATE TABLE job_claims (
  tenant_id          uuid NOT NULL DEFAULT app.current_tenant(),
  division           text NOT NULL DEFAULT app.current_division(),
  job_id             uuid NOT NULL,
  carrier_id         uuid,
  claim_number       text NOT NULL DEFAULT '' CHECK (length(claim_number) <= 60),
  policy_number      text NOT NULL DEFAULT '' CHECK (length(policy_number) <= 60),
  date_of_loss       date,
  adjuster_name      text NOT NULL DEFAULT '' CHECK (length(adjuster_name) <= 80),
  adjuster_email     text NOT NULL DEFAULT '' CHECK (length(adjuster_email) <= 320),
  adjuster_phone     text NOT NULL DEFAULT '' CHECK (length(adjuster_phone) <= 20),
  -- The insurance scope's replacement cost (the contract price on the scope), deductible and held depreciation.
  scope_total_cents  integer CHECK (scope_total_cents IS NULL OR (scope_total_cents >= 0 AND scope_total_cents <= 100000000)),
  deductible_cents   integer CHECK (deductible_cents IS NULL OR (deductible_cents >= 0 AND deductible_cents <= 10000000)),
  depreciation_cents integer CHECK (depreciation_cents IS NULL OR (depreciation_cents >= 0 AND depreciation_cents <= 100000000)),
  updated_by         uuid,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  FOREIGN KEY (tenant_id, division, carrier_id) REFERENCES insurance_carriers (tenant_id, division, id)
);

-- What the certificate says is copied in when it's made, so later edits don't change a signed paper.
CREATE TABLE completion_certificates (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL DEFAULT app.current_tenant(),
  division             text NOT NULL DEFAULT app.current_division(),
  job_id               uuid NOT NULL,
  token                text NOT NULL UNIQUE CHECK (length(token) >= 40),
  carrier_name         text NOT NULL,
  carrier_email        text NOT NULL,
  claim_number         text NOT NULL CHECK (length(trim(claim_number)) > 0),
  policy_number        text NOT NULL DEFAULT '',
  date_of_loss         date,
  scope_total_cents    integer NOT NULL CHECK (scope_total_cents >= 0),
  completed_on         date NOT NULL,
  homeowner_name       text NOT NULL,
  address              text NOT NULL,
  homeowner_signature  bytea CHECK (homeowner_signature IS NULL OR octet_length(homeowner_signature) <= 102400),
  homeowner_signed_name text,
  homeowner_signed_at  timestamptz,
  rep_user_id          uuid,
  rep_name             text,
  rep_title            text,
  rep_signature        bytea CHECK (rep_signature IS NULL OR octet_length(rep_signature) <= 102400),
  rep_signed_at        timestamptz,
  sent_at              timestamptz,
  voided_at            timestamptz,
  created_by           uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  CHECK ((homeowner_signature IS NULL) = (homeowner_signed_at IS NULL)),
  CHECK ((rep_signature IS NULL) = (rep_signed_at IS NULL)),
  CHECK (sent_at IS NULL OR (homeowner_signed_at IS NOT NULL AND rep_signed_at IS NOT NULL))
);
CREATE UNIQUE INDEX completion_certificates_live_idx ON completion_certificates (tenant_id, job_id) WHERE voided_at IS NULL;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['insurance_carriers', 'job_claims', 'completion_certificates']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY division_isolation ON %I FOR ALL TO app_user
         USING (tenant_id = app.current_tenant() AND division = app.current_division())
         WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division())', t);
    EXECUTE format(
      'CREATE POLICY owner_all ON %I FOR ALL TO PUBLIC
         USING (current_user <> ''app_user'') WITH CHECK (current_user <> ''app_user'')', t);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON insurance_carriers TO app_user;
GRANT SELECT, INSERT, UPDATE ON job_claims TO app_user;
GRANT SELECT, INSERT ON completion_certificates TO app_user;
-- Signing and sending only; what the certificate says can't be changed once made.
GRANT UPDATE (homeowner_signature, homeowner_signed_name, homeowner_signed_at, rep_user_id, rep_name, rep_title,
  rep_signature, rep_signed_at, sent_at, voided_at) ON completion_certificates TO app_user;

ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check CHECK (kind IN ('homeowner_install_dates', 'supplier_po',
  'supplier_rep_notice', 'homeowner_invoice', 'carrier_completion'));

ALTER TABLE tenant_settings ALTER COLUMN send_rules SET DEFAULT
  '{"homeowner_install_dates": "auto", "supplier_po": "auto", "supplier_rep_notice": "auto", "homeowner_invoice": "auto", "carrier_completion": "auto"}'::jsonb;
UPDATE tenant_settings SET send_rules = send_rules || '{"carrier_completion": "auto"}'::jsonb
 WHERE NOT send_rules ? 'carrier_completion';
