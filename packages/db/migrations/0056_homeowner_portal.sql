-- 0056: the homeowner portal. One private link per job lets the homeowner see their quote, sign the agreement and
-- documents from their own phone, and check their install date and invoice. Only a fingerprint of the link is
-- kept, links expire, and the company can turn one off at any time.

CREATE TABLE portal_links (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  division       text NOT NULL DEFAULT app.current_division(),
  job_id         uuid NOT NULL,
  token_sha256   text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  revoked_by     uuid,
  opened_count   integer NOT NULL DEFAULT 0,
  last_opened_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  CHECK (expires_at > created_at)
);
CREATE INDEX portal_links_job_idx ON portal_links (tenant_id, job_id, created_at DESC);

ALTER TABLE portal_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_links FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON portal_links FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON portal_links FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT ON portal_links TO app_user;
GRANT UPDATE (revoked_at, revoked_by) ON portal_links TO app_user;

ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check
  CHECK (kind IN ('homeowner_install_dates', 'supplier_po', 'supplier_rep_notice', 'homeowner_invoice',
                  'carrier_completion', 'claim_correspondence', 'homeowner_work_schedule',
                  'homeowner_quote', 'homeowner_contract', 'mail_test', 'homeowner_portal'));
