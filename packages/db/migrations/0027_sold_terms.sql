-- 0027: the price a job was actually sold at, when it differs from the quoted price.
-- Null means the job sold at the quoted price. When set, it freezes the selling price, the commission
-- and override that follow it, the profit, and (below the profit floor) who approved it and why.
ALTER TABLE jobs ADD COLUMN sold_terms jsonb;
