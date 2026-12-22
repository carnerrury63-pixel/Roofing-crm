-- 0037: two checklists per company, Inspection and Install, written by the company. The install list
-- is what crews tick off on the phone app. Ticks made before this keep working (same keys).

CREATE TABLE company_checklists (
  tenant_id  uuid NOT NULL DEFAULT app.current_tenant(),
  division   text NOT NULL DEFAULT app.current_division(),
  kind       text NOT NULL CHECK (kind IN ('inspection', 'install')),
  -- [{"id": "tear_off", "label": "Tear-off done"}, ...] in order.
  items      jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (tenant_id, division, kind),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

-- Job ticks: install steps (as before) and now inspection items, with the wording as it was when ticked.
ALTER TABLE job_steps DROP CONSTRAINT IF EXISTS job_steps_step_check;
ALTER TABLE job_steps ADD CONSTRAINT job_steps_step_check CHECK (step ~ '^[a-z0-9_]{1,40}$');
ALTER TABLE job_steps ADD COLUMN kind text NOT NULL DEFAULT 'install' CHECK (kind IN ('inspection', 'install'));
ALTER TABLE job_steps ADD COLUMN label text CHECK (label IS NULL OR length(label) <= 120);
ALTER TABLE job_steps DROP CONSTRAINT job_steps_pkey;
ALTER TABLE job_steps ADD PRIMARY KEY (tenant_id, job_id, kind, step);
ALTER TABLE job_photos DROP CONSTRAINT IF EXISTS job_photos_step_check;
ALTER TABLE job_photos ADD CONSTRAINT job_photos_step_check CHECK (step IS NULL OR step ~ '^[a-z0-9_]{1,40}$');

ALTER TABLE company_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_checklists FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON company_checklists FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON company_checklists FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON company_checklists TO app_user;
