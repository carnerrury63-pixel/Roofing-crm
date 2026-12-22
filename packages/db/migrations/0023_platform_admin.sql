-- 0023: The person who owns the first company (the platform's owner) becomes platform staff,
-- so they can add new contractor companies from the app instead of running a script.
UPDATE users SET is_platform_admin = true
 WHERE id IN (
   SELECT m.user_id FROM memberships m JOIN tenants t ON t.id = m.tenant_id
    WHERE t.slug = 'your-roofing' AND m.role = 'owner'
 );
