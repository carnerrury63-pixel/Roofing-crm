-- Purchase orders can be revised (a new revision replaces the old one) or cancelled.
-- Old revisions are kept, never edited, so the supplier history stays exact.
ALTER TABLE purchase_orders ADD COLUMN revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0 AND revision < 100);
ALTER TABLE purchase_orders ADD COLUMN status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replaced', 'cancelled'));
ALTER TABLE purchase_orders ADD COLUMN note text NOT NULL DEFAULT '' CHECK (length(note) <= 500);
ALTER TABLE purchase_orders ADD COLUMN replaced_by uuid;
ALTER TABLE purchase_orders ADD COLUMN closed_at timestamptz;
ALTER TABLE purchase_orders ADD COLUMN closed_by uuid;
ALTER TABLE purchase_orders ADD COLUMN cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) <= 300);

DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'purchase_orders'::regclass AND contype = 'u'
     AND pg_get_constraintdef(oid) = 'UNIQUE (tenant_id, po_number)';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE purchase_orders DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_number_revision_key UNIQUE (tenant_id, po_number, revision);
-- Only one open revision of a PO at a time.
CREATE UNIQUE INDEX purchase_orders_one_open ON purchase_orders (tenant_id, po_number) WHERE status = 'open';

GRANT UPDATE (status, replaced_by, closed_at, closed_by, cancel_reason) ON purchase_orders TO app_user;
