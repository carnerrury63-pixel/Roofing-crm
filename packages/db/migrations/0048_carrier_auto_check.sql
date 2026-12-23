-- 0048: the scheduled 90-day carrier check remembers when it last looked at each carrier and what it found,
-- so each daily run takes the carriers that have waited longest. It never changes contact details.
ALTER TABLE carrier_directory ADD COLUMN last_auto_check_on date;
ALTER TABLE carrier_directory ADD COLUMN last_auto_check_result text
  CHECK (last_auto_check_result IS NULL OR length(last_auto_check_result) <= 300);
