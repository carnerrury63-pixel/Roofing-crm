-- 0061: map points for job addresses, looked up for free from the US Census Bureau's address lookup.
-- Remembers when an address was tried so a bad or rural address isn't looked up again and again.
ALTER TABLE properties ADD COLUMN map_point_tried_at timestamptz;
ALTER TABLE properties ADD COLUMN map_point_result text
  CHECK (map_point_result IS NULL OR map_point_result IN ('found', 'not_found', 'error'));
CREATE INDEX properties_needs_map_point_idx ON properties (tenant_id)
  WHERE latitude IS NULL AND map_point_result IS DISTINCT FROM 'not_found';
