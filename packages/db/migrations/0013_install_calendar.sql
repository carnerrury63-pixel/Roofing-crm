-- 0013: the install calendar (work days, installs per day, blocked days), the install dates
-- offered to homeowners, and supplier reps that cover every market.

CREATE TABLE install_calendar (
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division(),
  -- 0 = Sunday ... 6 = Saturday
  work_days     integer[] NOT NULL DEFAULT '{1,2,3,4,5}' CHECK (work_days <@ '{0,1,2,3,4,5,6}' AND cardinality(work_days) > 0),
  jobs_per_day  integer NOT NULL DEFAULT 1 CHECK (jobs_per_day BETWEEN 1 AND 50),
  -- Days needed before the first install date (materials, permits).
  lead_days     integer NOT NULL DEFAULT 5 CHECK (lead_days BETWEEN 0 AND 120),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, division),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

CREATE TABLE install_blocked_days (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  day         date NOT NULL,
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 80),
  PRIMARY KEY (tenant_id, division, day),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

-- Three dates offered to a homeowner. The link carries a random token (32 bytes). The homeowner
-- page finds which company the token belongs to, then works inside that company and division
-- like any other request, so row-level security still applies to the pick.
CREATE TABLE install_offers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division(),
  job_id        uuid NOT NULL,
  token         text NOT NULL UNIQUE CHECK (length(token) >= 32),
  dates         date[] NOT NULL CHECK (cardinality(dates) BETWEEN 1 AND 5),
  picked_day    date,
  picked_at     timestamptz,
  expires_at    timestamptz NOT NULL,
  cancelled_at  timestamptz,
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  CHECK (picked_day IS NULL OR picked_day = ANY (dates))
);
CREATE INDEX install_offers_job_idx ON install_offers (tenant_id, job_id, created_at DESC);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['install_calendar', 'install_blocked_days', 'install_offers']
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
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON install_calendar TO app_user;
GRANT SELECT, INSERT, DELETE ON install_blocked_days TO app_user;
GRANT UPDATE (reason) ON install_blocked_days TO app_user;
GRANT SELECT, INSERT ON install_offers TO app_user;
GRANT UPDATE (picked_day, picked_at, cancelled_at) ON install_offers TO app_user;

-- A rep with no market covers all of that supplier's markets (most contractors have one).
ALTER TABLE supplier_reps ALTER COLUMN market_id DROP NOT NULL;
GRANT DELETE ON supplier_reps TO app_user;
GRANT UPDATE (to_name) ON outbox TO app_user;
