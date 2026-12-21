-- 0009: shifts, job site visits (check in / check out with GPS), departure reports,
-- and location points recorded only while on shift.

ALTER TABLE properties ADD COLUMN latitude double precision CHECK (latitude BETWEEN -90 AND 90);
ALTER TABLE properties ADD COLUMN longitude double precision CHECK (longitude BETWEEN -180 AND 180);

-- Tracking happens only between clock-in and clock-out. Consent is recorded per person.
CREATE TABLE tracking_consents (
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  user_id       uuid NOT NULL,
  policy_version text NOT NULL,
  accepted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, policy_version),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id)
);

CREATE TABLE shifts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  user_id       uuid NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  ended_at      timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
-- One open shift per person.
CREATE UNIQUE INDEX shifts_one_open_idx ON shifts (tenant_id, user_id) WHERE ended_at IS NULL;

CREATE TABLE site_visits (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL DEFAULT app.current_tenant(),
  job_id             uuid NOT NULL,
  user_id            uuid NOT NULL,
  shift_id           uuid NOT NULL,
  checked_in_at      timestamptz NOT NULL DEFAULT now(),
  in_latitude        double precision NOT NULL,
  in_longitude       double precision NOT NULL,
  in_accuracy_m      real NOT NULL,
  in_distance_m      real NOT NULL,
  -- Set when the phone was farther from the job than the contractor allows.
  in_flagged         boolean NOT NULL DEFAULT false,
  checked_out_at     timestamptz,
  out_latitude       double precision,
  out_longitude      double precision,
  out_distance_m     real,
  -- 'reported' when checked out with a report; 'no_report' when the shift ended without one.
  outcome            text CHECK (outcome IS NULL OR outcome IN ('reported', 'no_report')),
  report             jsonb,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id),
  CHECK ((checked_out_at IS NULL) = (outcome IS NULL)),
  CHECK (outcome IS DISTINCT FROM 'reported' OR report IS NOT NULL)
);
-- One open visit per person at a time.
CREATE UNIQUE INDEX site_visits_one_open_idx ON site_visits (tenant_id, user_id) WHERE checked_out_at IS NULL;
CREATE INDEX site_visits_job_idx ON site_visits (tenant_id, job_id, checked_in_at DESC);

-- Points sent while on shift, for the live map and the day's route. Kept 90 days.
CREATE TABLE location_points (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  user_id      uuid NOT NULL,
  shift_id     uuid NOT NULL,
  at           timestamptz NOT NULL DEFAULT now(),
  latitude     double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude    double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m   real NOT NULL CHECK (accuracy_m >= 0),
  FOREIGN KEY (tenant_id, shift_id) REFERENCES shifts (tenant_id, id)
);
CREATE INDEX location_points_user_at_idx ON location_points (tenant_id, user_id, at DESC);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tracking_consents', 'shifts', 'site_visits', 'location_points']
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

GRANT SELECT, INSERT ON tracking_consents, location_points TO app_user;
GRANT SELECT, INSERT, UPDATE ON shifts, site_visits TO app_user;
-- Retention sweeps delete old points.
GRANT DELETE ON location_points TO app_user;
