-- 0010: roof measurements (entered from a report, checked by the office) and saved quotes.

CREATE TABLE roof_measurements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL DEFAULT app.current_tenant(),
  job_id          uuid NOT NULL,
  squares         numeric(7, 2) NOT NULL CHECK (squares > 0 AND squares < 1000),
  pitch           text NOT NULL CHECK (pitch ~ '^([0-9]|1[0-9]|2[0-4])/12$'),
  eave_ft         numeric(8, 1) NOT NULL DEFAULT 0 CHECK (eave_ft >= 0),
  rake_ft         numeric(8, 1) NOT NULL DEFAULT 0 CHECK (rake_ft >= 0),
  ridge_ft        numeric(8, 1) NOT NULL DEFAULT 0 CHECK (ridge_ft >= 0),
  hip_ft          numeric(8, 1) NOT NULL DEFAULT 0 CHECK (hip_ft >= 0),
  valley_ft       numeric(8, 1) NOT NULL DEFAULT 0 CHECK (valley_ft >= 0),
  penetrations    integer NOT NULL DEFAULT 0 CHECK (penetrations BETWEEN 0 AND 100),
  layers          integer NOT NULL DEFAULT 1 CHECK (layers BETWEEN 1 AND 5),
  decking_sheets  integer NOT NULL DEFAULT 0 CHECK (decking_sheets BETWEEN 0 AND 500),
  source          text NOT NULL DEFAULT '' CHECK (length(source) <= 80),
  entered_by      uuid,
  entered_at      timestamptz NOT NULL DEFAULT now(),
  -- The office check: someone confirms the numbers match the measurement report.
  checked_by      uuid,
  checked_at      timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id),
  CHECK ((checked_by IS NULL) = (checked_at IS NULL))
);
CREATE INDEX roof_measurements_job_idx ON roof_measurements (tenant_id, job_id, entered_at DESC);

-- A quote is a frozen copy: the measurement, price list and settings it used, and every option priced.
CREATE TABLE quotes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL DEFAULT app.current_tenant(),
  job_id          uuid NOT NULL,
  measurement_id  uuid NOT NULL,
  price_list_id   uuid NOT NULL,
  settings        jsonb NOT NULL,
  options         jsonb NOT NULL,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id),
  FOREIGN KEY (tenant_id, measurement_id) REFERENCES roof_measurements (tenant_id, id),
  FOREIGN KEY (tenant_id, price_list_id) REFERENCES price_lists (tenant_id, id)
);
CREATE INDEX quotes_job_idx ON quotes (tenant_id, job_id, created_at DESC);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['roof_measurements', 'quotes']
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

-- Measurements are corrected by entering a new one, so history stays; only the check is updated.
GRANT SELECT, INSERT ON roof_measurements, quotes TO app_user;
GRANT UPDATE (checked_by, checked_at) ON roof_measurements TO app_user;
