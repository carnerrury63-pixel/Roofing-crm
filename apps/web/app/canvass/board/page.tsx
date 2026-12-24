import { can } from "@reroof/auth";
import { canvassNumbers, listTerritories, territoryNumbers, type RepNumbers } from "@reroof/db";
import { CanvassFrame } from "@/components/canvass-frame";
import { requireCanvasser } from "@/lib/canvass";
import { isRange, RANGES, rangeDays, type RangeKey } from "@/lib/canvass-range";
import { todayIn } from "@/lib/jobs";
import { inDivision, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

const COLUMNS = {
  doors: "Doors",
  knocks: "Knocks",
  conversations: "Talks",
  leads: "Leads",
  inspectionsBooked: "Insp. booked",
  inspectionsDone: "Insp. done",
  contracts: "Signed",
  soldCents: "Sold",
} as const;
type Column = keyof typeof COLUMNS;
const money = (c: number) =>
  Math.round(c / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

/** Everyone's canvassing numbers, sorted by any column, and how each territory is going. */
export default async function BoardPage({ searchParams }: { searchParams: Promise<{ p?: string; by?: string }> }) {
  const user = await requireCanvasser();
  const q = await searchParams;
  const p: RangeKey = isRange(q.p) ? q.p : "week";
  const by: Column = q.by && Object.hasOwn(COLUMNS, q.by) ? (q.by as Column) : "doors";
  const manager = can(user.role, "canvass.manage");
  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const tz = (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone;
      const areas = manager ? await listTerritories(tx) : [];
      return {
        reps: await canvassNumbers(tx, rangeDays(p, todayIn(tz ?? "America/Chicago"))),
        areas,
        counts: await territoryNumbers(tx, areas),
      };
    }),
  ]);
  const reps = [...data.reps].sort((a, b) => b[by] - a[by] || a.name.localeCompare(b.name));
  const far = reps.filter((r) => r.far > 0);
  const cell = (r: RepNumbers, c: Column) => (c === "soldCents" ? money(r[c]) : r[c].toLocaleString());
  return (
    <CanvassFrame tab="board" branding={branding}>
      <h1>Leaderboard</h1>
      <div className="seg seg-scroll" role="group" aria-label="When">
        {(Object.keys(RANGES) as RangeKey[]).map((k) => (
          <a key={k} href={`/canvass/board?p=${k}&by=${by}`} aria-current={k === p ? "true" : undefined}>
            {RANGES[k]}
          </a>
        ))}
      </div>
      {reps.length === 0 ? (
        <p className="muted">No doors recorded {RANGES[p].toLowerCase()}.</p>
      ) : (
        <div className="table-wrap cv-board">
          <table>
            <thead>
              <tr>
                <th>Rep</th>
                {(Object.keys(COLUMNS) as Column[]).map((c) => (
                  <th key={c} className="num" aria-sort={c === by ? "descending" : undefined}>
                    <a href={`/canvass/board?p=${p}&by=${c}`}>{COLUMNS[c]}</a>
                  </th>
                ))}
                <th className="num">Talk rate</th>
              </tr>
            </thead>
            <tbody>
              {reps.map((r, i) => (
                <tr key={r.userId} className={r.userId === user.userId ? "cv-mine" : undefined}>
                  <td>
                    {i + 1}. {r.name}
                  </td>
                  {(Object.keys(COLUMNS) as Column[]).map((c) => (
                    <td key={c} className="num">
                      {cell(r, c)}
                    </td>
                  ))}
                  <td className="num">{pct(r.conversations, r.knocks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        Doors counts each house once. Knocks counts every visit. Talk rate is talks out of knocks. Inspections and
        signed contracts come from the job, credited to whoever knocked the door, and drop off if the job is lost.
      </p>
      {manager && far.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Worth a look</h2>
          <p className="muted small">
            Doors recorded well away from the house. GPS can be wrong, so ask before you assume anything.
          </p>
          <ul>
            {far.map((r) => (
              <li key={r.userId}>
                {r.name}: {r.far}
              </li>
            ))}
          </ul>
        </section>
      )}
      {manager && data.areas.length > 0 && (
        <section className="panel">
          <h2 className="section-title">Territories, all time</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Territory</th>
                  <th className="num">Listed homes</th>
                  <th className="num">Doors knocked</th>
                  <th className="num">Covered</th>
                  <th className="num">Talks</th>
                  <th className="num">Leads</th>
                </tr>
              </thead>
              <tbody>
                {data.areas.map((t) => {
                  const n = data.counts.find((c) => c.id === t.id);
                  return (
                    <tr key={t.id}>
                      <td>
                        {t.name}
                        <br />
                        <small className="muted">{t.people.map((x) => x.name).join(", ") || "Nobody assigned"}</small>
                      </td>
                      <td className="num">{t.knownDoors?.toLocaleString() ?? "Not known"}</td>
                      <td className="num">{n?.doors ?? 0}</td>
                      <td className="num">
                        {t.knownDoors ? pct(Math.min(n?.doors ?? 0, t.knownDoors), t.knownDoors) : "—"}
                      </td>
                      <td className="num">{n?.conversations ?? 0}</td>
                      <td className="num">{n?.leads ?? 0}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </CanvassFrame>
  );
}
