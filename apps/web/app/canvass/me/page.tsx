import { canvassNumbers } from "@reroof/db";
import { CanvassFrame } from "@/components/canvass-frame";
import { requireCanvasser } from "@/lib/canvass";
import { rangeDays } from "@/lib/canvass-range";
import { todayIn } from "@/lib/jobs";
import { inDivision, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

/** One person's own numbers: today, this week, this month. */
export default async function MyStatsPage() {
  const user = await requireCanvasser();
  const [branding, cols] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => {
      const tz = (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone;
      const today = todayIn(tz ?? "America/Chicago");
      const out = [];
      for (const k of ["today", "week", "month"] as const) {
        const all = await canvassNumbers(tx, rangeDays(k, today));
        const place = all.findIndex((r) => r.userId === user.userId);
        out.push({ me: all[place], place: place + 1, of: all.length });
      }
      return out;
    }),
  ]);
  const rows: [string, (c: (typeof cols)[number]) => string][] = [
    ["Doors", (c) => String(c.me?.doors ?? 0)],
    ["Knocks", (c) => String(c.me?.knocks ?? 0)],
    ["Talks", (c) => String(c.me?.conversations ?? 0)],
    ["Talk rate", (c) => pct(c.me?.conversations ?? 0, c.me?.knocks ?? 0)],
    ["Leads", (c) => String(c.me?.leads ?? 0)],
    ["Inspections booked", (c) => String(c.me?.inspectionsBooked ?? 0)],
    ["Inspections done", (c) => String(c.me?.inspectionsDone ?? 0)],
    ["Contracts signed", (c) => String(c.me?.contracts ?? 0)],
    ["Place by doors", (c) => (c.place ? `${c.place} of ${c.of}` : "—")],
  ];
  return (
    <CanvassFrame tab="me" branding={branding}>
      <h1>My stats</h1>
      <div className="table-wrap panel">
        <table>
          <thead>
            <tr>
              <th />
              <th className="num">Today</th>
              <th className="num">Week</th>
              <th className="num">Month</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <td>{label}</td>
                {cols.map((c, i) => (
                  <td key={i} className="num">
                    {value(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </CanvassFrame>
  );
}
