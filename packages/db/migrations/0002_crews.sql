-- 0002: crew accounts by phone, crews and crew members, seat limits that exclude crew.
--
-- Crew members sign in with a phone number and a texted code, so a user needs
-- an email or a phone, not always an email. Most crews are subcontractors who may
-- work for several contractors: one phone number is one person, with a separate
-- membership in each contractor that invites them.

ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ADD COLUMN phone text CHECK (phone ~ '^\+1[2-9][0-9]{9}$');
ALTER TABLE users ADD CONSTRAINT users_email_or_phone CHECK (email IS NOT NULL OR phone IS NOT NULL);
CREATE UNIQUE INDEX users_phone_key ON users (phone);
GRANT SELECT (phone) ON users TO app_user;

CREATE TABLE crews (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  name              text NOT NULL CHECK (length(trim(name)) > 0),
  is_subcontractor  boolean NOT NULL DEFAULT true,
  active            boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX crews_tenant_idx ON crews (tenant_id);

-- A person on a crew. The membership (role 'crew') is what lets them sign in;
-- this row says which crew they work on. Composite keys keep both rows in one tenant.
CREATE TABLE crew_members (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  crew_id     uuid NOT NULL,
  user_id     uuid NOT NULL,
  is_lead     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, crew_id, user_id),
  FOREIGN KEY (tenant_id, crew_id) REFERENCES crews (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id)
);
CREATE INDEX crew_members_user_idx ON crew_members (tenant_id, user_id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crews', 'crew_members']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO app_user
         USING (tenant_id = app.current_tenant())
         WITH CHECK (tenant_id = app.current_tenant())', t);
    EXECUTE format(
      'CREATE POLICY owner_all ON %I FOR ALL TO PUBLIC
         USING (current_user <> ''app_user'') WITH CHECK (current_user <> ''app_user'')', t);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON crews TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON crew_members TO app_user;

-- Seat limits count office, sales and production users only. Crew logins are unlimited.
-- SECURITY DEFINER so the check can read the tenant's limit, which app_user cannot see.
CREATE OR REPLACE FUNCTION app.enforce_seat_limit() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  seat_limit integer;
  used integer;
BEGIN
  IF NEW.role = 'crew' OR NEW.status = 'disabled' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.role <> 'crew' AND OLD.status <> 'disabled' THEN
    RETURN NEW; -- already holding a seat
  END IF;
  -- Lock the tenant row so two invites at once cannot both take the last seat.
  SELECT user_limit INTO seat_limit FROM tenants WHERE id = NEW.tenant_id FOR UPDATE;
  SELECT count(*) INTO used FROM memberships
   WHERE tenant_id = NEW.tenant_id AND role <> 'crew' AND status <> 'disabled'
     AND user_id <> NEW.user_id;
  IF used >= seat_limit THEN
    RAISE EXCEPTION 'seat limit reached: % office users allowed', seat_limit
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION app.enforce_seat_limit() FROM PUBLIC;

CREATE TRIGGER memberships_seat_limit
  BEFORE INSERT OR UPDATE OF role, status ON memberships
  FOR EACH ROW EXECUTE FUNCTION app.enforce_seat_limit();
