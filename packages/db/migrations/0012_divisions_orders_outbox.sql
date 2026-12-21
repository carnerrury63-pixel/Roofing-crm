-- 0012: purchase orders and the outbox join the divisions.
--
-- 0011_divisions (divisions, division-level security, same-division links) and
-- 0011_orders_outbox (purchase orders, outbox) were written at the same time, so the
-- orders and outbox tables came without a division. This adds it, the same way:
-- existing rows go to Roofing, row-level security requires the tenant AND the division,
-- and links stay inside one division.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['purchase_orders', 'outbox']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN division text NOT NULL DEFAULT ''roofing''', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN division SET DEFAULT app.current_division()', t);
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

ALTER TABLE quotes ADD CONSTRAINT quotes_division_id_key UNIQUE (tenant_id, division, id);
ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_division_id_key UNIQUE (tenant_id, division, id);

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
