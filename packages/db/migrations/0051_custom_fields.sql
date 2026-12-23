-- 0051: each company's own extra fields on jobs (up to 15 in use per division): text, number, date, yes/no or a
-- pick list. Values live on the job, keyed by field id. Turning a field off hides it but keeps what was filled in.

CREATE TABLE custom_fields (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL DEFAULT app.current_tenant(),
  division   text NOT NULL DEFAULT app.current_division(),
  label      text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  kind       text NOT NULL CHECK (kind IN ('text', 'number', 'date', 'yes_no', 'choice')),
  choices    text[] NOT NULL DEFAULT '{}' CHECK (cardinality(choices) <= 20),
  sort       integer NOT NULL DEFAULT 0,
  active     boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'choice' OR cardinality(choices) >= 2)
);
CREATE UNIQUE INDEX custom_fields_label_idx ON custom_fields (tenant_id, division, lower(label)) WHERE active;

ALTER TABLE custom_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_fields FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON custom_fields FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON custom_fields FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT, UPDATE ON custom_fields TO app_user;

ALTER TABLE jobs ADD COLUMN custom_values jsonb NOT NULL DEFAULT '{}'::jsonb
  CHECK (jsonb_typeof(custom_values) = 'object' AND length(custom_values::text) <= 20000);
