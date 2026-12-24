// PrimeCanvas: doors, visits, territories, time out knocking, and the numbers from them.
import {
  addressKey,
  CONVERSATIONS,
  insideRing,
  isDoorOutcome,
  isLeftInfo,
  jobDoorStatus,
  KNOCKS,
  ringCrossesItself,
  ringsOverlap,
  type DoorOutcome,
  type DoorStatus,
  type LeftInfo,
  type Ring,
} from "@reroof/workflow";
import { saveAppointment } from "./appointments.js";
import { createLead } from "./jobs.js";
import { parseLeadForm } from "./lead-input.js";
import type { Database, TenantTx } from "./tenant-db.js";
import { distanceMeters } from "./visits.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A second tap by the same rep at the same door inside this window fixes the first one; it isn't another knock. */
const FIX_MINUTES = 30;
/** How long an unsent visit can wait on a phone and still be saved. */
export const OLDEST_VISIT_DAYS = 30;
/** A session nobody ended stops counting after this. */
const LONGEST_SESSION_HOURS = 14;
/** Locations saved with visits are erased after this; the visits stay. */
export const CANVASS_LOCATION_DAYS = 90;
const FAR_METERS = 120;

const realDate = (s: string) => {
  if (!DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const text = (v: unknown, max: number) => (typeof v === "string" ? v : "").trim().replace(/\s+/g, " ").slice(0, max);

// ---------------------------------------------------------------------------------------------------------------
// Turning it on for a company (platform staff)
// ---------------------------------------------------------------------------------------------------------------

export const FEATURES = { prime_canvas: "PrimeCanvas (door knocking)" } as const;
export type Feature = keyof typeof FEATURES;

export async function setFeature(
  db: Database,
  input: { tenantId: string; feature: string; on: boolean },
  actorUserId: string,
): Promise<string | null> {
  if (!Object.hasOwn(FEATURES, input.feature)) return "That feature wasn't found.";
  return db.platform(async (tx) => {
    if ((await tx.one("SELECT 1 FROM tenants WHERE id = $1", [input.tenantId])) === null)
      return "That company wasn't found.";
    if (input.on)
      await tx.query(
        "INSERT INTO tenant_features (tenant_id, feature, set_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [input.tenantId, input.feature, actorUserId],
      );
    else
      await tx.query("DELETE FROM tenant_features WHERE tenant_id = $1 AND feature = $2", [
        input.tenantId,
        input.feature,
      ]);
    await tx.query("INSERT INTO platform_audit (actor_user_id, action, tenant_id, data) VALUES ($1, $2, $3, $4)", [
      actorUserId,
      input.on ? "feature.on" : "feature.off",
      input.tenantId,
      JSON.stringify({ feature: input.feature }),
    ]);
    return null;
  });
}

export async function featuresByCompany(db: Database): Promise<Record<string, string[]>> {
  const rows = await db.platform((tx) =>
    tx.query<{ tenant_id: string; feature: string }>("SELECT tenant_id, feature FROM tenant_features"),
  );
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.tenant_id] ??= []).push(r.feature);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Recording visits
// ---------------------------------------------------------------------------------------------------------------

export type DoorInput = {
  address: string;
  city?: string;
  state?: string;
  zip?: string;
  latitude: number;
  longitude: number;
};
export type VisitInput = {
  /** Made on the phone; sending the same one again changes nothing. */
  id: string;
  door: DoorInput;
  outcome: string;
  leftInfo?: string | null;
  note?: string | null;
  followUpOn?: string | null;
  happenedAt: string;
  position?: { latitude: number; longitude: number; accuracyM: number } | null;
};
export type VisitResult = { id: string; ok: true; doorId: string } | { id: string; ok: false; problem: string };

type DoorRow = {
  id: string;
  status: string;
  status_at: Date;
  do_not_knock_at: Date | null;
  dnk_cleared_at: Date | null;
  job_id: string | null;
  latitude: number;
  longitude: number;
};

function checkDoor(d: DoorInput | undefined): (Required<DoorInput> & { key: string }) | string {
  const address = text(d?.address, 160);
  const key = addressKey(address);
  if (!d || !key || !/^\d/.test(key)) return "Add the house number and street.";
  const [latitude, longitude] = [Number(d.latitude), Number(d.longitude)];
  if (!(Math.abs(latitude) <= 85) || !(Math.abs(longitude) <= 180)) return "That spot on the map isn't valid.";
  const state = text(d.state, 2).toUpperCase();
  const zip = text(d.zip, 10).slice(0, 5);
  return {
    address,
    key: key.slice(0, 200),
    city: text(d.city, 80),
    state: /^[A-Z]{2}$/.test(state) ? state : "",
    zip: /^\d{5}$/.test(zip) ? zip : "",
    latitude,
    longitude,
  };
}

/** The company's record of a door, made on the first visit. The same address close by is the same door; a unit isn't. */
async function openDoor(
  tx: TenantTx,
  door: Exclude<ReturnType<typeof checkDoor>, string>,
  first: { outcome: string; at: Date; userId: string },
): Promise<DoorRow> {
  // Two reps at one door at the same moment must end up on one record.
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('door:' || $1 || ':' || $2, 0))", [
    tx.tenantId,
    door.key,
  ]);
  const near = await tx.query<DoorRow>(
    `SELECT id, status, status_at, do_not_knock_at, dnk_cleared_at, job_id, latitude, longitude
       FROM canvass_doors WHERE address_key = $1 AND latitude BETWEEN $2 - 0.002 AND $2 + 0.002
        AND longitude BETWEEN $3 - 0.002 AND $3 + 0.002 FOR UPDATE`,
    [door.key, door.latitude, door.longitude],
  );
  const found = near
    .map((r) => ({ r, d: distanceMeters(r, door) }))
    .filter((o) => o.d < 100)
    .sort((a, b) => a.d - b.d)[0]?.r;
  if (found) return found;
  const made = await tx.one<DoorRow>(
    `INSERT INTO canvass_doors (address, address_key, city, state, zip, latitude, longitude, status, status_at, last_visit_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, status, status_at, do_not_knock_at, dnk_cleared_at, job_id, latitude, longitude`,
    [
      door.address,
      door.key,
      door.city,
      door.state,
      door.zip,
      door.latitude,
      door.longitude,
      first.outcome,
      first.at,
      first.userId,
    ],
  );
  if (made === null) throw new Error("Door insert returned nothing.");
  return made;
}

async function isMember(tx: TenantTx, userId: string): Promise<boolean> {
  return (await tx.one("SELECT 1 FROM memberships WHERE user_id = $1 AND status = 'active'", [userId])) !== null;
}
const NOT_MEMBER = "You're helping from outside this company, so doors can't be recorded under your name.";

/**
 * Saves visits from a phone, oldest first. Each gets its own answer, so one bad entry never blocks or loses the rest.
 * A later or older visit never undoes a do-not-knock.
 */
export async function recordVisits(
  tx: TenantTx,
  userId: string,
  visits: readonly VisitInput[],
  now = new Date(),
): Promise<VisitResult[]> {
  if (!(await isMember(tx, userId))) return visits.map((v) => ({ id: String(v.id), ok: false, problem: NOT_MEMBER }));
  const areas = await activeRings(tx);
  const order = [...visits].sort((a, b) => String(a.happenedAt).localeCompare(String(b.happenedAt)));
  const results: VisitResult[] = [];
  for (const v of order) results.push(await recordOne(tx, userId, v, areas, now));
  return results;
}

async function recordOne(
  tx: TenantTx,
  userId: string,
  v: VisitInput,
  areas: { id: string; ring: Ring }[],
  now: Date,
): Promise<VisitResult> {
  const id = String(v.id);
  const no = (problem: string): VisitResult => ({ id, ok: false, problem });
  if (!UUID.test(id)) return no("This entry is damaged and can't be saved.");
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('visit:' || $1, 0))", [id]);
  const had = await tx.one<{ door_id: string; user_id: string }>(
    "SELECT door_id, user_id FROM canvass_visits WHERE id = $1",
    [id],
  );
  if (had) return had.user_id === userId ? { id, ok: true, doorId: had.door_id } : no("This entry is damaged.");
  if (!isDoorOutcome(v.outcome)) return no("Pick what happened at the door.");
  if (v.leftInfo != null && !isLeftInfo(v.leftInfo)) return no("Pick what you left at the door.");
  if (v.followUpOn && !realDate(v.followUpOn)) return no("Pick a real follow-up day.");
  const door = checkDoor(v.door);
  if (typeof door === "string") return no(door);
  let at = new Date(v.happenedAt);
  if (Number.isNaN(at.getTime())) return no("This entry has no time on it.");
  // A phone whose clock runs fast can't put a visit in the future.
  if (at > now) at = now;
  if (now.getTime() - at.getTime() > OLDEST_VISIT_DAYS * 86_400_000)
    return no(`This visit waited more than ${OLDEST_VISIT_DAYS} days on the phone, so it can't be saved.`);

  const row = await openDoor(tx, door, { outcome: v.outcome, at, userId });
  const session = await tx.one<{ id: string }>(
    `SELECT id FROM canvass_sessions
      WHERE user_id = $1 AND started_at <= $2::timestamptz + interval '1 minute'
        AND COALESCE(ended_at, started_at + make_interval(hours => $3)) >= $2
        AND (paused_at IS NULL OR paused_at > $2)
      ORDER BY started_at DESC LIMIT 1`,
    [userId, at, LONGEST_SESSION_HOURS],
  );
  // Location is kept only for doors knocked while a session was running.
  const p = session && v.position ? v.position : null;
  const good =
    p !== null &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180 &&
    Number.isFinite(p.accuracyM) &&
    p.accuracyM >= 0;
  const distance = good ? distanceMeters(p, row) : null;
  const earlier = await tx.one<{ id: string }>(
    `SELECT v.id FROM canvass_visits v
      WHERE v.door_id = $1 AND v.user_id = $2 AND v.happened_at BETWEEN $3::timestamptz - make_interval(mins => $4) AND $3
        AND NOT EXISTS (SELECT 1 FROM canvass_visits x WHERE x.corrects = v.id)
      ORDER BY v.happened_at DESC, v.received_at DESC LIMIT 1`,
    [row.id, userId, at, FIX_MINUTES],
  );
  const area = areas.find((a) => insideRing(a.ring, row.longitude, row.latitude));
  await tx.query(
    `INSERT INTO canvass_visits (id, door_id, user_id, territory_id, session_id, outcome, left_info, note, follow_up_on,
                                 corrects, happened_at, latitude, longitude, accuracy_m, distance_m, far)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      id,
      row.id,
      userId,
      area?.id ?? null,
      session?.id ?? null,
      v.outcome,
      v.leftInfo ?? null,
      text(v.note, 1000) || null,
      v.followUpOn || null,
      earlier?.id ?? null,
      at,
      good ? p.latitude : null,
      good ? p.longitude : null,
      good ? p.accuracyM : null,
      distance,
      good && distance !== null && distance > FAR_METERS + p.accuracyM,
    ],
  );

  const cleared = row.dnk_cleared_at !== null && at <= new Date(row.dnk_cleared_at);
  if (v.outcome === "do_not_knock" && !cleared) {
    if (row.do_not_knock_at === null)
      await audit(tx, userId, "canvass.do_not_knock", row.id, { address: door.address });
    await tx.query(
      `UPDATE canvass_doors SET status = 'do_not_knock', do_not_knock_at = COALESCE(do_not_knock_at, $2), follow_up_on = NULL,
              status_at = GREATEST(status_at, $2), last_visit_by = $3 WHERE id = $1`,
      [row.id, at, userId],
    );
  } else if (row.do_not_knock_at === null && v.outcome !== "do_not_knock" && at >= new Date(row.status_at)) {
    await tx.query(
      `UPDATE canvass_doors SET status = $2, status_at = $3, last_visit_by = $4, follow_up_on = $5 WHERE id = $1`,
      [row.id, v.outcome, at, userId, v.followUpOn || null],
    );
  }
  return { id, ok: true, doorId: row.id };
}

async function audit(tx: TenantTx, actor: string, action: string, doorId: string, data: unknown) {
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, $2, 'canvass', $3, $4)",
    [actor, action, doorId, JSON.stringify(data)],
  );
}

/** A manager lifts a do-not-knock, with the reason kept. */
export async function clearDoNotKnock(
  tx: TenantTx,
  input: { doorId: string; reason: string },
  actorUserId: string,
): Promise<string | null> {
  const reason = text(input.reason, 300);
  if (reason.length < 5) return "Say why it's OK to knock here again.";
  if (!UUID.test(input.doorId)) return "That door wasn't found.";
  const done = await tx.one(
    `UPDATE canvass_doors SET do_not_knock_at = NULL, dnk_cleared_at = now(), status = 'return_later', status_at = now()
      WHERE id = $1 AND do_not_knock_at IS NOT NULL RETURNING id`,
    [input.doorId],
  );
  if (done === null) return "That door isn't marked do not knock.";
  await audit(tx, actorUserId, "canvass.do_not_knock_cleared", input.doorId, { reason });
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------------------------------------------

export type Bounds = { west: number; south: number; east: number; north: number };
export type MapDoor = {
  id: string;
  address: string;
  key: string;
  city: string;
  state: string;
  zip: string;
  latitude: number;
  longitude: number;
  status: DoorStatus;
  lastBy: string;
  lastAt: string;
  followUpOn: string | null;
  /** Set only when this person may open the job. */
  jobId: string | null;
  hasJob: boolean;
};
export const MOST_MAP_DOORS = 3000;

const JOB_FACTS = `
  EXISTS (SELECT 1 FROM appointments a WHERE a.job_id = j.id AND a.kind = 'inspection' AND a.status = 'done') AS inspection_done,
  EXISTS (SELECT 1 FROM appointments a WHERE a.job_id = j.id AND a.kind = 'inspection' AND a.status = 'scheduled') AS inspection_booked,
  EXISTS (SELECT 1 FROM appointments a WHERE a.job_id = j.id AND a.kind IN ('estimate', 'presentation') AND a.status = 'scheduled') AS visit_booked`;
type JobFacts = { stage: string | null; inspection_done: boolean; inspection_booked: boolean; visit_booked: boolean };
const statusFrom = (own: string, r: JobFacts): DoorStatus =>
  (own !== "do_not_knock" && r.stage !== null
    ? jobDoorStatus({
        stage: r.stage,
        inspectionDone: r.inspection_done,
        inspectionBooked: r.inspection_booked,
        visitBooked: r.visit_booked,
      })
    : null) ?? (own as DoorStatus);

/** Doors the company has been to inside the part of the map on screen, newest first. */
export async function doorsInView(
  tx: TenantTx,
  b: Bounds,
  viewer: { userId: string; canSeeAll: boolean },
): Promise<{ doors: MapDoor[]; more: boolean }> {
  const rows = await tx.query<
    JobFacts & {
      id: string;
      address: string;
      address_key: string;
      city: string;
      state: string;
      zip: string;
      latitude: number;
      longitude: number;
      status: string;
      status_at: Date;
      name: string;
      follow_up_on: string | null;
      job_id: string | null;
      sales_rep_id: string | null;
    }
  >(
    `SELECT d.id, d.address, d.address_key, d.city, d.state, d.zip, d.latitude, d.longitude, d.status, d.status_at, u.name,
            d.follow_up_on::text, d.job_id, j.stage, j.sales_rep_id, ${JOB_FACTS}
       FROM canvass_doors d JOIN users u ON u.id = d.last_visit_by
       LEFT JOIN jobs j ON j.id = d.job_id
      WHERE d.latitude BETWEEN $1 AND $2 AND d.longitude BETWEEN $3 AND $4
      ORDER BY d.status_at DESC LIMIT ${MOST_MAP_DOORS + 1}`,
    [b.south, b.north, b.west, b.east],
  );
  return {
    more: rows.length > MOST_MAP_DOORS,
    doors: rows.slice(0, MOST_MAP_DOORS).map((r) => ({
      id: r.id,
      address: r.address,
      key: r.address_key,
      city: r.city,
      state: r.state,
      zip: r.zip,
      latitude: r.latitude,
      longitude: r.longitude,
      status: statusFrom(r.status, r),
      lastBy: r.name,
      lastAt: new Date(r.status_at).toISOString(),
      followUpOn: r.follow_up_on,
      hasJob: r.job_id !== null,
      jobId: r.job_id !== null && (viewer.canSeeAll || r.sales_rep_id === viewer.userId) ? r.job_id : null,
    })),
  };
}

export type KnownJob = { key: string; zip: string; status: DoorStatus; jobId: string | null };

/** Jobs already in RooferPrime in some ZIP codes, so reps don't knock a customer by mistake. No names or phone numbers. */
export async function jobsInZips(
  tx: TenantTx,
  zips: readonly string[],
  viewer: { userId: string; canSeeAll: boolean },
): Promise<KnownJob[]> {
  const wanted = [...new Set(zips)].filter((z) => /^\d{5}$/.test(z)).slice(0, 12);
  if (wanted.length === 0) return [];
  const rows = await tx.query<
    JobFacts & { id: string; street: string; zip: string; sales_rep_id: string | null; stage: string }
  >(
    `SELECT j.id, j.stage, j.sales_rep_id, p.street, p.zip, ${JOB_FACTS}
       FROM properties p JOIN jobs j ON j.property_id = p.id
      WHERE p.zip = ANY($1) AND j.stage <> 'lost'
      ORDER BY j.updated_at DESC LIMIT 5000`,
    [wanted],
  );
  const seen = new Set<string>();
  return rows.flatMap((r) => {
    const key = addressKey(r.street);
    if (seen.has(`${key}|${r.zip}`)) return [];
    seen.add(`${key}|${r.zip}`);
    const jobId = viewer.canSeeAll || r.sales_rep_id === viewer.userId ? r.id : null;
    return [{ key, zip: r.zip, status: statusFrom("customer_exists", r), jobId }];
  });
}

export type DoorVisit = {
  id: string;
  who: string;
  at: string;
  outcome: DoorOutcome;
  leftInfo: LeftInfo | null;
  note: string | null;
  followUpOn: string | null;
};

/** Everything that happened at a door, newest first. Taps fixed right after are left out. */
export async function doorHistory(tx: TenantTx, doorId: string): Promise<DoorVisit[]> {
  if (!UUID.test(doorId)) return [];
  const rows = await tx.query<{
    id: string;
    name: string;
    happened_at: Date;
    outcome: DoorOutcome;
    left_info: LeftInfo | null;
    note: string | null;
    follow_up_on: string | null;
  }>(
    `SELECT v.id, u.name, v.happened_at, v.outcome, v.left_info, v.note, v.follow_up_on::text
       FROM canvass_visits v JOIN users u ON u.id = v.user_id
      WHERE v.door_id = $1 AND NOT EXISTS (SELECT 1 FROM canvass_visits x WHERE x.corrects = v.id)
      ORDER BY v.happened_at DESC LIMIT 100`,
    [doorId],
  );
  return rows.map((r) => ({
    id: r.id,
    who: r.name,
    at: new Date(r.happened_at).toISOString(),
    outcome: r.outcome,
    leftInfo: r.left_info,
    note: r.note,
    followUpOn: r.follow_up_on,
  }));
}

// ---------------------------------------------------------------------------------------------------------------
// A door becomes a lead
// ---------------------------------------------------------------------------------------------------------------

export type DoorLeadInput = {
  visit: Omit<VisitInput, "outcome">;
  name: string;
  phone?: string;
  email?: string;
  city: string;
  state: string;
  zip: string;
  track: string;
  book?: { kind: string; date: string; start: string; minutes: number; allowOverlap?: boolean } | null;
};

class Refused extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(" "));
  }
}

/**
 * Turns a door into a lead (and a booked visit) in one step: all of it saves or none does. Won't make a second
 * record for a house that already has an open job.
 */
export async function leadFromDoor(
  db: Database,
  who: { tenantId: string; userId: string; division: "roofing" | "restoration"; canSeeAll: boolean },
  input: DoorLeadInput,
): Promise<{ ok: true; jobId: string } | { ok: false; problems: string[] }> {
  const kind = input.book?.kind;
  if (input.book && kind !== "inspection" && kind !== "estimate")
    return { ok: false, problems: ["Pick inspection or appointment."] };
  const door = checkDoor(input.visit.door);
  if (typeof door === "string") return { ok: false, problems: [door] };
  const parsed = parseLeadForm(
    {
      name: input.name,
      phone: input.phone ?? "",
      email: input.email ?? "",
      street: door.address,
      city: input.city,
      state: input.state,
      zip: input.zip,
      track: input.track,
      source: "Door knocking",
    },
    { repIds: [] },
  );
  if (!parsed.ok) return { ok: false, problems: Object.values(parsed.errors) };
  try {
    return await db.withTenant(
      who.tenantId,
      async (tx) => {
        if (!(await isMember(tx, who.userId))) throw new Refused([NOT_MEMBER]);
        const [saved] = await recordVisits(tx, who.userId, [
          {
            ...input.visit,
            door: { ...input.visit.door, city: input.city, state: input.state, zip: input.zip },
            outcome: kind === "inspection" ? "inspection_scheduled" : kind ? "appointment_set" : "interested",
          },
        ]);
        if (!saved?.ok) throw new Refused([saved?.problem ?? "That couldn't be saved."]);
        const row = await tx.one<{
          job_id: string | null;
          converted_by: string | null;
          do_not_knock_at: Date | null;
          stage: string | null;
        }>(
          `SELECT d.job_id, d.converted_by, d.do_not_knock_at, j.stage
             FROM canvass_doors d LEFT JOIN jobs j ON j.id = d.job_id WHERE d.id = $1 FOR UPDATE OF d`,
          [saved.doorId],
        );
        if (row?.job_id) {
          // The same request sent again (a dropped connection): it already worked.
          const again = await tx.one(
            "SELECT 1 FROM audit_log WHERE action = 'canvass.lead' AND entity_id = $1 AND data->>'visit' = $2",
            [saved.doorId, input.visit.id],
          );
          if (again) return { ok: true as const, jobId: row.job_id };
          throw new Refused(["This door is already a lead in RooferPrime."]);
        }
        if (row?.do_not_knock_at)
          throw new Refused(["This door is marked do not knock. Ask a manager to clear it first."]);
        const open = await tx.query<{ street: string }>(
          `SELECT p.street FROM properties p JOIN jobs j ON j.property_id = p.id
            WHERE p.zip = $1 AND j.stage NOT IN ('lost', 'closed')`,
          [parsed.lead.property.zip],
        );
        if (open.some((p) => addressKey(p.street) === door.key))
          throw new Refused(["This house already has an open job in RooferPrime. Ask your manager who has it."]);
        const { jobId } = await createLead(tx, {
          ...parsed.lead,
          salesRepId: who.userId,
          actorUserId: who.userId,
        });
        await tx.query("UPDATE jobs SET lead_origin = 'self' WHERE id = $1", [jobId]);
        await tx.query(
          "UPDATE properties SET latitude = $2, longitude = $3 WHERE id = (SELECT property_id FROM jobs WHERE id = $1)",
          [jobId, door.latitude, door.longitude],
        );
        await tx.query(
          `UPDATE canvass_doors SET job_id = $2, converted_by = $3, converted_at = now(), city = $4, state = $5, zip = $6
            WHERE id = $1`,
          [
            saved.doorId,
            jobId,
            who.userId,
            parsed.lead.property.city,
            parsed.lead.property.state,
            parsed.lead.property.zip,
          ],
        );
        await audit(tx, who.userId, "canvass.lead", saved.doorId, { job: jobId, visit: input.visit.id });
        if (input.book) {
          const booked = await saveAppointment(
            tx,
            {
              jobId,
              userId: who.userId,
              kind: input.book.kind,
              date: input.book.date,
              start: input.book.start,
              minutes: input.book.minutes,
              notes: text(input.visit.note, 1000),
              allowOverlap: input.book.allowOverlap ?? false,
            },
            who.userId,
          );
          if (!booked.ok) throw new Refused(booked.problems);
        }
        return { ok: true as const, jobId };
      },
      { division: who.division },
    );
  } catch (e) {
    if (e instanceof Refused) return { ok: false, problems: e.problems };
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Territories
// ---------------------------------------------------------------------------------------------------------------

export type Territory = {
  id: string;
  name: string;
  ring: Ring;
  knownDoors: number | null;
  people: { id: string; name: string }[];
};

const activeRings = (tx: TenantTx) =>
  tx.query<{ id: string; ring: Ring }>(
    "SELECT id, ring FROM canvass_territories WHERE archived_at IS NULL ORDER BY created_at",
  );

export async function listTerritories(tx: TenantTx): Promise<Territory[]> {
  return tx.query<Territory>(
    `SELECT t.id, t.name, t.ring, t.known_doors AS "knownDoors",
            COALESCE((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY u.name)
                        FROM canvass_territory_people p JOIN users u ON u.id = p.user_id
                       WHERE p.territory_id = t.id), '[]'::jsonb) AS people
       FROM canvass_territories t WHERE t.archived_at IS NULL ORDER BY t.name`,
  );
}

/** Checks a drawn area before it's saved. */
export function parseRing(raw: unknown): Ring | string {
  if (!Array.isArray(raw) || raw.length < 3) return "Tap at least 3 corners on the map.";
  if (raw.length > 200) return "That area has too many corners. Use 200 or fewer.";
  const ring: Ring = [];
  for (const p of raw as unknown[]) {
    const [lon, lat] = Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [NaN, NaN];
    if (!(Math.abs(lon) <= 180) || !(Math.abs(lat) <= 85)) return "That area isn't valid. Draw it again.";
    ring.push([Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);
  }
  const lons = ring.map((p) => p[0]);
  const lats = ring.map((p) => p[1]);
  if (Math.max(...lons) - Math.min(...lons) > 0.5 || Math.max(...lats) - Math.min(...lats) > 0.5)
    return "That area is too big. Keep it under about 30 miles across.";
  if (ringCrossesItself(ring)) return "The lines cross each other. Tap the corners in order around the edge.";
  return ring;
}

export async function saveTerritory(
  tx: TenantTx,
  input: { id?: string; name: string; ring: unknown; people: readonly string[]; knownDoors: number | null },
  actorUserId: string,
): Promise<{ ok: true; id: string; overlaps: string[] } | { ok: false; problem: string }> {
  const name = text(input.name, 80);
  if (!name) return { ok: false, problem: "Give the territory a name." };
  const ring = parseRing(input.ring);
  if (typeof ring === "string") return { ok: false, problem: ring };
  const people = [...new Set(input.people)];
  if (people.some((p) => !UUID.test(p))) return { ok: false, problem: "Pick people from the list." };
  const real = await tx.query(
    `SELECT 1 FROM memberships m JOIN membership_divisions d ON d.tenant_id = m.tenant_id AND d.user_id = m.user_id
      WHERE m.user_id = ANY($1::uuid[]) AND m.role IN ('owner', 'manager', 'sales') AND m.status = 'active'
        AND d.division = app.current_division()`,
    [people],
  );
  if (real.length !== people.length) return { ok: false, problem: "Pick people from the list." };
  if (input.id && !UUID.test(input.id)) return { ok: false, problem: "That territory wasn't found." };
  const row = input.id
    ? await tx.one<{ id: string }>(
        `UPDATE canvass_territories SET name = $2, ring = $3, known_doors = $4, updated_at = now()
          WHERE id = $1 AND archived_at IS NULL RETURNING id`,
        [input.id, name, JSON.stringify(ring), input.knownDoors],
      )
    : await tx.one<{ id: string }>(
        "INSERT INTO canvass_territories (name, ring, known_doors, created_by) VALUES ($1, $2, $3, $4) RETURNING id",
        [name, JSON.stringify(ring), input.knownDoors, actorUserId],
      );
  if (row === null) return { ok: false, problem: "That territory wasn't found." };
  await tx.query("DELETE FROM canvass_territory_people WHERE territory_id = $1", [row.id]);
  for (const p of people)
    await tx.query("INSERT INTO canvass_territory_people (territory_id, user_id) VALUES ($1, $2)", [row.id, p]);
  await audit(tx, actorUserId, "canvass.territory_saved", row.id, { name, people });
  const others = await tx.query<{ name: string; ring: Ring }>(
    "SELECT name, ring FROM canvass_territories WHERE archived_at IS NULL AND id <> $1",
    [row.id],
  );
  return { ok: true, id: row.id, overlaps: others.filter((o) => ringsOverlap(o.ring, ring)).map((o) => o.name) };
}

/** Takes a territory off the map. Its visits and numbers stay. */
export async function archiveTerritory(tx: TenantTx, id: string, actorUserId: string): Promise<string | null> {
  if (!UUID.test(id)) return "That territory wasn't found.";
  const done = await tx.one(
    "UPDATE canvass_territories SET archived_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING id",
    [id],
  );
  if (done === null) return "That territory wasn't found.";
  await audit(tx, actorUserId, "canvass.territory_removed", id, {});
  return null;
}

export type TerritoryNumbers = { id: string; doors: number; knocks: number; conversations: number; leads: number };

/** Each territory since it was drawn, from the doors inside its lines right now. */
export async function territoryNumbers(tx: TenantTx, areas: readonly Territory[]): Promise<TerritoryNumbers[]> {
  const out: TerritoryNumbers[] = [];
  for (const t of areas) {
    const lons = t.ring.map((p) => p[0]);
    const lats = t.ring.map((p) => p[1]);
    const rows = await tx.query<{
      latitude: number;
      longitude: number;
      knocks: number;
      conversations: number;
      lead: boolean;
    }>(
      `SELECT d.latitude, d.longitude, d.job_id IS NOT NULL AS lead,
              count(v.id) FILTER (WHERE v.outcome = ANY($5))::int AS knocks,
              count(v.id) FILTER (WHERE v.outcome = ANY($6))::int AS conversations
         FROM canvass_doors d
         LEFT JOIN canvass_visits v ON v.door_id = d.id
              AND NOT EXISTS (SELECT 1 FROM canvass_visits x WHERE x.corrects = v.id)
        WHERE d.latitude BETWEEN $1 AND $2 AND d.longitude BETWEEN $3 AND $4 GROUP BY d.id`,
      [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons), KNOCKS, CONVERSATIONS],
    );
    const inside = rows.filter((r) => insideRing(t.ring, r.longitude, r.latitude));
    out.push({
      id: t.id,
      doors: inside.filter((r) => r.knocks > 0).length,
      knocks: inside.reduce((n, r) => n + r.knocks, 0),
      conversations: inside.reduce((n, r) => n + r.conversations, 0),
      leads: inside.filter((r) => r.lead).length,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Time out knocking
// ---------------------------------------------------------------------------------------------------------------

export type CanvassSession = { id: string; startedAt: string; paused: boolean; seconds: number };

export async function currentSession(tx: TenantTx, userId: string): Promise<CanvassSession | null> {
  // One left running since yesterday is closed at the longest a day can be.
  await tx.query(
    `UPDATE canvass_sessions SET ended_at = COALESCE(paused_at, started_at + make_interval(hours => $2)), paused_at = NULL
      WHERE user_id = $1 AND ended_at IS NULL AND started_at < now() - make_interval(hours => $2)`,
    [userId, LONGEST_SESSION_HOURS],
  );
  const r = await tx.one<{ id: string; started_at: Date; paused: boolean; seconds: number }>(
    `SELECT id, started_at, paused_at IS NOT NULL AS paused,
            GREATEST(0, extract(epoch FROM COALESCE(paused_at, now()) - started_at)::int - paused_seconds) AS seconds
       FROM canvass_sessions WHERE user_id = $1 AND ended_at IS NULL`,
    [userId],
  );
  return r && { id: r.id, startedAt: new Date(r.started_at).toISOString(), paused: r.paused, seconds: r.seconds };
}

/** Start, pause, resume or end. Doing one twice changes nothing. */
export async function changeSession(
  tx: TenantTx,
  userId: string,
  action: string,
): Promise<{ ok: true; session: CanvassSession | null } | { ok: false; problem: string }> {
  if (!(await isMember(tx, userId))) return { ok: false, problem: NOT_MEMBER };
  await currentSession(tx, userId);
  if (action === "start")
    await tx.query("INSERT INTO canvass_sessions (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
  else if (action === "pause")
    await tx.query(
      "UPDATE canvass_sessions SET paused_at = now() WHERE user_id = $1 AND ended_at IS NULL AND paused_at IS NULL",
      [userId],
    );
  else if (action === "resume" || action === "end")
    await tx.query(
      `UPDATE canvass_sessions
          SET paused_seconds = paused_seconds + COALESCE(extract(epoch FROM now() - paused_at)::int, 0), paused_at = NULL
              ${action === "end" ? ", ended_at = now()" : ""}
        WHERE user_id = $1 AND ended_at IS NULL`,
      [userId],
    );
  else return { ok: false, problem: "Pick start, pause, resume or end." };
  return { ok: true, session: await currentSession(tx, userId) };
}

/** Erases the locations saved with old visits, in every company. The visits stay. Run daily. */
export async function sweepCanvassLocations(db: Database): Promise<number> {
  const rows = await db.platform((tx) =>
    tx.query(
      `UPDATE canvass_visits SET latitude = NULL, longitude = NULL, accuracy_m = NULL
        WHERE latitude IS NOT NULL AND happened_at < now() - make_interval(days => $1) RETURNING id`,
      [CANVASS_LOCATION_DAYS],
    ),
  );
  return rows.length;
}

// ---------------------------------------------------------------------------------------------------------------
// Follow-ups, leads and numbers
// ---------------------------------------------------------------------------------------------------------------

export type FollowUp = {
  doorId: string;
  address: string;
  city: string;
  latitude: number;
  longitude: number;
  status: DoorStatus;
  on: string;
  overdue: boolean;
  who: string;
  note: string | null;
};

/** Doors to go back to. A rep sees the ones they were last at; managers see everyone's. */
export async function followUps(tx: TenantTx, onlyUser: string | null): Promise<FollowUp[]> {
  return tx.query<FollowUp>(
    `SELECT d.id AS "doorId", d.address, d.city, d.latitude, d.longitude, d.status, d.follow_up_on::text AS "on",
            d.follow_up_on < (now() AT TIME ZONE s.time_zone)::date AS overdue, u.name AS who,
            (SELECT v.note FROM canvass_visits v WHERE v.door_id = d.id AND v.note IS NOT NULL
              ORDER BY v.happened_at DESC LIMIT 1) AS note
       FROM canvass_doors d CROSS JOIN tenant_settings s JOIN users u ON u.id = d.last_visit_by
      WHERE d.follow_up_on IS NOT NULL AND d.do_not_knock_at IS NULL AND d.job_id IS NULL
        AND ($1::uuid IS NULL OR d.last_visit_by = $1)
      ORDER BY d.follow_up_on, d.address LIMIT 500`,
    [onlyUser],
  );
}

export type DoorLead = { jobId: string; name: string; address: string; city: string; stage: string; on: string };

/** Leads that came from doors this person knocked and still has. */
export async function doorLeads(tx: TenantTx, userId: string): Promise<DoorLead[]> {
  return tx.query<DoorLead>(
    `SELECT j.id AS "jobId", c.name, d.address, d.city, j.stage,
            to_char(d.converted_at AT TIME ZONE s.time_zone, 'YYYY-MM-DD') AS "on"
       FROM canvass_doors d CROSS JOIN tenant_settings s
       JOIN jobs j ON j.id = d.job_id JOIN customers c ON c.id = j.customer_id
      WHERE d.converted_by = $1 AND j.sales_rep_id = $1
      ORDER BY d.converted_at DESC LIMIT 300`,
    [userId],
  );
}

export type RepNumbers = {
  userId: string;
  name: string;
  /** Every real knock, repeat visits included. */
  knocks: number;
  /** Different doors knocked. */
  doors: number;
  conversations: number;
  leads: number;
  inspectionsBooked: number;
  inspectionsDone: number;
  contracts: number;
  soldCents: number;
  /** Recorded well away from the door. For a manager to look at; GPS can be wrong. */
  far: number;
};

const SOLD =
  "('sold','claim_filed','adjuster_meeting','scope_received','supplement','ready','scheduled','in_progress','complete','invoiced','depreciation_release','closed')";

/**
 * Each person's numbers between two days (inclusive, company time). Inspections and contracts come from the job
 * itself, credited to whoever knocked the door, and a cancelled one stops counting.
 */
export async function canvassNumbers(tx: TenantTx, range: { from: string; to: string }): Promise<RepNumbers[]> {
  if (!realDate(range.from) || !realDate(range.to)) return [];
  const rows = await tx.query<Omit<RepNumbers, "soldCents"> & { soldCents: string }>(
    `WITH span AS (
       SELECT ($1::date)::timestamp AT TIME ZONE time_zone AS a, ($2::date + 1)::timestamp AT TIME ZONE time_zone AS b
         FROM tenant_settings
     ), v AS (
       SELECT v.user_id, count(*) FILTER (WHERE outcome = ANY($3))::int AS knocks,
              count(DISTINCT door_id) FILTER (WHERE outcome = ANY($3))::int AS doors,
              count(*) FILTER (WHERE outcome = ANY($4))::int AS conversations,
              count(*) FILTER (WHERE far)::int AS far
         FROM canvass_visits v, span
        WHERE v.happened_at >= span.a AND v.happened_at < span.b
          AND NOT EXISTS (SELECT 1 FROM canvass_visits x WHERE x.corrects = v.id)
        GROUP BY v.user_id
     ), l AS (
       SELECT d.converted_by AS user_id, count(*)::int AS leads
         FROM canvass_doors d, span WHERE d.converted_at >= span.a AND d.converted_at < span.b GROUP BY 1
     ), i AS (
       SELECT d.converted_by AS user_id,
              count(*) FILTER (WHERE a.status <> 'cancelled' AND a.created_at >= span.a AND a.created_at < span.b)::int AS booked,
              count(*) FILTER (WHERE a.status = 'done' AND a.starts_at >= span.a AND a.starts_at < span.b)::int AS done
         FROM canvass_doors d JOIN appointments a ON a.job_id = d.job_id AND a.kind = 'inspection', span GROUP BY 1
     ), c AS (
       SELECT d.converted_by AS user_id, count(*)::int AS contracts, COALESCE(sum(j.price_cents), 0)::text AS sold
         FROM canvass_doors d JOIN jobs j ON j.id = d.job_id AND j.stage IN ${SOLD}, span
        WHERE (SELECT min(e.at) FROM stage_events e WHERE e.job_id = j.id AND e.to_stage = 'sold') >= span.a
          AND (SELECT min(e.at) FROM stage_events e WHERE e.job_id = j.id AND e.to_stage = 'sold') < span.b
        GROUP BY 1
     )
     SELECT u.id AS "userId", u.name, COALESCE(v.knocks, 0) AS knocks, COALESCE(v.doors, 0) AS doors,
            COALESCE(v.conversations, 0) AS conversations, COALESCE(l.leads, 0) AS leads,
            COALESCE(i.booked, 0) AS "inspectionsBooked", COALESCE(i.done, 0) AS "inspectionsDone",
            COALESCE(c.contracts, 0) AS contracts, COALESCE(c.sold, '0') AS "soldCents", COALESCE(v.far, 0) AS far
       FROM users u LEFT JOIN v ON v.user_id = u.id LEFT JOIN l ON l.user_id = u.id
       LEFT JOIN i ON i.user_id = u.id LEFT JOIN c ON c.user_id = u.id
      WHERE COALESCE(v.knocks, 0) + COALESCE(l.leads, 0) + COALESCE(i.booked, 0) + COALESCE(i.done, 0) + COALESCE(c.contracts, 0) > 0
      ORDER BY doors DESC, u.name`,
    [range.from, range.to, KNOCKS, CONVERSATIONS],
  );
  return rows.map((r) => ({ ...r, soldCents: Number(r.soldCents) }));
}
