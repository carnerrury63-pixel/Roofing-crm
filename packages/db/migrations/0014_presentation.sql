-- 0014: each division's own presentation wording (why us, process, guarantees, product
-- highlights, financing example). Filled in during setup; the app has plain defaults until then.

CREATE TABLE presentation_content (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  content     jsonb NOT NULL,
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, division),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

ALTER TABLE presentation_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE presentation_content FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON presentation_content FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
CREATE POLICY owner_all ON presentation_content FOR ALL TO PUBLIC
  USING (current_user <> 'app_user') WITH CHECK (current_user <> 'app_user');

GRANT SELECT, INSERT, UPDATE ON presentation_content TO app_user;
