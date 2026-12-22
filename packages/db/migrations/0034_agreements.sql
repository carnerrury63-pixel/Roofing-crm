-- 0034: customer agreements signed on screen. Each one freezes what was agreed: the shingle and colors,
-- the price, the deposit, the company's terms word for word. Never edited; replaced or voided only.
ALTER TABLE tenant_settings ADD COLUMN agreement_terms text CHECK (agreement_terms IS NULL OR length(agreement_terms) <= 20000);

CREATE TABLE job_agreements (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL DEFAULT app.current_tenant(),
  division              text NOT NULL DEFAULT app.current_division(),
  job_id                uuid NOT NULL,
  number                integer NOT NULL CHECK (number > 0),
  option_key            text NOT NULL,
  scope                 jsonb NOT NULL,
  price_cents           integer NOT NULL CHECK (price_cents > 0),
  deposit_cents         integer NOT NULL CHECK (deposit_cents >= 0),
  terms                 text NOT NULL CHECK (length(terms) BETWEEN 1 AND 20000),
  company               jsonb NOT NULL,
  homeowner_name        text NOT NULL,
  address               text NOT NULL,
  homeowner_signature   bytea CHECK (homeowner_signature IS NULL OR octet_length(homeowner_signature) <= 102400),
  homeowner_signed_name text,
  homeowner_signed_at   timestamptz,
  rep_user_id           uuid,
  rep_name              text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  voided_at             timestamptz,
  voided_by             uuid,
  void_reason           text CHECK (void_reason IS NULL OR length(void_reason) <= 300),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, job_id, number),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  CHECK ((homeowner_signature IS NULL) = (homeowner_signed_at IS NULL))
);
CREATE UNIQUE INDEX job_agreements_live ON job_agreements (tenant_id, job_id) WHERE voided_at IS NULL;

ALTER TABLE job_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_agreements FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON job_agreements FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON job_agreements FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT ON job_agreements TO app_user;
-- Signing and voiding only; what the agreement says can't change once made.
GRANT UPDATE (homeowner_signature, homeowner_signed_name, homeowner_signed_at, voided_at, voided_by, void_reason)
  ON job_agreements TO app_user;
