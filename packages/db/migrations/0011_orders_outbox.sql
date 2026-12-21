-- 0011: supplier purchase orders made at Sold, and the outbox every automatic message goes through.

CREATE TABLE purchase_orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  job_id         uuid NOT NULL,
  supplier_id    uuid NOT NULL,
  quote_id       uuid NOT NULL,
  po_number      integer NOT NULL,
  option_key     text NOT NULL,
  -- Frozen lines: role, item number, description, quantity, unit, unit and extended cents.
  lines          jsonb NOT NULL,
  total_cents    integer NOT NULL CHECK (total_cents >= 0),
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, po_number),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers (tenant_id, id),
  FOREIGN KEY (tenant_id, quote_id) REFERENCES quotes (tenant_id, id)
);
CREATE INDEX purchase_orders_job_idx ON purchase_orders (tenant_id, job_id, created_at DESC);

-- Nothing leaves the app except through here. Status says exactly where each message is.
--   waiting_approval: the contractor set this kind to "approve first"
--   ready:            approved or automatic, waiting for a sending service to be connected
--   needs_setup:      can't go yet (no contact, no rep set up); the reason says what's missing
--   sent / failed / cancelled
CREATE TABLE outbox (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  job_id         uuid,
  kind           text NOT NULL CHECK (kind IN ('homeowner_install_dates', 'supplier_po', 'supplier_rep_notice')),
  channel        text NOT NULL CHECK (channel IN ('email', 'sms')),
  to_name        text NOT NULL DEFAULT '',
  to_address     text,
  subject        text NOT NULL DEFAULT '',
  body           text NOT NULL,
  status         text NOT NULL CHECK (status IN ('waiting_approval', 'ready', 'needs_setup', 'sent', 'failed', 'cancelled')),
  reason         text NOT NULL DEFAULT '',
  purchase_order_id uuid,
  approved_by    uuid,
  approved_at    timestamptz,
  sent_at        timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES jobs (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_order_id) REFERENCES purchase_orders (tenant_id, id)
);
CREATE INDEX outbox_status_idx ON outbox (tenant_id, status, created_at DESC);
CREATE INDEX outbox_job_idx ON outbox (tenant_id, job_id);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchase_orders', 'outbox']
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

GRANT SELECT, INSERT ON purchase_orders TO app_user;
GRANT SELECT, INSERT ON outbox TO app_user;
GRANT UPDATE (status, reason, approved_by, approved_at, sent_at, to_address) ON outbox TO app_user;
