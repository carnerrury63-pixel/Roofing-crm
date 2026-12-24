# PrimeCanvas (door knocking)

In testing. Platform admins always see it. A company sees it once platform staff turn it on in Platform admin →
Companies → open the company → PrimeCanvas. Roofing only. Owners, managers and salespeople can use it; office,
production and crew can't.

## What's built

| Piece                 | How it works                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Map                   | MapLibre (free, open source). Ready-made squares only: Tennessee's own aerial photos (TDOT, 1 foot to 6 inches) over the softer nationwide USGS ones, plus the USGS street map. Phones read them straight from the government sites, or through our server if that fails. Outside Tennessee photos are soft up close. The state's photo service lists no license: get written permission before paying customers use it. No paid map service. |
| House numbers         | Tennessee's public 911 address list: number, street, city, ZIP. Addresses only, no owner names. Elsewhere a rep taps the house and types the address.                                                                                                                                                                                                                                                                                         |
| Outcomes              | Tap the house, tap the outcome. 12 outcomes a rep can record; "inspection done", "estimate delivered" and "contract signed" only ever come from the job. Each has its own color and mark.                                                                                                                                                                                                                                                     |
| History               | Every visit is kept and can't be changed or erased by the app. A second tap within 30 minutes by the same rep fixes the first.                                                                                                                                                                                                                                                                                                                |
| Do not knock          | Any rep can set it. Only a manager clears it, with a reason. No later, older or offline visit undoes it, and no lead can be made there.                                                                                                                                                                                                                                                                                                       |
| No signal             | Doors are written to the phone first and sent when signal is back, once each, even if the app was closed. One the server refuses stays on the phone with the reason until the rep removes it. Opening the page needs signal. Booking needs signal.                                                                                                                                                                                            |
| Lead from a door      | One form makes the customer, job and (if picked) the inspection or appointment, all or nothing. A house with an open job can't be added twice. The job is marked self-generated, so a company's self-generated commission rate applies.                                                                                                                                                                                                       |
| Credit                | Whoever knocked the door keeps the credit when the job is handed to someone else.                                                                                                                                                                                                                                                                                                                                                             |
| Territories           | Managers draw them, assign people, and see homes listed, knocked and covered. Overlaps are allowed with a warning.                                                                                                                                                                                                                                                                                                                            |
| Sessions and location | Location is saved with a door only while the rep's own session is running. No tracking between doors. Erased after 90 days (daily job; needs CRON_SECRET).                                                                                                                                                                                                                                                                                    |
| Leaderboard and stats | Doors, knocks, talks, leads, inspections booked and done, contracts, dollars sold. Lost jobs drop off. Doors recorded far from the house are shown to managers to look at, never held against a rep.                                                                                                                                                                                                                                          |

## Not built yet

Smart Knock 30, PrimeScore, owner names, occupancy, roof age, storm layers, walking routes, competitions and points,
door goals, door hangers with QR codes, PrimeConnect follow-up, plan and add-on entitlements, opening the map with no signal.

## Rules for whoever builds next

- A knock, a public record or a bought number is not permission to text or call. Nothing here sends a message.
- Never show a guess as a fact: unknown stays unknown.
- Outside services only through `mapFetch`; `CANVASS_MAP_STANDIN` is for tests and only accepts 127.0.0.1.

## Tests

`packages/workflow/test/canvass.test.ts`, `packages/roof/test/addresses.test.ts`, `packages/db/test/canvass.test.ts`, and
`tools/pressure-test/canvass-sim.mjs` (a real phone-size browser against `map-standin.mjs`, a made-up neighborhood).
The live map and address services have not been tried yet: the build machine can't reach them.
