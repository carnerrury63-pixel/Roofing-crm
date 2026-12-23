-- 0060: PrimeCanvas (door knocking) and per-company feature switches.
-- Only adds tables. To undo: DROP TABLE canvass_visits, canvass_doors, canvass_territory_people,
-- canvass_territories, canvass_sessions, tenant_features; and delete this row from schema_migrations.

-- Features still being tested. No row = off. Only platform staff turn one on; a company can read its own.
CREATE TABLE tenant_features (
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  feature     text NOT NULL CHECK (feature IN ('prime_canvas')),
  set_by      uuid REFERENCES users (id),
  set_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, feature)
);

CREATE TABLE canvass_territories (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  division     text NOT NULL DEFAULT app.current_division(),
  name         text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  -- Corners as [longitude, latitude].
  ring         jsonb NOT NULL CHECK (jsonb_typeof(ring) = 'array' AND jsonb_array_length(ring) BETWEEN 3 AND 200),
  -- Listed homes inside when it was saved; NULL = no public address list there, or it didn't answer.
  known_doors  integer CHECK (known_doors >= 0),
  archived_at  timestamptz,
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, division, id),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

CREATE TABLE canvass_territory_people (
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division(),
  territory_id  uuid NOT NULL,
  user_id       uuid NOT NULL,
  PRIMARY KEY (tenant_id, territory_id, user_id),
  FOREIGN KEY (tenant_id, division, territory_id) REFERENCES canvass_territories (tenant_id, division, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id)
);

-- A rep's time out knocking. Location is saved with a door only while one of these is running.
CREATE TABLE canvass_sessions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL DEFAULT app.current_tenant(),
  division        text NOT NULL DEFAULT app.current_division(),
  user_id         uuid NOT NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  paused_at       timestamptz,
  paused_seconds  integer NOT NULL DEFAULT 0 CHECK (paused_seconds >= 0),
  ended_at        timestamptz,
  UNIQUE (tenant_id, division, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX canvass_sessions_one_open_idx ON canvass_sessions (tenant_id, division, user_id) WHERE ended_at IS NULL;

-- One row per door a company has touched. Untouched homes come from the public address list and aren't copied here.
CREATE TABLE canvass_doors (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL DEFAULT app.current_tenant(),
  division        text NOT NULL DEFAULT app.current_division(),
  address         text NOT NULL CHECK (length(address) BETWEEN 1 AND 160),
  address_key     text NOT NULL CHECK (length(address_key) BETWEEN 1 AND 200),
  city            text NOT NULL DEFAULT '' CHECK (length(city) <= 80),
  state           text NOT NULL DEFAULT '' CHECK (state = '' OR state ~ '^[A-Z]{2}$'),
  zip             text NOT NULL DEFAULT '' CHECK (zip = '' OR zip ~ '^[0-9]{5}$'),
  latitude        double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude       double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  -- The latest outcome. Every visit stays in canvass_visits.
  status          text NOT NULL,
  status_at       timestamptz NOT NULL,
  last_visit_by   uuid NOT NULL,
  follow_up_on    date,
  -- Set by any rep, cleared only by a manager, and never cleared by a later or older visit.
  do_not_knock_at timestamptz,
  dnk_cleared_at  timestamptz,
  -- The job this door became, and who earned it. Never changed when the job is reassigned.
  job_id          uuid,
  converted_by    uuid,
  converted_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, division, id),
  UNIQUE (tenant_id, division, job_id),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  FOREIGN KEY (tenant_id, last_visit_by) REFERENCES memberships (tenant_id, user_id),
  CHECK ((job_id IS NULL) = (converted_at IS NULL))
);
CREATE INDEX canvass_doors_place_idx ON canvass_doors (tenant_id, division, latitude, longitude);
CREATE INDEX canvass_doors_address_idx ON canvass_doors (tenant_id, division, address_key);
CREATE INDEX canvass_doors_follow_up_idx ON canvass_doors (tenant_id, division, follow_up_on) WHERE follow_up_on IS NOT NULL;

-- Every encounter, kept forever. The id is made on the phone, so sending one twice saves it once.
CREATE TABLE canvass_visits (
  id            uuid NOT NULL,
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division(),
  door_id       uuid NOT NULL,
  user_id       uuid NOT NULL,
  territory_id  uuid,
  session_id    uuid,
  outcome       text NOT NULL,
  left_info     text CHECK (left_info IS NULL OR left_info IN ('door_hanger', 'business_card', 'company_info', 'nothing')),
  note          text CHECK (note IS NULL OR length(note) <= 1000),
  follow_up_on  date,
  -- The same rep's earlier tap at this door that this one fixes or adds to. Fixed ones aren't counted.
  corrects      uuid,
  happened_at   timestamptz NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  latitude      double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude     double precision CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m    real CHECK (accuracy_m >= 0),
  distance_m    real CHECK (distance_m >= 0),
  -- The phone was well away from the door, even allowing for GPS error. For a person to look at, nothing more.
  far           boolean NOT NULL DEFAULT false,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, division, door_id) REFERENCES canvass_doors (tenant_id, division, id),
  FOREIGN KEY (tenant_id, division, territory_id) REFERENCES canvass_territories (tenant_id, division, id),
  FOREIGN KEY (tenant_id, division, session_id) REFERENCES canvass_sessions (tenant_id, division, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id),
  FOREIGN KEY (tenant_id, corrects) REFERENCES canvass_visits (tenant_id, id)
);
CREATE INDEX canvass_visits_door_idx ON canvass_visits (tenant_id, door_id, happened_at DESC);
CREATE INDEX canvass_visits_time_idx ON canvass_visits (tenant_id, division, happened_at);
CREATE UNIQUE INDEX canvass_visits_corrects_idx ON canvass_visits (tenant_id, corrects) WHERE corrects IS NOT NULL;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['canvass_territories', 'canvass_territory_people', 'canvass_sessions', 'canvass_doors', 'canvass_visits']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY division_isolation ON %I FOR ALL TO app_user
         USING (tenant_id = app.current_tenant() AND division = app.current_division())
         WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division())', t);
    EXECUTE format('CREATE POLICY owner_all ON %I FOR ALL TO %I USING (true) WITH CHECK (true)', t, current_user);
  END LOOP;
  ALTER TABLE tenant_features ENABLE ROW LEVEL SECURITY;
  ALTER TABLE tenant_features FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON tenant_features FOR SELECT TO app_user USING (tenant_id = app.current_tenant());
  EXECUTE format('CREATE POLICY owner_all ON tenant_features FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;

GRANT SELECT ON tenant_features TO app_user;
GRANT SELECT, INSERT, UPDATE ON canvass_territories, canvass_sessions, canvass_doors TO app_user;
GRANT SELECT, INSERT, DELETE ON canvass_territory_people TO app_user;
-- Visits are never changed or removed by the app.
GRANT SELECT, INSERT ON canvass_visits TO app_user;
