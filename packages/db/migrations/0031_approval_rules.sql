-- 0031: each company's money and approval rules (who overrides, discounts, credits, refunds). Null = defaults.
ALTER TABLE tenant_settings ADD COLUMN approval_rules jsonb;
