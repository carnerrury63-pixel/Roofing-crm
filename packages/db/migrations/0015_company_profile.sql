-- 0015: the company profile filled in during setup (contact details, founding year, service
-- areas, licenses, certifications, manufacturers, the company story) and the logo.
-- The logo is stored in the database (PNG, JPEG or WebP, up to 512 KB) so it costs nothing extra.

ALTER TABLE tenant_settings
  ADD COLUMN profile    jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN logo       bytea CHECK (logo IS NULL OR octet_length(logo) <= 524288),
  ADD COLUMN logo_type  text CHECK (logo_type IS NULL OR logo_type IN ('image/png', 'image/jpeg', 'image/webp')),
  ADD COLUMN logo_updated_at timestamptz,
  ADD CONSTRAINT tenant_settings_logo_pair CHECK ((logo IS NULL) = (logo_type IS NULL));

-- Which setup steps a company has finished, per division (products, warranty and financing
-- differ between Roofing and Restoration; the company profile and story are shared).
CREATE TABLE onboarding_steps (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  step        text NOT NULL CHECK (step ~ '^[a-z_]{1,40}$'),
  done_by     uuid,
  done_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, division, step),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);
ALTER TABLE onboarding_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_steps FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON onboarding_steps FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
CREATE POLICY owner_all ON onboarding_steps FOR ALL TO PUBLIC
  USING (current_user <> 'app_user') WITH CHECK (current_user <> 'app_user');
GRANT SELECT, INSERT, UPDATE ON onboarding_steps TO app_user;

-- A person's job title as the company writes it ("Project Manager", "Office Manager").
-- Separate from their role, which decides what they can see and do.
ALTER TABLE memberships ADD COLUMN title text NOT NULL DEFAULT '' CHECK (length(title) <= 60);
