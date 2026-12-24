import { can } from "@reroof/auth";
import { currentSession, listTerritories } from "@reroof/db";
import { CanvassFrame } from "@/components/canvass-frame";
import { CanvassMap } from "@/components/canvass-map";
import { requireCanvasser } from "@/lib/canvass";
import { todayIn } from "@/lib/jobs";
import { inDivision, salesPeople, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** The door-knocking map. */
export default async function CanvassPage({
  searchParams,
}: {
  searchParams: Promise<{ door?: string; at?: string; label?: string }>;
}) {
  const user = await requireCanvasser();
  const { door, at, label } = await searchParams;
  // Opened from Weather: start where the hail hit.
  const spot = /^-?\d{1,2}\.\d+,-?\d{1,3}\.\d+$/.test(at ?? "") ? (at ?? "").split(",").map(Number) : null;
  const atSpot =
    spot && spot[0] !== undefined && spot[1] !== undefined && Math.abs(spot[0]) <= 90 && Math.abs(spot[1]) <= 180
      ? { lat: spot[0], lon: spot[1], address: (label ?? "Storm report").slice(0, 80) }
      : null;
  const canManage = can(user.role, "canvass.manage");
  const [branding, people, data] = await Promise.all([
    tenantBranding(user.tenantId),
    canManage ? salesPeople(user) : [],
    inDivision(user, async (tx) => ({
      session: await currentSession(tx, user.userId),
      territories: await listTerritories(tx),
      tz: (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone,
      go: atSpot
        ? atSpot
        : door && /^[0-9a-f-]{36}$/.test(door)
          ? await tx.one<{ lon: number; lat: number; address: string }>(
              "SELECT longitude AS lon, latitude AS lat, address FROM canvass_doors WHERE id::text = $1",
              [door],
            )
          : null,
      start: await tx.one<{ lon: number; lat: number }>(
        `SELECT lon, lat FROM (
           (SELECT longitude AS lon, latitude AS lat, 1 AS n FROM canvass_doors ORDER BY status_at DESC LIMIT 1)
           UNION ALL
           (SELECT longitude, latitude, 2 FROM properties WHERE latitude IS NOT NULL AND longitude IS NOT NULL
             ORDER BY created_at DESC LIMIT 1)) s ORDER BY n LIMIT 1`,
      ),
    })),
  ]);
  return (
    <CanvassFrame tab="map" branding={branding}>
      <CanvassMap
        me={{ tenantId: user.tenantId, userId: user.userId, canManage, staff: user.isPlatformAdmin }}
        today={todayIn(data.tz ?? "America/Chicago")}
        start={data.start}
        go={data.go}
        firstSession={data.session}
        firstTerritories={data.territories}
        people={people}
      />
    </CanvassFrame>
  );
}
