-- 0005: each contractor's markets, tax rates, suppliers and reps, versioned price lists,
-- shingle options, pricing settings and send switches.

CREATE TABLE markets (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  name               text NOT NULL CHECK (length(trim(name)) > 0),
  -- Sales tax on materials, as a fraction (0.0925 = 9.25%).
  material_tax_rate  numeric(6, 5) NOT NULL DEFAULT 0 CHECK (material_tax_rate >= 0 AND material_tax_rate < 0.2),
  -- Per-state rules (cancellation window, insurance gate) key off this.
  state              text NOT NULL CHECK (state ~ '^[A-Z]{2}$'),
  time_zone          text NOT NULL DEFAULT 'America/Chicago',
  active             boolean NOT NULL DEFAULT true,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);

CREATE TABLE suppliers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  name        text NOT NULL CHECK (length(trim(name)) > 0),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, name)
);

-- The person at a supplier branch who gets new orders, per market.
CREATE TABLE supplier_reps (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL DEFAULT app.current_tenant(),
  supplier_id  uuid NOT NULL,
  market_id    uuid NOT NULL,
  name         text NOT NULL,
  branch       text NOT NULL DEFAULT '',
  email        text CHECK (email IS NULL OR position('@' IN email) > 1),
  phone        text CHECK (phone IS NULL OR phone ~ '^\+1[2-9][0-9]{9}$'),
  active       boolean NOT NULL DEFAULT true,
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id),
  FOREIGN KEY (tenant_id, market_id) REFERENCES markets (tenant_id, id),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX supplier_reps_lookup_idx ON supplier_reps (tenant_id, supplier_id, market_id);

-- A supplier's price agreement for a date range. Renewing = a new version.
CREATE TABLE price_lists (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL DEFAULT app.current_tenant(),
  supplier_id     uuid NOT NULL,
  name            text NOT NULL,
  effective_from  date NOT NULL,
  effective_to    date NOT NULL CHECK (effective_to >= effective_from),
  is_sample       boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id)
);
CREATE INDEX price_lists_active_idx ON price_lists (tenant_id, supplier_id, effective_from, effective_to);

CREATE TABLE price_list_items (
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  price_list_id  uuid NOT NULL,
  item_number    text NOT NULL CHECK (length(trim(item_number)) > 0),
  description    text NOT NULL,
  unit_cents     integer NOT NULL CHECK (unit_cents >= 0),
  uom            text NOT NULL,
  note           text NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, price_list_id, item_number),
  FOREIGN KEY (tenant_id, price_list_id) REFERENCES price_lists (tenant_id, id) ON DELETE CASCADE
);

-- The shingle options offered on quotes (two by default), with the item chosen for each material role.
CREATE TABLE shingle_options (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant() REFERENCES tenants (id),
  key         text NOT NULL CHECK (key ~ '^[a-z0-9-]{1,40}$'),
  label       text NOT NULL,
  warranty    text NOT NULL DEFAULT '',
  items       jsonb NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  active      boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, key)
);

-- Pricing settings (rates, coverage, margin, deposit, finance), validated by the app.
-- Send switches: for each automatic message, 'auto' or 'approve'.
ALTER TABLE tenant_settings
  ADD COLUMN pricing jsonb,
  ADD COLUMN send_rules jsonb NOT NULL DEFAULT
    '{"homeowner_install_dates": "auto", "supplier_po": "auto", "supplier_rep_notice": "auto"}'::jsonb;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['markets', 'suppliers', 'supplier_reps', 'price_lists', 'price_list_items', 'shingle_options']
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
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO app_user', t);
  END LOOP;
END
$$;

-- Price list items are replaced wholesale on re-import of a draft list.
GRANT DELETE ON price_list_items TO app_user;
