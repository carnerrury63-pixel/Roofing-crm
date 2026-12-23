-- 0050: monthly sales goals. One for the whole company (user_id NULL) and one per salesperson, per division.
-- The same goal applies every month until the owner changes it.

CREATE TABLE sales_goals (
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division(),
  user_id       uuid,
  monthly_cents bigint NOT NULL CHECK (monthly_cents > 0 AND monthly_cents <= 10000000000),
  updated_by    uuid,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id)
);
CREATE UNIQUE INDEX sales_goals_one_idx ON sales_goals (tenant_id, division, COALESCE(user_id, '00000000-0000-0000-0000-000000000000'::uuid));

ALTER TABLE sales_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_goals FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON sales_goals FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON sales_goals FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales_goals TO app_user;
