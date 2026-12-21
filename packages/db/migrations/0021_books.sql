-- 0021: Books. Real costs entered against a job (supplier invoices, crew pay, dump fees,
-- permits), and commission payments to salespeople. Like payments, never edited, only voided.

CREATE TABLE job_costs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  division     text NOT NULL DEFAULT app.current_division(),
  job_id       uuid NOT NULL,
  category     text NOT NULL CHECK (category IN ('materials', 'labor', 'dump', 'delivery', 'permit', 'other')),
  vendor       text NOT NULL DEFAULT '' CHECK (length(vendor) <= 80),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  amount_cents integer NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000),
  spent_on     date NOT NULL,
  recorded_by  uuid,
  voided_at    timestamptz,
  voided_by    uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);
CREATE INDEX job_costs_job_idx ON job_costs (tenant_id, job_id);

CREATE TABLE commission_payments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  division     text NOT NULL DEFAULT app.current_division(),
  job_id       uuid NOT NULL,
  user_id      uuid NOT NULL,
  amount_cents integer NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 10000000),
  paid_on      date NOT NULL,
  recorded_by  uuid,
  voided_at    timestamptz,
  voided_by    uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id)
);
CREATE INDEX commission_payments_user_idx ON commission_payments (tenant_id, user_id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_costs', 'commission_payments']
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
    EXECUTE format('GRANT SELECT, INSERT ON %I TO app_user', t);
    EXECUTE format('GRANT UPDATE (voided_at, voided_by) ON %I TO app_user', t);
  END LOOP;
END
$$;
