-- 0052: files kept on a job: insurance scopes, paper contracts, supplements, permits, checks, letters, anything.
-- Kept exactly as uploaded (up to 4 MB each, the most one upload can carry). Removing a file hides it but keeps
-- it, with who removed it and why, so nothing a company relied on simply disappears.

CREATE TABLE job_files (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  division     text NOT NULL DEFAULT app.current_division(),
  job_id       uuid NOT NULL,
  category     text NOT NULL CHECK (category IN (
                 'insurance_scope', 'supplement', 'contract', 'change_order', 'estimate', 'invoice',
                 'insurance_check', 'permit', 'inspection', 'warranty', 'certificate', 'letter', 'measurement',
                 'other')),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
  note         text NOT NULL DEFAULT '' CHECK (length(note) <= 600),
  content_type text NOT NULL CHECK (length(content_type) BETWEEN 3 AND 120),
  size_bytes   integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 4194304),
  bytes        bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 4194304),
  sha256       text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by  uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  removed_at   timestamptz,
  removed_by   uuid,
  removed_why  text CHECK (removed_why IS NULL OR length(removed_why) <= 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);
CREATE INDEX job_files_job_idx ON job_files (tenant_id, job_id, created_at DESC);
CREATE INDEX job_files_recent_idx ON job_files (tenant_id, division, created_at DESC) WHERE removed_at IS NULL;

ALTER TABLE job_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_files FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON job_files FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON job_files FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
-- No DELETE: removing only hides a file.
GRANT SELECT, INSERT, UPDATE ON job_files TO app_user;
