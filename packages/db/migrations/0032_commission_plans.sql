-- 0032: commission plans. Each company's plan (null = the Pricing commission % on the contract), who found
-- each lead (the company or the salesperson), and the commission frozen on a job at the sale.
ALTER TABLE tenant_settings ADD COLUMN commission_plan jsonb;
ALTER TABLE jobs ADD COLUMN lead_origin text NOT NULL DEFAULT 'company' CHECK (lead_origin IN ('company', 'self'));
ALTER TABLE jobs ADD COLUMN commission_terms jsonb;
