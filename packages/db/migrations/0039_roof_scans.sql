-- 0039: automatic roof measurements from free government laser scans.
--
-- One row per run on a job. The result stays separate from roof_measurements: a person picks the
-- right building, adds what a laser can't see (pipes, layers), saves it as a measurement, and the
-- office check works as before. Nothing here prices or orders anything.

CREATE TABLE roof_scans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division() CHECK (division = 'roofing'),
  job_id        uuid NOT NULL,
  address       text NOT NULL CHECK (length(address) BETWEEN 5 AND 300),
  status        text NOT NULL DEFAULT 'working' CHECK (status IN ('working', 'done', 'failed')),
  -- Plain-words reason when it failed.
  problem       text CHECK (problem IS NULL OR length(problem) <= 300),
  report        jsonb CHECK (report IS NULL OR jsonb_typeof(report) = 'object'),
  photo         bytea CHECK (photo IS NULL OR octet_length(photo) <= 3000000),
  -- The building number a person said is the right one.
  picked        integer CHECK (picked IS NULL OR picked BETWEEN 1 AND 20),
  picked_by     uuid,
  picked_at     timestamptz,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  CHECK ((status = 'done') = (report IS NOT NULL)),
  CHECK ((picked IS NULL) = (picked_at IS NULL))
);
CREATE INDEX roof_scans_job_idx ON roof_scans (tenant_id, job_id, created_at DESC);
CREATE INDEX roof_scans_recent_idx ON roof_scans (tenant_id, created_at);

ALTER TABLE roof_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE roof_scans FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON roof_scans FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON roof_scans FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;

GRANT SELECT, INSERT ON roof_scans TO app_user;
GRANT UPDATE (status, problem, report, photo, picked, picked_by, picked_at, finished_at) ON roof_scans TO app_user;
