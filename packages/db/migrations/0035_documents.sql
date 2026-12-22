-- 0035: each company's own signable documents (no limit on how many), and the copies signed on jobs.
-- A PDF a company uploads is never changed: a new version is a new document. Signed copies freeze their text.
CREATE TABLE document_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL DEFAULT app.current_tenant(),
  division    text NOT NULL DEFAULT app.current_division(),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  kind        text NOT NULL CHECK (kind IN ('text', 'pdf')),
  body        text CHECK (body IS NULL OR length(body) <= 50000),
  pdf         bytea CHECK (pdf IS NULL OR octet_length(pdf) <= 4194304),
  pdf_name    text CHECK (pdf_name IS NULL OR length(pdf_name) <= 200),
  pdf_pages   integer CHECK (pdf_pages IS NULL OR pdf_pages BETWEEN 1 AND 500),
  company_signs boolean NOT NULL DEFAULT false,
  is_contract boolean NOT NULL DEFAULT false,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((kind = 'text' AND body IS NOT NULL AND pdf IS NULL) OR (kind = 'pdf' AND pdf IS NOT NULL))
);
-- One contract per company side at a time.
CREATE UNIQUE INDEX document_templates_one_contract ON document_templates (tenant_id, division)
  WHERE is_contract AND archived_at IS NULL;

CREATE TABLE job_documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL DEFAULT app.current_tenant(),
  division            text NOT NULL DEFAULT app.current_division(),
  job_id              uuid NOT NULL,
  template_id         uuid NOT NULL,
  title               text NOT NULL,
  kind                text NOT NULL CHECK (kind IN ('text', 'pdf')),
  body                text CHECK (body IS NULL OR length(body) <= 60000),
  company_signs       boolean NOT NULL DEFAULT false,
  homeowner_name      text NOT NULL,
  homeowner_signature bytea CHECK (homeowner_signature IS NULL OR octet_length(homeowner_signature) <= 102400),
  homeowner_signed_name text,
  homeowner_signed_at timestamptz,
  company_signature   bytea CHECK (company_signature IS NULL OR octet_length(company_signature) <= 102400),
  company_signed_by   uuid,
  company_signed_name text,
  company_signed_at   timestamptz,
  created_by          uuid,
  created_at          timestamptz NOT NULL DEFAULT now(),
  voided_at           timestamptz,
  voided_by           uuid,
  void_reason         text CHECK (void_reason IS NULL OR length(void_reason) <= 300),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, division, job_id) REFERENCES jobs (tenant_id, division, id),
  FOREIGN KEY (tenant_id, template_id) REFERENCES document_templates (tenant_id, id),
  CHECK ((homeowner_signature IS NULL) = (homeowner_signed_at IS NULL)),
  CHECK ((company_signature IS NULL) = (company_signed_at IS NULL))
);
CREATE INDEX job_documents_job ON job_documents (tenant_id, job_id, created_at);

-- The agreement can carry the company's own contract instead of the starter terms.
ALTER TABLE job_agreements ADD COLUMN contract_template_id uuid;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_templates', 'job_documents'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY division_isolation ON %I FOR ALL TO app_user
      USING (tenant_id = app.current_tenant() AND division = app.current_division())
      WITH CHECK (tenant_id = app.current_tenant() AND division = app.current_division())$p$, t);
    EXECUTE format('CREATE POLICY owner_all ON %I FOR ALL TO %I USING (true) WITH CHECK (true)', t, current_user);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO app_user', t);
  END LOOP;
END
$$;
-- A template's title, text and contract flag can change; an uploaded PDF can't.
GRANT UPDATE (title, body, company_signs, is_contract, updated_at, archived_at) ON document_templates TO app_user;
GRANT UPDATE (homeowner_signature, homeowner_signed_name, homeowner_signed_at, company_signature, company_signed_by,
  company_signed_name, company_signed_at, voided_at, voided_by, void_reason) ON job_documents TO app_user;
