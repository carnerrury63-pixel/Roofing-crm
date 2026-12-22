# Roofing launch checklist

The persistent development checklist for the roofing-only commercial launch (Master Development Directive,
Dec 21 2026). Every session reads this first and updates it before ending. Restoration is deferred: kept in
the code and database, hidden unless a server sets `RESTORATION_ENABLED=on`.

Status: DONE · LOCAL (built and tested, not yet live) · NEXT · TODO · BLOCKED (needs the owner)
Severity: CRITICAL · HIGH · MEDIUM · LOW

## Verified baseline (Dec 21 2026)

- 252 automated tests pass (was 235 at the start of this checklist) (`npm run check`: types, lint, format, tests).
- Pressure test (tools/pressure-test): 1,000 consecutive full retail/insurance lifecycles, 0 failures,
  55,807 requests, 0 server errors; security pass 394/394 across all 50 routes; screens 39/39 at
  phone/tablet/desktop; speed flat from 10 to 1,000 companies (~72 req/s on a 2-core test box).
- Live sites: roofing-crm-sigma.vercel.app (main) and generations-crm.vercel.app (generations branch).
- Caution: a preview deploy of roofing-crm may share the live database and runs migrations on build.
  Don't push branches other than main/generations until previews have their own database.

## Done

| #   | Item                                                                                   | Severity | Status                                  | Tests                                          |
| --- | -------------------------------------------------------------------------------------- | -------- | --------------------------------------- | ---------------------------------------------- |
| 1   | Account takeover via team invite of another company's email                            | CRITICAL | DONE (live)                             | pressure-fixes.test, attack.mjs                |
| 2   | Double-tapped payments, costs, commissions saved twice                                 | HIGH     | DONE (live)                             | pressure-fixes.test, run.mjs                   |
| 3   | Commission overpay, voided commissions counted                                         | HIGH     | DONE (live)                             | pressure-fixes.test                            |
| 4   | Simultaneous stage moves showed an error page                                          | MEDIUM   | DONE (live)                             | run.mjs double_sold                            |
| 5   | Simultaneous crew check-offs could be lost                                             | HIGH     | DONE (live)                             | run.mjs concurrent_crew_steps                  |
| 6   | Zero character crashed saves                                                           | MEDIUM   | DONE (live)                             | pressure-fixes.test                            |
| 7   | Job #1002: Books sale date in UTC, not company time                                    | HIGH     | DONE (live)                             | pressure-fixes.test (9pm, New Year's Eve, DST) |
| 8   | Certificate completion and signature dates in UTC                                      | MEDIUM   | LOCAL                                   | —                                              |
| 9   | Price-list "current" check in UTC                                                      | LOW      | LOCAL                                   | —                                              |
| 10  | No way past 25 office seats                                                            | HIGH     | DONE (live)                             | pressure-fixes.test                            |
| 11  | Owner setup link in the URL (logs)                                                     | MEDIUM   | DONE (live)                             | attack.mjs                                     |
| 12  | Missing HSTS header                                                                    | LOW      | DONE (live)                             | attack.mjs                                     |
| 13  | RLS owner rule blocked index use (slowed with every company)                           | HIGH     | DONE (live)                             | perf.mjs                                       |
| 14  | Books N+1 (16 s for a 3,000-job company)                                               | HIGH     | DONE (live)                             | heavy.mjs                                      |
| 16  | Moving a job back a step re-checked the deposit (blocked rain moves after an override) | HIGH     | LOCAL                                   | workflow.test, run.mjs                         |
| 15  | Restoration hidden behind a switch                                                     | —        | LOCAL; owner said not live yet (Dec 21) | divisions.test                                 |

## Required before beta (10 companies)

| Item                                                                                                                                                                                                                                              | Directive § | Status                                                  | Depends on                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------- | -------------------------------------------------------- |
| Deploy restoration switch and dates fixes 8–9                                                                                                                                                                                                     | 2, 4        | BLOCKED                                                 | Owner said not yet (Dec 21); ask before the next deploy  |
| Stage overrides with a reason and audit trail (manager only)                                                                                                                                                                                      | 7           | LOCAL (workflow.test, run.mjs override)                 | —                                                        |
| Below-margin sale approval: selling price on the choice, rep within the floor, manager under it with a reason; commission follows the price                                                                                                       | 8           | LOCAL (pricing.test, sale.test, run.mjs)                | —                                                        |
| Change orders: add work (reps) or credit (managers) between Sold and the invoice; price, commission, planned cost, invoice and Books follow; voidable, no double taps                                                                             | 8, 17       | LOCAL (change-orders.test, run.mjs)                     | PO revision for material changes is still TODO           |
| Quote expiry and "approved estimate" lock shown on the job                                                                                                                                                                                        | 8           | TODO                                                    | —                                                        |
| Change orders (adds/deducts after Sold; price, PO, invoice and commission follow)                                                                                                                                                                 | 8, 17       | TODO                                                    | —                                                        |
| Refunds (owners/managers, with a reason, never more than came in) and overpayments (must be confirmed; closing waits for the refund); audit log; invoice shows refunds                                                                            | 13, 17      | LOCAL (pressure-fixes.test, run.mjs overpay_refund)     | —                                                        |
| Insurance money breakdown: approved claim (scope + supplements), ACV, first check, deductible, upgrades, depreciation; what's still to come from carrier and homeowner; refunds go back to whoever overpaid; closing still needs the balance paid | 19          | LOCAL (workflow.test, claims.test, run.mjs claim_money) | —                                                        |
| Automation monitor: outbox failures visible, retry, cancel, audit; dependent automations off until setup is complete                                                                                                                              | 21          | TODO (after Company Settings)                           | —                                                        |
| Email sending (approve-first default) for date links, invoices, POs, password reset                                                                                                                                                               | 14          | BLOCKED                                                 | Owner creates Resend account and sets the domain records |
| Forgot-password by email                                                                                                                                                                                                                          | 23          | BLOCKED                                                 | Email                                                    |
| Branded PO document (PDF) and PO revise/cancel                                                                                                                                                                                                    | 9           | TODO                                                    | —                                                        |
| Owner dashboard (real data, filters, drill-down) and role home pages                                                                                                                                                                              | 5           | TODO                                                    | —                                                        |
| Job page: summary bar (contract, status, rep, install date, payment status, next step) and tabs                                                                                                                                                   | 6           | TODO                                                    | —                                                        |
| Navigation grouped: Dashboard, Sales, Production, Financials, Communications, Settings                                                                                                                                                            | 6           | TODO                                                    | —                                                        |
| Sign-in page branding; empty, loading and error states                                                                                                                                                                                            | 6           | TODO                                                    | —                                                        |
| CSV import of customers and open jobs (preview, duplicates, error report)                                                                                                                                                                         | 25          | TODO                                                    | —                                                        |
| Backups: verify restore on Neon, write restore steps                                                                                                                                                                                              | 27          | TODO                                                    | Neon plan limits                                         |
| Error alerts and uptime check                                                                                                                                                                                                                     | 28          | TODO                                                    | Free tier choice                                         |
| Rerun pressure test (1,000 runs, security, speed) and update this file                                                                                                                                                                            | 32          | TODO                                                    | All above                                                |

## Company customization (owner request, Dec 21 2026; 80% standard, 20% configurable)

Rules: tenant-only, validated, permission-controlled (settings.manage), every section has defaults and
"restore defaults", nothing can skip a required step, change the money math, or touch another company.

| Item                                                                                                                                                                                 | Status                                                                          | Notes                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| One Company Settings page with sections and restore-defaults                                                                                                                         | LOCAL (pricing, calendar, messages restorable; pressure-fixes.test; screens)    | Gathers what exists: branding, pricing and targets, labor, price lists, stages and checklists, crews, calendar, carriers, send rules |
| Money and approval rules per company: who overrides which steps, rep discount limit (none / % / to floor), who approves under the floor, credits, refunds, overpayments taken or not | LOCAL (workflow.test, sale.test, pressure-fixes.test, run.mjs with 4 rule sets) | Owner always included; restorable                                                                                                    |
| Branding and contact info, portal branding                                                                                                                                           | PARTIAL                                                                         | Logo, colors, profile exist; add preview and restore                                                                                 |
| Pipeline stage names and optional stages                                                                                                                                             | PARTIAL                                                                         | Custom statuses under each stage exist; required stages stay                                                                         |
| Production and inspection checklists                                                                                                                                                 | PARTIAL                                                                         | Checklists per status exist                                                                                                          |
| Commission structures (by rep, role, lead source; tiers)                                                                                                                             | NEXT                                                                            | Also in directive §18                                                                                                                |
| Contract, proposal and estimate templates                                                                                                                                            | TODO                                                                            | With agreements (§12)                                                                                                                |
| Email and SMS templates, notification preferences                                                                                                                                    | TODO                                                                            | With email (blocked on Resend)                                                                                                       |
| Dashboard widgets: show, hide, order                                                                                                                                                 | TODO                                                                            | With the owner dashboard (§5)                                                                                                        |
| Crew schedules, working hours, service territories                                                                                                                                   | PARTIAL                                                                         | Calendar days and capacity exist                                                                                                     |
| Reporting preferences and targets (monthly revenue goal)                                                                                                                             | TODO                                                                            | With the dashboard                                                                                                                   |
| Limited custom fields (jobs and customers)                                                                                                                                           | TODO                                                                            | Text, number, date, yes/no, pick-list; max 10                                                                                        |
| Tests: every option against workflows, permissions, money, isolation                                                                                                                 | TODO                                                                            | Unit + pressure test                                                                                                                 |

## Required before charging $299 a month

| Item                                                                                                                    | Directive § | Status  | Depends on                             |
| ----------------------------------------------------------------------------------------------------------------------- | ----------- | ------- | -------------------------------------- |
| Subscription billing (Stripe test mode first): $299, optional first month free, annual, grace period, never auto-delete | 24          | BLOCKED | Owner creates Stripe account           |
| Agreements: company templates, signed on screen, frozen version and price, PDF, audit trail                             | 12          | TODO    | — (drawn signature, like certificates) |
| Homeowner payments (Stripe-hosted; webhooks idempotent) and receipts                                                    | 13          | BLOCKED | Stripe                                 |
| Homeowner portal (estimate, choices, agreement, pay, dates, progress, invoice, warranty)                                | 11          | TODO    | Agreements, payments                   |
| Texting (Twilio + US carrier registration, 1–3 weeks) with opt-outs                                                     | 14          | BLOCKED | Owner decision and account             |
| Commission plans (by rep, role, lead source; tiers; GP-based; milestones)                                               | 18          | TODO    | —                                      |
| Per-crew calendars, square-based capacity, multi-day installs, delivery dates                                           | 15, 16      | TODO    | —                                      |
| Crew compliance documents, work orders, crew pay tracking                                                               | 16          | TODO    | —                                      |
| More roles: admin, sales manager, project manager, accountant, crew leader                                              | 23          | TODO    | —                                      |
| SaaS admin: subscriptions, usage, errors, feature flags, support access log                                             | 26          | TODO    | —                                      |
| Product name, domain, support email, help pages                                                                         | 29          | BLOCKED | Owner decisions                        |
| Terms, privacy, subscription and texting consent (lawyer review)                                                        | 29          | BLOCKED | Lawyer                                 |
| Final 1,000-run validation, cleanup, independent audit, readiness report                                                | 32–37       | TODO    | All above                              |

## After launch (wait for customer feedback)

QuickBooks sync, supplier ordering APIs, weather forecasts and risk flags, geographic scheduling, drag-and-drop
production board, review requests, warranty mailers, two-step login, Restoration.

## Next session starts here

1. Read this file and `docs/decisions.md`; run `npm run check` (expect 235+ passing).
2. If the owner has approved: deploy main and merge into generations (fixes 8, 9, 15).
3. Continue with the first NEXT/TODO item under "Required before beta", in order. For each: build, tests,
   pressure-test scenario, update this file, commit.
