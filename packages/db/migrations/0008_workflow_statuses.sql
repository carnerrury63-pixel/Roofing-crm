-- 0008: an Invoiced stage, contractors' own statuses and checklists under each stage.

ALTER TABLE jobs DROP CONSTRAINT jobs_stage_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_stage_check CHECK (stage IN ('lead', 'needs_measurement', 'measured',
  'presented', 'sold', 'claim_filed', 'adjuster_meeting', 'scope_received', 'supplement', 'ready', 'scheduled',
  'in_progress', 'complete', 'invoiced', 'depreciation_release', 'closed', 'lost'));

CREATE TABLE workflow_statuses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  key         text NOT NULL CHECK (key ~ '^[a-z0-9-]{1,40}$'),
  label       text NOT NULL CHECK (length(trim(label)) > 0),
  stage       text NOT NULL,
  checklist   text[] NOT NULL DEFAULT '{}',
  sort_order  integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, key)
);

ALTER TABLE jobs ADD COLUMN status_id uuid;
ALTER TABLE jobs ADD CONSTRAINT jobs_status_fk FOREIGN KEY (tenant_id, status_id) REFERENCES workflow_statuses (tenant_id, id);

-- Ticked checklist items: who and when.
CREATE TABLE job_checklist_marks (
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  job_id         uuid NOT NULL,
  status_id      uuid NOT NULL,
  item           text NOT NULL,
  done_by        uuid,
  done_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id, status_id, item),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id),
  FOREIGN KEY (tenant_id, status_id) REFERENCES workflow_statuses (tenant_id, id)
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workflow_statuses', 'job_checklist_marks']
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

GRANT SELECT, INSERT, UPDATE ON workflow_statuses TO app_user;
GRANT SELECT, INSERT, DELETE ON job_checklist_marks TO app_user;
