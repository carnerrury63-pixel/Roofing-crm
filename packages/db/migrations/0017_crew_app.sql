-- 0017: the crew phone app. Sign-in links the office hands to a crew member (texting is
-- off until a provider is approved), install steps the crew checks off, and the photos,
-- notes and issues they send from the roof.

-- One-time sign-in link for a crew member. Only a hash of the token is stored. Using it
-- starts a 30-day session on that phone. Never readable by app_user.
CREATE TABLE crew_signin_links (
  token_hash  text PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants (id),
  user_id     uuid NOT NULL,
  created_by  uuid,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id)
);
CREATE INDEX crew_signin_links_user_idx ON crew_signin_links (tenant_id, user_id);
REVOKE ALL ON crew_signin_links FROM app_user;

ALTER TABLE sessions DROP CONSTRAINT sessions_method_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_method_check
  CHECK (method IN ('password', 'phone_code', 'platform_switch', 'crew_link'));

-- Install steps done on a job. Unchecking deletes the row, and the audit log keeps the history.
CREATE TABLE job_steps (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  job_id      uuid NOT NULL,
  step        text NOT NULL CHECK (step IN ('tear_off', 'dry_in', 'shingles', 'flashing', 'cleanup', 'final_walk')),
  done_by     uuid,
  done_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id, step),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);

-- Notes and issues from the field. The office marks them seen.
CREATE TABLE job_field_notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  job_id      uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('note', 'decking', 'extra_sheets', 'other')),
  sheets      integer CHECK (sheets IS NULL OR (sheets > 0 AND sheets <= 500)),
  body        text NOT NULL DEFAULT '' CHECK (length(body) <= 1000),
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  seen_at     timestamptz,
  seen_by     uuid,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  CHECK ((kind = 'extra_sheets') = (sheets IS NOT NULL)),
  CHECK (kind <> 'note' OR length(trim(body)) > 0)
);
CREATE INDEX job_field_notes_job_idx ON job_field_notes (tenant_id, job_id, created_at DESC);

-- Job photos, shrunk on the phone before upload. Kept in the database until FieldCam
-- moves photos to file storage.
CREATE TABLE job_photos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  job_id      uuid NOT NULL,
  step        text CHECK (step IS NULL OR step IN ('tear_off', 'dry_in', 'shingles', 'flashing', 'cleanup', 'final_walk')),
  caption     text NOT NULL DEFAULT '' CHECK (length(caption) <= 200),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes       bytea NOT NULL CHECK (octet_length(bytes) <= 1572864),
  taken_by    uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);
CREATE INDEX job_photos_job_idx ON job_photos (tenant_id, job_id, created_at DESC);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_steps', 'job_field_notes', 'job_photos']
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

GRANT SELECT, INSERT, DELETE ON job_steps TO app_user;
GRANT SELECT, INSERT ON job_field_notes TO app_user;
GRANT UPDATE (seen_at, seen_by) ON job_field_notes TO app_user;
GRANT SELECT, INSERT, DELETE ON job_photos TO app_user;
