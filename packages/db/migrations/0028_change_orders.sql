-- 0028: change orders. Work added or taken off after the sale, each with the homeowner's approval date.
-- The job's contract price is the sold price plus every live change order. Never edited, only voided,
-- so the history of what was agreed stays intact. Commission and override follow each change at the
-- quote's rates, frozen on the row.

CREATE TABLE job_change_orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL DEFAULT app.current_tenant(),
  division         text NOT NULL DEFAULT app.current_division(),
  job_id           uuid NOT NULL,
  number           integer NOT NULL CHECK (number > 0),
  description      text NOT NULL CHECK (length(description) BETWEEN 3 AND 300),
  -- Positive adds to the contract, negative takes off.
  price_cents      integer NOT NULL CHECK (price_cents <> 0 AND price_cents BETWEEN -100000000 AND 100000000),
  -- What the change is expected to cost the company (materials and labor), for planned profit.
  cost_cents       integer NOT NULL DEFAULT 0 CHECK (cost_cents BETWEEN -100000000 AND 100000000),
  commission_cents integer NOT NULL DEFAULT 0,
  override_cents   integer NOT NULL DEFAULT 0,
  approved_on      date NOT NULL,
  created_by       uuid,
  voided_at        timestamptz,
  voided_by        uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, job_id, number),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);
CREATE INDEX job_change_orders_job_idx ON job_change_orders (tenant_id, job_id);

ALTER TABLE job_change_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_change_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY division_isolation ON job_change_orders FOR ALL TO app_user
  USING (tenant_id = app.current_tenant() AND division = app.current_division())
  WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division());
DO $$
BEGIN
  -- The owner's see-everything rule, for the owner role only (see 0026).
  EXECUTE format('CREATE POLICY owner_all ON job_change_orders FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
GRANT SELECT, INSERT ON job_change_orders TO app_user;
GRANT UPDATE (voided_at, voided_by) ON job_change_orders TO app_user;

-- The price the job sold at, before change orders. The contract price is this plus live change orders.
ALTER TABLE jobs ADD COLUMN base_price_cents integer CHECK (base_price_cents IS NULL OR base_price_cents >= 0);
UPDATE jobs SET base_price_cents = price_cents WHERE price_cents IS NOT NULL;
