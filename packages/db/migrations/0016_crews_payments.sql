-- 0016: crew contact and insurance (COI) dates, and payments recorded on a job.

ALTER TABLE crews
  ADD COLUMN contact_phone text CHECK (contact_phone IS NULL OR contact_phone ~ '^\+1[2-9][0-9]{9}$'),
  ADD COLUMN coi_expires_on date,
  ADD COLUMN notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 500);
CREATE UNIQUE INDEX crews_division_name_idx ON crews (tenant_id, division, lower(name)) WHERE active;

-- Money received on a job, recorded by the office (card and ACH processing come later).
-- Deposits count toward the deposit gate before a job can be scheduled.
CREATE TABLE job_payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  division     text NOT NULL DEFAULT app.current_division(),
  job_id       uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('deposit', 'progress', 'final', 'insurance', 'deductible', 'other')),
  method       text NOT NULL CHECK (method IN ('check', 'cash', 'card', 'ach', 'financing', 'insurance_check', 'other')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000),
  received_on  date NOT NULL,
  reference    text NOT NULL DEFAULT '' CHECK (length(reference) <= 80),
  recorded_by  uuid,
  voided_at    timestamptz,
  voided_by    uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);
CREATE INDEX job_payments_job_idx ON job_payments (tenant_id, job_id);

ALTER TABLE job_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON job_payments FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
CREATE POLICY owner_all ON job_payments FOR ALL TO PUBLIC
  USING (current_user <> 'app_user') WITH CHECK (current_user <> 'app_user');
-- Payments are never edited or deleted, only voided, so the history stays honest.
GRANT SELECT, INSERT ON job_payments TO app_user;
GRANT UPDATE (voided_at, voided_by) ON job_payments TO app_user;
