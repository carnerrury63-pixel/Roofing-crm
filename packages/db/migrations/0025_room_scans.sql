-- 0025: rooms scanned with the iPhone LiDAR scanner, for Restoration jobs.
--
-- One row per room on a job. The phone gives each room its own id (client_id), so sending
-- the same room again updates it instead of adding a copy. Removing a room keeps the row
-- (deleted_at) so nothing measured is ever lost.

CREATE TABLE room_scans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division() CHECK (division = 'restoration'),
  job_id        uuid NOT NULL,
  client_id     uuid NOT NULL,
  name          text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  room_type     text NOT NULL CHECK (room_type IN ('bedroom', 'living', 'kitchen', 'bathroom', 'hallway', 'other')),
  measurements  jsonb NOT NULL CHECK (jsonb_typeof(measurements) = 'object'),
  scopes        jsonb NOT NULL CHECK (jsonb_typeof(scopes) = 'object'),
  -- Who sent it: the scanner app's key, or a person in the web app.
  api_key_id    uuid,
  entered_by    uuid,
  -- clock_timestamp so rooms sent together keep the order they were sent in.
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, client_id),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  FOREIGN KEY (api_key_id) REFERENCES api_keys (id)
);
CREATE INDEX room_scans_job_idx ON room_scans (tenant_id, job_id) WHERE deleted_at IS NULL;

ALTER TABLE room_scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE room_scans FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON room_scans FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
CREATE POLICY owner_all ON room_scans FOR ALL TO PUBLIC
  USING (current_user <> 'app_user') WITH CHECK (current_user <> 'app_user');

GRANT SELECT, INSERT ON room_scans TO app_user;
GRANT UPDATE (name, room_type, measurements, scopes, api_key_id, entered_by, updated_at, deleted_at) ON room_scans TO app_user;

-- Scanner app keys: when each key was last used, so an owner can spot a lost phone.
ALTER TABLE api_keys ADD COLUMN last_used_at timestamptz;
