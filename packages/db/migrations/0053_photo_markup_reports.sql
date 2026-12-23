-- 0053: FieldCam markup and shareable photo reports.
-- A marked-up photo keeps its original: the drawing is saved as a second picture, with the shapes kept so it can
-- be edited again. A photo report link lets someone without an account (homeowner, adjuster) open the job's photo
-- report PDF. Only a fingerprint of the link is kept, links expire, and the company can turn one off at any time.

ALTER TABLE job_photos
  ADD COLUMN marked_bytes bytea CHECK (marked_bytes IS NULL OR octet_length(marked_bytes) <= 1572864),
  ADD COLUMN marked_thumb bytea CHECK (marked_thumb IS NULL OR octet_length(marked_thumb) <= 131072),
  ADD COLUMN markup jsonb CHECK (markup IS NULL OR (jsonb_typeof(markup) = 'object' AND length(markup::text) <= 200000)),
  ADD COLUMN marked_at timestamptz,
  ADD COLUMN marked_by uuid;
GRANT UPDATE (marked_bytes, marked_thumb, markup, marked_at, marked_by) ON job_photos TO app_user;

CREATE TABLE photo_report_links (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  division       text NOT NULL DEFAULT app.current_division(),
  job_id         uuid NOT NULL,
  token_sha256   text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  -- The photos picked when the link was made; empty means every photo on the job at the time it's opened.
  photo_ids      uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(photo_ids) <= 500),
  title          text NOT NULL DEFAULT 'Photo report' CHECK (length(title) BETWEEN 1 AND 120),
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
CREATE INDEX photo_report_links_job_idx ON photo_report_links (tenant_id, job_id, created_at DESC);

ALTER TABLE photo_report_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE photo_report_links FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON photo_report_links FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON photo_report_links FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT ON photo_report_links TO app_user;
GRANT UPDATE (revoked_at, revoked_by) ON photo_report_links TO app_user;
