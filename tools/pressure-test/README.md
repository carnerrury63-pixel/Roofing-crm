# Pressure test

Runs the whole app against a private, throwaway copy on this computer (embedded Postgres on port 54340,
the built app on port 3140). Nothing reaches the internet; every person, company and homeowner is made up.
The tests act only through the app's own web routes and read the database just to check results.

Needs: `npm install embedded-postgres pg puppeteer-core` in this folder, Google Chrome for `screens.mjs`,
and the app built (`npm run build`).

1. `node env.mjs --fresh` — new private database and app (keep it running).
2. `node setup-companies.mjs` — 10 roofing companies from 3 to 105 people, made through the Companies page. Then `node set-rules.mjs`, or runs that sign company papers fail.
3. `node run.mjs --target 1000` — randomized jobs from lead to closed, with money checked by independent math,
   double taps, dropped connections, two people at once, weather, lost jobs, removed users and company walls.
   Any failure resets the count; `state/checkpoint.json` lets it resume.
4. `node attack.mjs` — sign-in, roles, company walls on every route, forged requests, injection, headers.
5. `node roles.mjs` — each of the six roles opens every page and tries restricted actions; checks against the permission list. Also disabled and invited people.
6. `node billing-sim.mjs` — billing end to end: agreement, signed Stripe messages, late payment, daily job, read-only, paying restores access.
7. `node perf.mjs --companies 1000` and `node heavy.mjs --jobs 3000` — speed with many companies, and with
   one very busy company.
8. `node screens.mjs` — main screens at phone, tablet and desktop sizes.

9. `node canvass-sim.mjs` — PrimeCanvas in a phone-size browser, with a made-up neighborhood (`map-standin.mjs`).
   Start step 1 with `CANVASS_MAP_STANDIN=http://127.0.0.1:3198`.
   `node canvass-speed.mjs` (add `DIRECT=1`) times the map on a slow phone.

To clean up, stop `env.mjs` and delete `/tmp/simpg` and `state/`.
