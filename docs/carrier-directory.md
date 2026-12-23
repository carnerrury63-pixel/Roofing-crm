# Insurance carrier directory — implementation notes (Dec 22–23, 2026)

Spec: `docs/directive-carrier-directory.md`.

## Database changes

- `0042_carrier_directory.sql`
  - `carrier_directory` (shared by all companies; read-only to companies, edited only by platform admins). Names, alternate/legacy names, parent, NAIC, phones stored as 10 digits with menu notes kept separately, five purpose-specific emails (new-claim, existing-claim, documents, supplements, certificates), claims/portal links, mailing address, states, hours, instructions, source, verification status and date, active/merged.
  - `carrier_directory_history` (every change, with source), `carrier_reports` (company reports of wrong details; no customer data).
  - `insurance_carriers` gains `directory_id`, the company's own phone/menu note, documents and supplements emails, website, local office, notes, favorite. A company row is either a private override of a directory carrier or a local carrier.
  - `carrier_contacts` (company's preferred adjusters/offices), `claim_communications` (call/email/note log).
  - `job_claims` gains directory carrier, underwriter, cause of loss, desk adjuster, supplement contact, documents address, assigned person, adjuster appointment date, status, notes, next follow-up.
  - Row-level security: company tables are isolated by company and division; the directory is readable by all, writable only by the platform role.
- `0043_carrier_seed.sql` — generated from `packages/db/src/carrier-seed.ts` by `tools/scripts/gen-carrier-seed.ts`. Adds only carriers whose id isn't there yet (`ON CONFLICT DO NOTHING`), so re-running never duplicates or overwrites admin edits or company data.
- `0044_claim_correspondence.sql` — new Outbox message type `claim_correspondence`.
- `0047_carrier_verification.sql` (Dec 23, 2026) — generated from `packages/db/src/carrier-verification-2026-12.json` by `tools/scripts/gen-carrier-verification.ts`. Marks a carrier verified (official page + date) only when the number on file matches the carrier's own site; fills empty fields only; flags a mismatch instead of replacing it; adds 19 carriers read on their own sites; writes a history row for each.
- `0048_carrier_auto_check.sql` — `last_auto_check_on` / `last_auto_check_result` for the scheduled check.

## How it works

- Carrier search (`/api/carriers`) matches names, abbreviations (SF, NatGen, ASI), legal names, legacy names (Safeco) and word order (Farm Bureau Tennessee / TN Farm Bureau). Look-alike carriers (the three AAA clubs, the two CONNECT programs) stay separate.
- Insurance box (top of every insurance job): Call claims department (`tel:+1…`, the phone's own dialer; no paid calling), copy number, call/email adjuster, email claims (documents addresses only), claims portal, copy claim/policy numbers, log a call, follow-up. Tapping a number logs "dialer opened" (double taps count once) and offers an outcome form; it is never recorded as an answered call.
- Job-specific adjuster contacts come before the carrier's general contacts. Claim documents and certificates go to: the claim's documents address → field adjuster → desk adjuster → carrier certificate/documents email (company's own first). New-claim addresses are never used for documents; "existing claim" addresses need the sender to confirm.
- Claim emails are prepared with subject `Claim #… — Insured — Document`, the claim details and the company signature, show recipient and included links before queueing, and always wait for approval in the Outbox.
- Company settings → Insurance carriers: star directory carriers, private overrides, preferred adjusters, local carriers.
- Platform admin → Insurance carriers: add/edit (with history), mark verified (requires official source link and date), archive/restore, merge duplicates (companies' stars, overrides, contacts and claims move over), CSV export/import (unverified rows never overwrite a verified carrier; they flag it instead), company reports, link check (flags links that don't answer; changes nothing), and "due a recheck" every 90 days.

## Verification status (rechecked Dec 23, 2026)

Every number was read on the carrier's own website (or, for state plans, the plan's own site). The page and what it said are in `carrier-verification-2026-12.json`.

- 46 of the 47 starting carriers: **verified**, number unchanged.
- **SageSure: flagged for review, not changed.** The research had 800-780-8423, which SageSure's site lists for Wilshire policies only; SageSure's own contact page gives 866-311-7243 for its claims team. A platform admin should pick which to show.
- Safeco: verified at 800-225-2467 (Safeco's own claim page). Safeco's storm page also lists 1-800-332-3226; that's kept as a note.
- Empty fields filled from official pages, e.g. Foremost existing-claims email and fax, American Modern claims email and mail address, Citizens documents email, Tower Hill documents email, Tokio Marine claims fax and mail, AAA Auto Club Group claims number (it had none).
- 19 carriers added, all verified: Texas Windstorm (TWIA), Texas FAIR Plan, Louisiana Citizens, California FAIR Plan, North Carolina FAIR Plan / Coastal Pool, Mississippi Windstorm, Alabama IUA, South Carolina Wind & Hail, Heritage, Alfa, Texas Farm Bureau, Georgia Farm Bureau, Kentucky Farm Bureau, Farm Bureau Financial Services (8 Midwest/West states), Southern Farm Bureau (AR, CO, FL, LA, MS, SC), Westfield, Frankenmuth, Encompass, Germania.
- Checked but not added: North Carolina Farm Bureau (its site sends property claims to the agent and lists no claims line).

## Scheduled 90-day check

- `GET /api/cron/carrier-check`, run daily by the host (`apps/web/vercel.json` → `crons`). It answers only with `Authorization: Bearer $CRON_SECRET`; without that secret set it refuses every call.
- Each run takes up to 8 active carriers that are past 90 days and weren't looked at in the last week, oldest first, and reads each one's official page:
  - number on the page → verified today, with that page as the source;
  - page loads but the number isn't on it, or the page is gone → flagged for a platform admin ("check by hand": some sites draw numbers with scripts);
  - site refuses or times out → nothing changes; tried again next week.
- It never changes contact details. Carriers already flagged are left in the admin's review list. The admin carrier page shows the last automatic check and result.
- It can't detect mergers, acquisitions or brand changes by itself; those surface when the official page stops matching and the carrier is flagged.

## Unresolved contact information

- No NAIC codes (none verified).
- SageSure's number (above) needs an admin's choice.
- No verified claims portal: American Integrity, Bamboo, SageSure, True Insurance.
- General homeowners claims emails are unavailable for most carriers; only the published addresses from the research are stored, each in the column matching what it's for.
- Coverage now reaches the main storm states' wind pools and FAIR plans and the largest Farm Bureaus. Not yet covered: the remaining state FAIR plans (about 30), the other state Farm Bureaus, and smaller regional mutuals. Each needs a look at its own site; nothing is guessed.
- The scheduled check runs once `CRON_SECRET` is set in the hosting settings (free; no new service).

## Tests

- `carrier-auto-check.test.ts`: the Dec 23 recheck (verified with source and date, fills only empty fields, SageSure flagged not replaced, new carriers' new-claim vs documents addresses kept apart) and the scheduled check (confirm / flag / retry, never changes contact details, batches, no retry within a week, leaves flagged carriers to the admin).
- Unit/database: `carrier-directory.test.ts` (every seeded carrier, phone format and `tel:` links, only published emails, search incl. abbreviations and legacy names, overrides, isolation, reports, claim details, communication log, safe document recipients, claim emails) and `carrier-admin.test.ts` (history, verify rule, propagation without overwriting overrides, merge, archive, CSV, reports, link check).
- Pressure test: 1,900 consecutive passing randomized job runs (0 server errors); 275 used the Insurance box (directory search, carrier pick, details, dialer logging, call outcome) and 85 prepared claim emails, plus about 2,300 insurance jobs end to end with certificates.
- Security: 663/663 checks, including other companies unable to read or change a claim, company owners unable to change the shared directory, and admin export being platform-only.
