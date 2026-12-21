# Re-Roof platform

Multi-tenant, white-label Re-Roof SaaS for roofing contractors: Roofing CRM, Books, FieldCam, Operations and the satellite tools, rebuilt from the prototypes.

## Status

Phase 3, foundation step 1: database, tenant isolation, job numbers, theme. No app screens yet.

## Layout

| Path             | What it is                                                       |
| ---------------- | ---------------------------------------------------------------- |
| `packages/db`    | Migrations, tenant-scoped data layer, onboarding, job numbers    |
| `packages/theme` | Generic default branding, tenant branding, color contrast checks |
| `test-support`   | Throwaway Postgres for tests, two-tenant fixtures                |

## How tenant isolation works

- Every tenant table has `tenant_id` and forced row-level security.
- App code only gets tenant data through `db.withTenant(tenantId, fn)`, which runs one transaction as the restricted `app_user` role with `app.tenant_id` set.
- No tenant in context means no rows. Writes into another tenant are rejected by the database.
- `db.platform(fn)` is owner-level, for login, onboarding and platform admin only.

## Commands

```bash
npm install
npm run check     # type check, lint, format check, tests
npm test          # tests only (starts a local Postgres automatically)
```

Set `TEST_DATABASE_ADMIN_URL` to use an existing Postgres for tests instead (CI does this).

## Environment variables

Names only, in `.env.example`. Never commit values.
