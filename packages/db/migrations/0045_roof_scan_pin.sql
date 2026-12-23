-- 0045: before measuring, a person taps the house on an aerial photo. Address lookups often land on
-- the street, so the closest roof can be a neighbor's.
ALTER TABLE roof_scans DROP CONSTRAINT IF EXISTS roof_scans_status_check;
ALTER TABLE roof_scans ADD CONSTRAINT roof_scans_status_check CHECK (status IN ('working', 'pin', 'done', 'failed'));
ALTER TABLE roof_scans
  -- Where the address lookup landed, and the half-width in meters of the photo around it.
  ADD COLUMN lon double precision CHECK (lon BETWEEN -180 AND 180),
  ADD COLUMN lat double precision CHECK (lat BETWEEN -90 AND 90),
  ADD COLUMN matched_address text CHECK (length(matched_address) <= 300),
  ADD COLUMN photo_radius real CHECK (photo_radius BETWEEN 10 AND 500),
  -- The pin, in meters east and north of that spot.
  ADD COLUMN pin_x real,
  ADD COLUMN pin_y real,
  ADD COLUMN pinned_by uuid,
  ADD COLUMN working_since timestamptz;
GRANT UPDATE (lon, lat, matched_address, photo_radius, pin_x, pin_y, pinned_by, working_since) ON roof_scans TO app_user;
