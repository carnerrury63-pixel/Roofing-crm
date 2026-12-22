-- 0026: the owner's see-everything rule applies to the owner role only.
--
-- Every tenant table had "owner_all USING (current_user <> 'app_user')" for all roles. Postgres ORs
-- it into the app_user's tenant rule, which stops the planner from using the tenant_id indexes:
-- every lookup read all companies' rows and filtered them, so the app slowed as companies were added.
-- Scoping the rule to the owner role (whoever runs migrations, the app's database owner) leaves
-- app_user with only "tenant_id = current tenant", which uses the indexes. Who can see what is unchanged.
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT n.nspname AS schema, c.relname AS tbl
      FROM pg_policy pol
      JOIN pg_class c ON c.oid = pol.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE pol.polname = 'owner_all'
  LOOP
    EXECUTE format('ALTER POLICY owner_all ON %I.%I TO %I USING (true) WITH CHECK (true)', p.schema, p.tbl, current_user);
  END LOOP;
END
$$;
