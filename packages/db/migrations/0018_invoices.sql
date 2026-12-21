-- 0018: final invoices. Moving a job to Invoiced makes one invoice with a link the
-- homeowner opens without logging in; the balance it shows is always live from payments.

CREATE TABLE job_invoices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL DEFAULT app.current_tenant(),
  division        text NOT NULL DEFAULT app.current_division(),
  job_id          uuid NOT NULL,
  invoice_number  integer NOT NULL,
  -- Random, 32 bytes. Like the install-date link, it finds the company and division.
  token           text NOT NULL UNIQUE CHECK (length(token) >= 40),
  amount_cents    integer NOT NULL CHECK (amount_cents >= 0),
  issued_on       date NOT NULL,
  created_by      uuid,
  voided_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, invoice_number),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);
-- One live invoice per job.
CREATE UNIQUE INDEX job_invoices_one_live_idx ON job_invoices (tenant_id, job_id) WHERE voided_at IS NULL;

ALTER TABLE job_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_invoices FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON job_invoices FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
CREATE POLICY owner_all ON job_invoices FOR ALL TO PUBLIC
  USING (current_user <> 'app_user') WITH CHECK (current_user <> 'app_user');
GRANT SELECT, INSERT ON job_invoices TO app_user;
GRANT UPDATE (voided_at) ON job_invoices TO app_user;

-- The invoice message to the homeowner goes through the outbox like everything else.
ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check
  CHECK (kind IN ('homeowner_install_dates', 'supplier_po', 'supplier_rep_notice', 'homeowner_invoice'));

ALTER TABLE tenant_settings ALTER COLUMN send_rules SET DEFAULT
  '{"homeowner_install_dates": "auto", "supplier_po": "auto", "supplier_rep_notice": "auto", "homeowner_invoice": "auto"}'::jsonb;
UPDATE tenant_settings SET send_rules = send_rules || '{"homeowner_invoice": "auto"}'::jsonb
 WHERE NOT send_rules ? 'homeowner_invoice';
