-- 0019: FieldCam. Photos get a tag, a small preview, an optional "front of house" mark
-- (it opens the homeowner presentation), and a storage place. Today every photo lives in
-- the database; 'google_drive' is reserved for when a company connects its own Drive.

ALTER TABLE job_photos
  ADD COLUMN tag text NOT NULL DEFAULT 'progress'
    CHECK (tag IN ('front', 'before', 'damage', 'progress', 'after', 'other')),
  ADD COLUMN thumb bytea CHECK (thumb IS NULL OR octet_length(thumb) <= 131072),
  ADD COLUMN is_cover boolean NOT NULL DEFAULT false,
  ADD COLUMN storage text NOT NULL DEFAULT 'database' CHECK (storage IN ('database', 'google_drive')),
  ADD COLUMN external_id text CHECK (external_id IS NULL OR length(external_id) <= 200);

ALTER TABLE job_photos ALTER COLUMN bytes DROP NOT NULL;
ALTER TABLE job_photos ADD CONSTRAINT job_photos_has_file
  CHECK ((storage = 'database' AND bytes IS NOT NULL) OR (storage <> 'database' AND external_id IS NOT NULL));

-- One front-of-house photo per job.
CREATE UNIQUE INDEX job_photos_one_cover_idx ON job_photos (tenant_id, job_id) WHERE is_cover;
CREATE INDEX job_photos_recent_idx ON job_photos (tenant_id, division, created_at DESC);

GRANT UPDATE (tag, caption, is_cover) ON job_photos TO app_user;
