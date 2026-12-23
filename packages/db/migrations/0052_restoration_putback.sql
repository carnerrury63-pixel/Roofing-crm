-- 0052: Restoration put-back (reconstruction after mitigation) for insurance work.
--
-- * job_mitigation: the company that did the dry-out, and when it was done.
-- * job_access: how the crew gets in (lockbox, alarm, pets, whether the family is living there).
-- * job_work_days: the multi-day work schedule, one row per day and trade, with an arrival window.
-- * restoration_prices / restoration_estimate_settings: the company's own prices, overhead and
--   profit, and tax, used to build the estimate from the room scans.
-- * Appointments get a "final walkthrough" kind; the Outbox gets the night-before homeowner text.
--
-- Every table is Restoration-only, with the same division security as the rest of the app.

CREATE TABLE job_mitigation (
  tenant_id       uuid NOT NULL DEFAULT app.current_tenant(),
  division        text NOT NULL DEFAULT app.current_division() CHECK (division = 'restoration'),
  job_id          uuid NOT NULL,
  company         text NOT NULL DEFAULT '' CHECK (length(company) <= 120),
  contact_name    text NOT NULL DEFAULT '' CHECK (length(contact_name) <= 80),
  phone           text NOT NULL DEFAULT '' CHECK (length(phone) <= 20),
  email           text NOT NULL DEFAULT '' CHECK (length(email) <= 320),
  their_job_number text NOT NULL DEFAULT '' CHECK (length(their_job_number) <= 60),
  started_on      date,
  dry_on          date,
  notes           text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  updated_by      uuid,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  CHECK (dry_on IS NULL OR started_on IS NULL OR dry_on >= started_on),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);

CREATE TABLE job_access (
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division() CHECK (division = 'restoration'),
  job_id        uuid NOT NULL,
  occupied      boolean,
  lockbox       text NOT NULL DEFAULT '' CHECK (length(lockbox) <= 120),
  alarm         text NOT NULL DEFAULT '' CHECK (length(alarm) <= 200),
  pets          text NOT NULL DEFAULT '' CHECK (length(pets) <= 200),
  parking       text NOT NULL DEFAULT '' CHECK (length(parking) <= 200),
  notes         text NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  updated_by    uuid,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, job_id),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);

CREATE TABLE job_work_days (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant(),
  division      text NOT NULL DEFAULT app.current_division() CHECK (division = 'restoration'),
  job_id        uuid NOT NULL,
  day           date NOT NULL,
  trade         text NOT NULL CHECK (trade IN ('demo', 'drywall', 'paint', 'flooring', 'trim', 'tile', 'doors', 'cabinets', 'cleanup', 'other')),
  crew_id       uuid,
  arrive_from   time NOT NULL DEFAULT '08:00',
  arrive_to     time NOT NULL DEFAULT '10:00',
  note          text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  status        text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled')),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, job_id, day, trade),
  CHECK (arrive_to > arrive_from),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  FOREIGN KEY (tenant_id, division, crew_id) REFERENCES crews (tenant_id, division, id)
);
CREATE INDEX job_work_days_day_idx ON job_work_days (tenant_id, day) WHERE status <> 'cancelled';

CREATE TABLE restoration_prices (
  tenant_id      uuid NOT NULL DEFAULT app.current_tenant(),
  division       text NOT NULL DEFAULT app.current_division() CHECK (division = 'restoration'),
  sku            text NOT NULL CHECK (sku ~ '^[A-Z0-9-]{2,32}$'),
  material_cents integer NOT NULL CHECK (material_cents BETWEEN 0 AND 10000000),
  labor_cents    integer NOT NULL CHECK (labor_cents BETWEEN 0 AND 10000000),
  updated_by     uuid,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, sku),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

CREATE TABLE restoration_estimate_settings (
  tenant_id     uuid NOT NULL DEFAULT app.current_tenant() PRIMARY KEY,
  division      text NOT NULL DEFAULT app.current_division() CHECK (division = 'restoration'),
  overhead_pct  numeric(5,2) NOT NULL DEFAULT 10 CHECK (overhead_pct BETWEEN 0 AND 50),
  profit_pct    numeric(5,2) NOT NULL DEFAULT 10 CHECK (profit_pct BETWEEN 0 AND 50),
  tax_pct       numeric(5,3) NOT NULL DEFAULT 0 CHECK (tax_pct BETWEEN 0 AND 20),
  updated_by    uuid,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, division) REFERENCES tenant_divisions (tenant_id, division)
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_mitigation', 'job_access', 'job_work_days', 'restoration_prices', 'restoration_estimate_settings']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY division_isolation ON %I FOR ALL TO app_user
         USING (tenant_id = app.current_tenant() AND division = app.current_division())
         WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division())', t);
    EXECUTE format(
      'CREATE POLICY owner_all ON %I FOR ALL TO PUBLIC
         USING (current_user <> ''app_user'') WITH CHECK (current_user <> ''app_user'')', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO app_user', t);
  END LOOP;
END
$$;
GRANT DELETE ON restoration_prices TO app_user;

-- Final walkthrough with the homeowner (and adjuster, if they come).
ALTER TABLE appointments DROP CONSTRAINT appointments_kind_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_kind_check
  CHECK (kind IN ('inspection', 'estimate', 'presentation', 'adjuster', 'follow_up', 'walkthrough', 'other'));

-- The night-before text: who's coming tomorrow, for what, and when.
ALTER TABLE outbox DROP CONSTRAINT outbox_kind_check;
ALTER TABLE outbox ADD CONSTRAINT outbox_kind_check
  CHECK (kind IN ('homeowner_install_dates', 'supplier_po', 'supplier_rep_notice', 'homeowner_invoice',
                  'carrier_completion', 'claim_correspondence', 'homeowner_work_schedule'));
