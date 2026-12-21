-- 0012: divisions (Roofing, Restoration) inside one contractor.
--
-- One company, one login, one bank account, but each division is a separate business:
-- its own customers, jobs, crews, suppliers, price lists, options and statuses.
--
-- Isolation model (on top of tenant isolation from 0001)
--   * Every division-scoped table has a division column and forced row-level security
--     that requires BOTH tenant_id = app.current_tenant() AND division = app.current_division().
--   * If app.division is not set, app.current_division() is NULL and division-scoped
--     tables return nothing: a missing division never means "all divisions".
--   * Links between rows (job -> customer, job -> crew, ...) include the division in the
--     foreign key, so a Restoration job can never point at a Roofing customer, even by id.
--   * Searching across divisions goes only through app.search_all_divisions(), which checks
--     the person's own "search all divisions" switch in the database and writes an audit entry.
--
-- Shared across divisions: people and memberships, company settings and branding, markets,
-- shifts and location points (a person has one shift no matter which division they work),
-- job numbers (one company-wide sequence, so #1042 is unique), audit log, API keys.

CREATE OR REPLACE FUNCTION app.current_division() RETURNS text
LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.division', true), '')
$$;

GRANT EXECUTE ON FUNCTION app.current_division() TO app_user;

-- ---------------------------------------------------------------------------
-- Which divisions a contractor has, and who can use each one
-- ---------------------------------------------------------------------------

CREATE TABLE tenant_divisions (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  division    text NOT NULL CHECK (division IN ('roofing', 'restoration')),
  label       text NOT NULL CHECK (length(trim(label)) > 0),
  active      boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, division)
);

CREATE TABLE membership_divisions (
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  user_id     uuid NOT NULL,
  division    text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id, division),
  FOREIGN KEY (tenant_id, user_id) REFERENCES memberships (tenant_id, user_id),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

-- The few people who get the unlocked search bar. Off for everyone except owners.
ALTER TABLE memberships ADD COLUMN can_search_all_divisions boolean NOT NULL DEFAULT false;

-- The division a signed-in session is working in. NULL until the person picks one.
ALTER TABLE sessions ADD COLUMN division text CHECK (division IS NULL OR division IN ('roofing', 'restoration'));

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenant_divisions', 'membership_divisions']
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

-- Turning divisions on and granting access is an owner-level (platform) action, audited.
GRANT SELECT ON tenant_divisions, membership_divisions TO app_user;

-- Every existing contractor is a roofing contractor today; everyone who works there keeps roofing.
INSERT INTO tenant_divisions (tenant_id, division, label, sort_order)
SELECT id, 'roofing', 'Roofing', 0 FROM tenants;
INSERT INTO membership_divisions (tenant_id, user_id, division)
SELECT tenant_id, user_id, 'roofing' FROM memberships;
UPDATE memberships SET can_search_all_divisions = true WHERE role = 'owner';

-- ---------------------------------------------------------------------------
-- Division column on every division-scoped table (measurements, quotes, POs and outbox included)
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers', 'properties', 'jobs', 'stage_events', 'job_checklist_marks', 'site_visits',
    'crews', 'crew_members', 'suppliers', 'supplier_reps', 'price_lists', 'price_list_items', 'shingle_options',
    'workflow_statuses', 'roof_measurements', 'quotes', 'purchase_orders', 'outbox']
  LOOP
    -- Existing rows are roofing; new rows take the division of the request that writes them.
    EXECUTE format('ALTER TABLE %I ADD COLUMN division text NOT NULL DEFAULT ''roofing''', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN division SET DEFAULT app.current_division()', t);
    -- The division must be one the contractor has.
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (tenant_id, division)
                      REFERENCES tenant_divisions (tenant_id, division)', t, t || '_division_fk');
    EXECUTE format('DROP POLICY tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY division_isolation ON %I FOR ALL TO app_user
         USING (tenant_id = app.current_tenant() AND division = app.current_division())
         WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division())', t);
  END LOOP;
END
$$;

-- Names and keys are unique within a division, not across the whole company.
ALTER TABLE suppliers DROP CONSTRAINT suppliers_tenant_id_name_key;
ALTER TABLE suppliers ADD CONSTRAINT suppliers_division_name_key UNIQUE (tenant_id, division, name);
ALTER TABLE shingle_options DROP CONSTRAINT shingle_options_tenant_id_key_key;
ALTER TABLE shingle_options ADD CONSTRAINT shingle_options_division_key_key UNIQUE (tenant_id, division, key);
ALTER TABLE workflow_statuses DROP CONSTRAINT workflow_statuses_tenant_id_key_key;
ALTER TABLE workflow_statuses ADD CONSTRAINT workflow_statuses_division_key_key UNIQUE (tenant_id, division, key);

-- ---------------------------------------------------------------------------
-- Links stay inside one division
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers', 'properties', 'jobs', 'workflow_statuses', 'crews', 'suppliers', 'price_lists',
    'roof_measurements', 'quotes', 'purchase_orders']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (tenant_id, division, id)', t, t || '_division_id_key');
  END LOOP;
END
$$;

ALTER TABLE properties ADD CONSTRAINT properties_customer_same_division
  FOREIGN KEY (tenant_id, division, customer_id) REFERENCES customers (tenant_id, division, id);

ALTER TABLE jobs
  ADD CONSTRAINT jobs_customer_same_division
    FOREIGN KEY (tenant_id, division, customer_id) REFERENCES customers (tenant_id, division, id),
  ADD CONSTRAINT jobs_property_same_division
    FOREIGN KEY (tenant_id, division, property_id) REFERENCES properties (tenant_id, division, id),
  ADD CONSTRAINT jobs_status_same_division
    FOREIGN KEY (tenant_id, division, status_id) REFERENCES workflow_statuses (tenant_id, division, id),
  ADD CONSTRAINT jobs_crew_same_division
    FOREIGN KEY (tenant_id, division, crew_id) REFERENCES crews (tenant_id, division, id),
  ADD CONSTRAINT jobs_supplier_same_division
    FOREIGN KEY (tenant_id, division, supplier_id) REFERENCES suppliers (tenant_id, division, id);

ALTER TABLE stage_events ADD CONSTRAINT stage_events_job_same_division
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id);

ALTER TABLE job_checklist_marks
  ADD CONSTRAINT job_checklist_marks_job_same_division
    FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  ADD CONSTRAINT job_checklist_marks_status_same_division
    FOREIGN KEY (tenant_id, division, status_id) REFERENCES workflow_statuses (tenant_id, division, id);

ALTER TABLE site_visits ADD CONSTRAINT site_visits_job_same_division
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id);

ALTER TABLE crew_members ADD CONSTRAINT crew_members_crew_same_division
  FOREIGN KEY (tenant_id, division, crew_id) REFERENCES crews (tenant_id, division, id);

ALTER TABLE supplier_reps ADD CONSTRAINT supplier_reps_supplier_same_division
  FOREIGN KEY (tenant_id, division, supplier_id) REFERENCES suppliers (tenant_id, division, id);

ALTER TABLE price_lists ADD CONSTRAINT price_lists_supplier_same_division
  FOREIGN KEY (tenant_id, division, supplier_id) REFERENCES suppliers (tenant_id, division, id);

ALTER TABLE price_list_items ADD CONSTRAINT price_list_items_list_same_division
  FOREIGN KEY (tenant_id, division, price_list_id) REFERENCES price_lists (tenant_id, division, id) ON DELETE CASCADE;

ALTER TABLE roof_measurements ADD CONSTRAINT roof_measurements_job_same_division
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id);

ALTER TABLE quotes
  ADD CONSTRAINT quotes_job_same_division
    FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  ADD CONSTRAINT quotes_measurement_same_division
    FOREIGN KEY (tenant_id, division, measurement_id) REFERENCES roof_measurements (tenant_id, division, id),
  ADD CONSTRAINT quotes_price_list_same_division
    FOREIGN KEY (tenant_id, division, price_list_id) REFERENCES price_lists (tenant_id, division, id);

ALTER TABLE purchase_orders
  ADD CONSTRAINT purchase_orders_job_same_division
    FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  ADD CONSTRAINT purchase_orders_supplier_same_division
    FOREIGN KEY (tenant_id, division, supplier_id) REFERENCES suppliers (tenant_id, division, id),
  ADD CONSTRAINT purchase_orders_quote_same_division
    FOREIGN KEY (tenant_id, division, quote_id) REFERENCES quotes (tenant_id, division, id);

-- An outbox message can have no job, but when it has one (or a PO) they're in its division.
ALTER TABLE outbox
  ADD CONSTRAINT outbox_job_same_division
    FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  ADD CONSTRAINT outbox_po_same_division
    FOREIGN KEY (tenant_id, division, purchase_order_id) REFERENCES purchase_orders (tenant_id, division, id);

-- Indexes for the division filter on the busy tables.
CREATE INDEX customers_division_name_idx ON customers (tenant_id, division, lower(name));
CREATE INDEX jobs_division_stage_idx ON jobs (tenant_id, division, stage);

-- ---------------------------------------------------------------------------
-- Search across divisions, for permitted people only
-- ---------------------------------------------------------------------------
--
-- Runs as the owner so it can see both divisions, but only inside the current tenant,
-- only for a person whose own membership has can_search_all_divisions, and every call
-- is written to the audit log. Returns a short result list, not full records: opening a
-- result means switching into that division, which needs access to it.

CREATE OR REPLACE FUNCTION app.search_all_divisions(searcher uuid, term text, max_rows integer DEFAULT 25)
RETURNS TABLE (
  division      text,
  job_id        uuid,
  job_number    integer,
  stage         text,
  customer_name text,
  phone         text,
  street        text,
  city          text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  tid uuid := app.current_tenant();
  cleaned text := left(trim(coalesce(term, '')), 100);
  pattern text;
  digits text;
BEGIN
  IF tid IS NULL THEN
    RAISE EXCEPTION 'no tenant in context';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM memberships m
     WHERE m.tenant_id = tid AND m.user_id = searcher AND m.status = 'active' AND m.can_search_all_divisions
  ) THEN
    RAISE EXCEPTION 'search across divisions is not allowed for this person' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF length(cleaned) < 2 THEN
    RETURN;
  END IF;

  INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
  VALUES (tid, searcher, 'search.all_divisions', 'search', NULL, jsonb_build_object('term', cleaned));

  pattern := '%' || replace(replace(replace(lower(cleaned), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  digits := regexp_replace(cleaned, '\D', '', 'g');

  RETURN QUERY
    SELECT j.division, j.id, j.job_number, j.stage, c.name, c.phone, p.street, p.city
      FROM jobs j
      JOIN customers c ON c.tenant_id = j.tenant_id AND c.id = j.customer_id
      JOIN properties p ON p.tenant_id = j.tenant_id AND p.id = j.property_id
     WHERE j.tenant_id = tid
       AND (lower(c.name) LIKE pattern
            OR lower(p.street) LIKE pattern
            OR lower(coalesce(c.email, '')) LIKE pattern
            OR (length(digits) >= 4 AND c.phone LIKE '%' || digits || '%')
            OR (length(digits) >= 3 AND j.job_number::text = digits))
     ORDER BY j.updated_at DESC
     LIMIT greatest(1, least(max_rows, 50));
END
$$;

REVOKE ALL ON FUNCTION app.search_all_divisions(uuid, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.search_all_divisions(uuid, text, integer) TO app_user;
