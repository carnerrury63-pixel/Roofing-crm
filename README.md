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

## Deploying on Vercel

1. Vercel → Add New → Project → import this repository.
2. Set **Root Directory** to `apps/web`. Everything else comes from `apps/web/vercel.json`.
3. In the project's Storage tab, add Neon Postgres. It sets `DATABASE_URL`.
4. Deploy. Each build applies new database migrations before it builds the app.
5. Create the first owner (prints a one-time password link):
   `DATABASE_URL=... APP_URL=https://<your-app>.vercel.app npm run create-owner -w @reroof/web -- --company "Your Roofing Company" --slug your-roofing --email you@example.com --name "Your Name"`
