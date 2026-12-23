# Roof measurement engine

Status: **in testing, not validated.** First real house (Dec 22 2026, engine 0.2): total area within 2% of a paid report the owner supplied; ridges and eaves
were wrong where two ridges didn't line up, fixed in 0.3. One house proves nothing about accuracy in general. Do not
advertise an accuracy number. Only platform admins see it unless the server sets `ROOF_SCAN_ENABLED=on`.

## What it does

1. Looks up the job's address (US Census), shows an aerial photo, and the salesperson taps the house. The lookup
   often lands on the street, so the tool never guesses which house it is.
2. Finds which public laser surveys cover it, and downloads only the pieces over the property (USGS 3DEP).
3. Checks the scan's ground height against the official one, to tell meters from feet. If unclear, it stops.
4. Finds roofs: by the survey's building marks if it has them, otherwise by looking for smooth raised surfaces.
5. Splits each roof into flat surfaces, squares up the outline, and finds where surfaces meet.
6. Reports area, pitch, ridges, hips, valleys, eaves, rakes and steps, with plain warnings.
7. A person picks the right roof. That fills the measurement form; they add pipes and layers and save.
   The existing office check, quote and purchase-order steps are unchanged.

Code: `packages/roof` (measuring), `packages/db/src/roof-scans.ts` (storage), `apps/web/lib/roof-report.ts` (PDF).

## Decisions

- **Own geometry code, in TypeScript, inside the existing app.** The hosting budget is one $20 Vercel plan. The
  engines in the brief are C++ or GPU programs that need a separate server.
- **No "high confidence" grade.** The grade type has only `review` and `insufficient`. Adding a higher one needs
  the validation below.
- **Photos are for picking the house, not measuring.** Nationwide aerial photos are too coarse to place an edge.
- **Never guess.** Missing data gives a reason or a warning, not a filled-in number. Pipes are never counted.
- **Beams half on the edge count.** They hit the roof first and the yard last. Leaving them out (engine 0.3 and older)
  made roofs 3 to 4% small in realistic simulations; 0.4 keeps the ones that lie on a surface it found.
- **The photo is slid to match the scan, never the other way.** Free photos can sit several feet off. The sunny and
  shaded sides show by how much (`align.ts`). Measurements never use it.
- **Outline correction.** Outermost laser points sit inside the true edge, by an amount that depends on point
  density. The engine adds the expected gap, then checks it by counting points in a strip along the edge.

## Tools considered

| Tool               | License                                           | Decision                                                       |
| ------------------ | ------------------------------------------------- | -------------------------------------------------------------- |
| `copc` 0.0.9       | MIT                                               | Used: reads the public scans                                   |
| `laz-perf` 0.0.7   | Apache-2.0                                        | Used: unpacks them                                             |
| 3DBAG Roofer       | GPL-3.0 (seen on a mirror; confirm at the source) | Not used: license, separate server, needs a roof outline first |
| City3D             | GPL-3.0 (4TU.ResearchData release)                | Not used: license; also offers Gurobi, a paid solver           |
| Point2Roof         | Not confirmed for code or trained weights         | Not used until permission is clear in writing                  |
| Segment Anything 2 | Apache-2.0 per its PyPI package                   | Later: possible photo edge check; needs a GPU                  |
| Open3D, PDAL       | MIT, BSD                                          | Not needed: would require a Python server                      |

These engines were ruled out on license and hosting. They were not benchmarked side by side.

## Data sources

House numbers come from public state lists in `ADDRESS_LISTS`. Only Tennessee is connected: the Tennessee NG911 Address
Points, kept by the state's Emergency Communications Board and the 911 districts, offered "as is" with no warranty. The
federal National Address Database was used first, but its service now asks for a login. In other states the map works
without numbers and says so. We only draw the numbers and compare them with the job's own address; they are never saved
as a list.

The wide photo behind the pin map is saved with the run when the address is found and cleared when it's measured.

Every address the engine may contact is in `SOURCES` or `ADDRESS_LISTS` (`packages/roof/src/sources.ts`). USGS states 3DEP products
are public domain. Before charging for reports, have someone confirm the current terms of each: Census geocoder,
USGS elevation service, 3DEP on AWS Open Data, NAIP imagery, and the survey index from hobuinc/usgs-lidar.

No paid source is used. State and county sources aren't connected yet.

## Tests

- Invented roofs with exact known sizes (`packages/roof/test`). They prove the arithmetic only.
- A made-up property stored as real compressed scan files, run from address to result
  (`tools/roof-fixture/make.py` builds it).
- One-off run on Dec 22 2026: 1,000 random invented roofs, no crashes. Within 2% of the true area:
  80% at 2.5 points per square meter, 92% at 4, 98% at 8, 100% at 16. **Not real-world accuracy.**
- Re-run the same day after the engine changed to 0.2 (joints and steps): 80%, 91%, 98% and 100%.
- Two real sample scans were read without errors; no ground truth exists for them.
- The live government services answered correctly on the live site (Dec 22 2026). The development environment blocks
  them, so tests imitate their answers.

## Comparing one address

`node tools/roof-compare/compare.mjs "address" area=... ridge=...` prints our numbers beside known ones.
It needs internet access to the hosts in `SOURCES`.

## Before calling it accurate

1. Run about ten real addresses and fix whatever the live services do differently.
2. Compare with field-measured houses: 100 in Middle Tennessee, then 1,000 nationwide, kept apart from any used
   for tuning. Record every error and every roof the engine declined.
3. Use tape or drone measurements you own. Commercial reports (EagleView and others) carry license terms that
   may forbid using them to build or test a competing product; get written permission or legal advice first.

## Known limits

- Scans can be years old. Additions and new builds won't appear.
- Trees over a roof, and thin scans (common in older surveys), cause missed edges and small surfaces.
- Dormers smaller than about 25 square feet are not found. Skylights, chimneys and pipes are not measured.
- Curved roofs and domes are not supported.
- Low walls and flashing are only found where one roof stands above another.
- Not built: drawing editor, interactive 3D (the report has a fixed 3D view), photo edge check, saved corrections, cost dashboard, notifications,
  independent second reconstruction (today's cross-check is a simpler area sum, not a second engine).
