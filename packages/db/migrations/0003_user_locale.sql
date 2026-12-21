-- 0003: each person picks English or Spanish for their screens and messages.
-- It belongs to the person, not the contractor: a subcontractor who works for two
-- contractors keeps the same language in both.

ALTER TABLE users ADD COLUMN locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'es'));
GRANT SELECT (locale) ON users TO app_user;
