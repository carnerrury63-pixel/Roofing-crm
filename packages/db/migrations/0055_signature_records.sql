-- 0055: a record of every electronic signature, kept to show who signed what, when, where and how.
-- Written once and never changed: the signer's agreement to sign electronically (and the exact words they agreed
-- to), the time, the device's network address and browser, the device's location when the signer allowed it, and
-- fingerprints of exactly what was signed and of the signature itself.

CREATE TABLE signature_records (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL DEFAULT app.current_tenant(),
  division         text NOT NULL DEFAULT app.current_division(),
  job_id           uuid NOT NULL,
  subject          text NOT NULL CHECK (subject IN ('agreement', 'document', 'certificate')),
  subject_id       uuid NOT NULL,
  signer_role      text NOT NULL CHECK (signer_role IN ('homeowner', 'company', 'rep')),
  signer_name      text NOT NULL CHECK (length(signer_name) BETWEEN 1 AND 160),
  signed_at        timestamptz NOT NULL DEFAULT now(),
  signed_remotely  boolean NOT NULL DEFAULT false,
  consent_version  text NOT NULL CHECK (length(consent_version) <= 20),
  consent_text     text NOT NULL CHECK (length(consent_text) <= 2000),
  ip               text CHECK (ip IS NULL OR length(ip) <= 64),
  user_agent       text CHECK (user_agent IS NULL OR length(user_agent) <= 400),
  time_zone        text CHECK (time_zone IS NULL OR length(time_zone) <= 64),
  location         text NOT NULL CHECK (location IN ('shared', 'denied', 'unavailable')),
  latitude         numeric(9, 6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude        numeric(9, 6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  accuracy_m       integer CHECK (accuracy_m IS NULL OR accuracy_m BETWEEN 0 AND 100000),
  content_sha256   text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  signature_sha256 text NOT NULL CHECK (signature_sha256 ~ '^[0-9a-f]{64}$'),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  CHECK ((location = 'shared') = (latitude IS NOT NULL AND longitude IS NOT NULL))
);
CREATE INDEX signature_records_subject_idx ON signature_records (tenant_id, subject, subject_id, signed_at);

ALTER TABLE signature_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE signature_records FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON signature_records FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON signature_records FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
-- Never changed or removed once written.
GRANT SELECT, INSERT ON signature_records TO app_user;
