-- 0049: the wide aerial photo behind the pin map, saved once when the address is found so moving the
-- map never depends on the photo service. Cleared when the measurement is done.
ALTER TABLE roof_scans ADD COLUMN map_photo bytea;
GRANT UPDATE (map_photo) ON roof_scans TO app_user;
