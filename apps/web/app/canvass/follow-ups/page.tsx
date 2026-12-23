import { can } from "@reroof/auth";
import { followUps } from "@reroof/db";
import { CanvassFrame } from "@/components/canvass-frame";
import { requireCanvasser } from "@/lib/canvass";
import { inDivision, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
const day = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T12:00:00Z`),
  );

/** Doors to go back to. Managers can see everyone's. */
export default async function FollowUpsPage({ searchParams }: { searchParams: Promise<{ all?: string }> }) {
  const user = await requireCanvasser();
  const manager = can(user.role, "canvass.manage");
  const all = manager && (await searchParams).all === "1";
  const [branding, list] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) => followUps(tx, all ? null : user.userId)),
  ]);
  return (
    <CanvassFrame tab="follow-ups" branding={branding}>
      <h1>Doors to go back to</h1>
      {manager && (
        <div className="seg" role="group" aria-label="Whose">
          <a href="/canvass/follow-ups" aria-current={!all ? "true" : undefined}>
            Mine
          </a>
          <a href="/canvass/follow-ups?all=1" aria-current={all ? "true" : undefined}>
            Everyone
          </a>
        </div>
      )}
      {list.length === 0 ? (
        <p className="muted">Nothing to go back to. Tap Return later at a door and it shows up here.</p>
      ) : (
        <ul className="cv-list">
          {list.map((f) => (
            <li key={f.doorId}>
              <a className="cv-line" href={`/canvass?door=${f.doorId}`}>
                <strong>{f.address}</strong>
                <small>{[f.city, all ? f.who : null, f.note].filter(Boolean).join(" · ")}</small>
              </a>
              <span className={f.overdue ? "pill cv-late" : "pill"}>{day(f.on)}</span>
            </li>
          ))}
        </ul>
      )}
    </CanvassFrame>
  );
}
