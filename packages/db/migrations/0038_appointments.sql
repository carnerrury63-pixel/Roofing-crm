-- 0038: appointments. Each salesperson has a calendar; each job keeps its own list, so incoming
-- appointments (inspections, estimates, adjuster meetings, follow-ups) stay organized.

CREATE TABLE appointments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  job_id      uuid,
  user_id     uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('inspection', 'estimate', 'presentation', 'adjuster', 'follow_up', 'other')),
  title       text CHECK (title IS NULL OR length(title) <= 120),
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz NOT NULL,
  location    text CHECK (location IS NULL OR length(location) <= 200),
  notes       text CHECK (notes IS NULL OR length(notes) <= 2000),
  status      text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'no_show', 'cancelled')),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid,
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '12 hours'),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id)
);
CREATE INDEX appointments_user_time_idx ON appointments (tenant_id, user_id, starts_at);
CREATE INDEX appointments_job_idx ON appointments (tenant_id, job_id, starts_at);

ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON appointments FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON appointments FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT, UPDATE ON appointments TO app_user;
