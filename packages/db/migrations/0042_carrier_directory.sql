-- 0042: nationwide insurance carrier directory.
-- carrier_directory is shared by every company and edited only by platform admins. Each company's
-- own carriers (insurance_carriers) can now point at a directory carrier to add private overrides,
-- notes and favorites, or stand alone as a local carrier. Claims gain field and desk adjusters,
-- status, follow-up and a communication log. Customer and claim data stay private to each company.
-- Unverified contact details are left NULL: nothing is guessed.

CREATE TABLE carrier_directory (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                  text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  display_name          text NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 100),
  legal_name            text CHECK (legal_name IS NULL OR length(legal_name) <= 160),
  parent_company        text CHECK (parent_company IS NULL OR length(parent_company) <= 160),
  subsidiaries          text[] NOT NULL DEFAULT '{}',
  alt_names             text[] NOT NULL DEFAULT '{}',
  legacy_names          text[] NOT NULL DEFAULT '{}',
  naic_code             text CHECK (naic_code IS NULL OR naic_code ~ '^[0-9]{5}$'),
  logo_url              text CHECK (logo_url IS NULL OR logo_url ~ '^https://'),
  -- Phones are stored as 10 digits (US); menu or extension steps are kept separately.
  claims_phone          text CHECK (claims_phone IS NULL OR claims_phone ~ '^[2-9][0-9]{9}$'),
  claims_phone_note     text CHECK (claims_phone_note IS NULL OR length(claims_phone_note) <= 200),
  existing_claims_phone text CHECK (existing_claims_phone IS NULL OR existing_claims_phone ~ '^[2-9][0-9]{9}$'),
  customer_service_phone text CHECK (customer_service_phone IS NULL OR customer_service_phone ~ '^[2-9][0-9]{9}$'),
  claims_fax            text CHECK (claims_fax IS NULL OR claims_fax ~ '^[2-9][0-9]{9}$'),
  -- Each email is only for what its name says. A new-claim address is never used for documents.
  new_claim_email       text CHECK (new_claim_email IS NULL OR new_claim_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  existing_claim_email  text CHECK (existing_claim_email IS NULL OR existing_claim_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  documentation_email   text CHECK (documentation_email IS NULL OR documentation_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  supplement_email      text CHECK (supplement_email IS NULL OR supplement_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  coc_email             text CHECK (coc_email IS NULL OR coc_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  claims_url            text CHECK (claims_url IS NULL OR claims_url ~ '^https://'),
  portal_url            text CHECK (portal_url IS NULL OR portal_url ~ '^https://'),
  mailing_address       text CHECK (mailing_address IS NULL OR length(mailing_address) <= 300),
  states                text[] NOT NULL DEFAULT '{}',
  hours                 text CHECK (hours IS NULL OR length(hours) <= 200),
  instructions          text CHECK (instructions IS NULL OR length(instructions) <= 2000),
  source_url            text CHECK (source_url IS NULL OR source_url ~ '^https://'),
  source_note           text CHECK (source_note IS NULL OR length(source_note) <= 300),
  verified_on           date,
  verification_status   text NOT NULL DEFAULT 'unverified'
                        CHECK (verification_status IN ('verified', 'researched', 'needs_review', 'unverified')),
  active                boolean NOT NULL DEFAULT true,
  merged_into           uuid REFERENCES carrier_directory (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            uuid
);
CREATE UNIQUE INDEX carrier_directory_name_idx ON carrier_directory (lower(display_name)) WHERE active;

-- Every change to a directory carrier: who, when, what changed and on what source.
CREATE TABLE carrier_directory_history (
  id          bigserial PRIMARY KEY,
  carrier_id  uuid NOT NULL REFERENCES carrier_directory (id),
  changed_by  uuid,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  action      text NOT NULL CHECK (action IN ('seeded', 'edited', 'verified', 'flagged', 'archived', 'restored', 'merged', 'imported', 'report_approved')),
  changes     jsonb NOT NULL DEFAULT '{}',
  source      text CHECK (source IS NULL OR length(source) <= 300)
);
CREATE INDEX carrier_directory_history_idx ON carrier_directory_history (carrier_id, changed_at DESC);

-- "This number is wrong" reports from companies, for platform review. A report holds no customer data.
CREATE TABLE carrier_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  carrier_id  uuid NOT NULL REFERENCES carrier_directory (id),
  user_id     uuid,
  field       text NOT NULL CHECK (field IN ('claims_phone', 'email', 'website', 'address', 'name', 'other')),
  note        text NOT NULL CHECK (length(note) BETWEEN 1 AND 1000),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'dismissed')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX carrier_reports_open_idx ON carrier_reports (status, created_at DESC);

-- Companies read the directory; only platform admins (the owner role) change it.
ALTER TABLE carrier_directory ENABLE ROW LEVEL SECURITY;
ALTER TABLE carrier_directory FORCE ROW LEVEL SECURITY;
CREATE POLICY read_all ON carrier_directory FOR SELECT TO app_user USING (true);
ALTER TABLE carrier_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE carrier_reports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_reports ON carrier_reports FOR ALL TO app_user
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
DO $$
BEGIN
  EXECUTE format('CREATE POLICY owner_all ON carrier_directory FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY owner_all ON carrier_reports FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END
$$;
REVOKE ALL ON carrier_directory, carrier_directory_history, carrier_reports FROM PUBLIC;
GRANT SELECT ON carrier_directory TO app_user;
GRANT SELECT, INSERT ON carrier_reports TO app_user;

-- A company's carrier: a private override of a directory carrier (directory_id set), or a local one.
ALTER TABLE insurance_carriers ADD COLUMN directory_id uuid REFERENCES carrier_directory (id);
ALTER TABLE insurance_carriers ADD COLUMN claims_phone text CHECK (claims_phone IS NULL OR claims_phone ~ '^[2-9][0-9]{9}$');
ALTER TABLE insurance_carriers ADD COLUMN claims_phone_note text CHECK (claims_phone_note IS NULL OR length(claims_phone_note) <= 200);
ALTER TABLE insurance_carriers ADD COLUMN documentation_email text CHECK (documentation_email IS NULL OR documentation_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
ALTER TABLE insurance_carriers ADD COLUMN supplement_email text CHECK (supplement_email IS NULL OR supplement_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');
ALTER TABLE insurance_carriers ADD COLUMN claims_url text CHECK (claims_url IS NULL OR claims_url ~ '^https://');
ALTER TABLE insurance_carriers ADD COLUMN local_office text CHECK (local_office IS NULL OR length(local_office) <= 300);
ALTER TABLE insurance_carriers ADD COLUMN notes text CHECK (notes IS NULL OR length(notes) <= 2000);
ALTER TABLE insurance_carriers ADD COLUMN favorite boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX insurance_carriers_directory_idx ON insurance_carriers (tenant_id, division, directory_id)
  WHERE active AND directory_id IS NOT NULL;

-- A company's preferred adjusters and regional office contacts for a carrier.
CREATE TABLE carrier_contacts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  carrier_id  uuid NOT NULL,
  name        text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  role        text NOT NULL DEFAULT 'adjuster' CHECK (role IN ('field_adjuster', 'desk_adjuster', 'adjuster', 'office', 'other')),
  phone       text CHECK (phone IS NULL OR phone ~ '^[2-9][0-9]{9}$'),
  email       text CHECK (email IS NULL OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  area        text CHECK (area IS NULL OR length(area) <= 120),
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, division, carrier_id) REFERENCES insurance_carriers (tenant_id, division, id)
);

-- The claim: which directory carrier (and the real underwriter), both adjusters, status and follow-up.
ALTER TABLE job_claims ADD COLUMN directory_carrier_id uuid REFERENCES carrier_directory (id);
ALTER TABLE job_claims ADD COLUMN underwriter text NOT NULL DEFAULT '' CHECK (length(underwriter) <= 120);
ALTER TABLE job_claims ADD COLUMN cause_of_loss text NOT NULL DEFAULT '' CHECK (cause_of_loss IN ('', 'hail', 'wind', 'hail_wind', 'tree', 'fire', 'water', 'other'));
ALTER TABLE job_claims ADD COLUMN desk_adjuster_name text NOT NULL DEFAULT '' CHECK (length(desk_adjuster_name) <= 80);
ALTER TABLE job_claims ADD COLUMN desk_adjuster_phone text NOT NULL DEFAULT '' CHECK (length(desk_adjuster_phone) <= 20);
ALTER TABLE job_claims ADD COLUMN desk_adjuster_email text NOT NULL DEFAULT '' CHECK (length(desk_adjuster_email) <= 320);
ALTER TABLE job_claims ADD COLUMN supplement_contact text NOT NULL DEFAULT '' CHECK (length(supplement_contact) <= 200);
ALTER TABLE job_claims ADD COLUMN docs_to text NOT NULL DEFAULT '' CHECK (length(docs_to) <= 320);
ALTER TABLE job_claims ADD COLUMN assigned_user_id uuid;
ALTER TABLE job_claims ADD COLUMN adjuster_meeting_on date;
ALTER TABLE job_claims ADD COLUMN status text NOT NULL DEFAULT 'open'
  CHECK (status IN ('open', 'filed', 'inspection_set', 'inspected', 'approved', 'partial', 'denied', 'supplement', 'appraisal', 'closed'));
ALTER TABLE job_claims ADD COLUMN notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000);
ALTER TABLE job_claims ADD COLUMN next_follow_up date;

-- Every call, email, note and update on a claim, in order. A tapped phone link is logged as "dialer opened",
-- never as a completed call.
CREATE TABLE claim_communications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  job_id      uuid NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('dialer_opened', 'call_carrier', 'call_adjuster', 'email', 'note', 'claim_update',
                                            'docs_requested', 'appointment', 'supplement', 'follow_up', 'payment')),
  with_whom   text CHECK (with_whom IS NULL OR length(with_whom) <= 120),
  outcome     text CHECK (outcome IS NULL OR outcome IN ('reached', 'voicemail', 'no_answer', 'wrong_number', 'sent', 'received')),
  notes       text CHECK (notes IS NULL OR length(notes) <= 4000),
  follow_up_on date,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id)
);
CREATE INDEX claim_communications_job_idx ON claim_communications (tenant_id, job_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['carrier_contacts', 'claim_communications']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY division_isolation ON %I FOR ALL TO app_user
      USING (tenant_id = app.current_tenant() AND division = app.current_division())
      WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division())', t);
    EXECUTE format('CREATE POLICY owner_all ON %I FOR ALL TO %I USING (true) WITH CHECK (true)', t, current_user);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO app_user', t);
  END LOOP;
END
$$;
