# Insurance carrier directory — implementation notes (Dec 22, 2026)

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

## How it works

- Carrier search (`/api/carriers`) matches names, abbreviations (SF, NatGen, ASI), legal names, legacy names (Safeco) and word order (Farm Bureau Tennessee / TN Farm Bureau). Look-alike carriers (the three AAA clubs, the two CONNECT programs) stay separate.
- Insurance box (top of every insurance job): Call claims department (`tel:+1…`, the phone's own dialer; no paid calling), copy number, call/email adjuster, email claims (documents addresses only), claims portal, copy claim/policy numbers, log a call, follow-up. Tapping a number logs "dialer opened" (double taps count once) and offers an outcome form; it is never recorded as an answered call.
- Job-specific adjuster contacts come before the carrier's general contacts. Claim documents and certificates go to: the claim's documents address → field adjuster → desk adjuster → carrier certificate/documents email (company's own first). New-claim addresses are never used for documents; "existing claim" addresses need the sender to confirm.
- Claim emails are prepared with subject `Claim #… — Insured — Document`, the claim details and the company signature, show recipient and included links before queueing, and always wait for approval in the Outbox.
- Company settings → Insurance carriers: star directory carriers, private overrides, preferred adjusters, local carriers.
- Platform admin → Insurance carriers: add/edit (with history), mark verified (requires official source link and date), archive/restore, merge duplicates (companies' stars, overrides, contacts and claims move over), CSV export/import (unverified rows never overwrite a verified carrier; they flag it instead), company reports, link check (flags links that don't answer; changes nothing), and "due a recheck" every 90 days.

## Verification status

All 47 seeded carriers are marked **researched** (from the owner's research on Dec 22, 2026), not verified. Nothing was marked verified, because each needs a recheck on the carrier's own site with the date recorded.

## Unresolved contact information

- No NAIC codes (none verified).
- AAA Auto Club Group: no claims number (regional; use the policy).
- No verified claims portal: American Integrity, Bamboo, SageSure, True Insurance.
- General homeowners claims emails are unavailable for most carriers; only the published addresses from the research are stored, each in the column matching what it's for.
- Nationwide expansion (Farm Bureaus, FAIR plans, regional mutuals across all 50 states) is not done yet: it needs carrier-by-carrier research from official sources. No contact details were invented.
- The 90-day check runs from the admin page. Running it automatically on a schedule needs one hosting setting (a free scheduled job and a secret) — owner approval pending.

## Tests

- Unit/database: `carrier-directory.test.ts` (every seeded carrier, phone format and `tel:` links, only published emails, search incl. abbreviations and legacy names, overrides, isolation, reports, claim details, communication log, safe document recipients, claim emails) and `carrier-admin.test.ts` (history, verify rule, propagation without overwriting overrides, merge, archive, CSV, reports, link check).
- Pressure test: 1,900 consecutive passing randomized job runs (0 server errors); 275 used the Insurance box (directory search, carrier pick, details, dialer logging, call outcome) and 85 prepared claim emails, plus about 2,300 insurance jobs end to end with certificates.
- Security: 663/663 checks, including other companies unable to read or change a claim, company owners unable to change the shared directory, and admin export being platform-only.
