import { normalizeUsPhone } from "./crew.js";
import type { TenantTx } from "./tenant-db.js";

export type CoiStatus = "none" | "ok" | "soon" | "expired";

export type CrewSummary = {
  id: string;
  name: string;
  isSubcontractor: boolean;
  contactPhone: string | null;
  coiExpiresOn: string | null;
  coi: CoiStatus;
  notes: string;
  members: { userId: string; name: string; phone: string | null; isLead: boolean; locale: string }[];
  upcomingJobs: number;
};

/** COI warning only: an expired certificate never blocks a crew from signing in or being assigned. */
export function coiStatus(expiresOn: string | null, today: string): CoiStatus {
  if (!expiresOn) return "none";
  if (expiresOn < today) return "expired";
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + 30);
  return expiresOn <= soon.toISOString().slice(0, 10) ? "soon" : "ok";
}

export async function listCrews(tx: TenantTx, today: string): Promise<CrewSummary[]> {
  const crews = await tx.query<{
    id: string;
    name: string;
    is_subcontractor: boolean;
    contact_phone: string | null;
    coi: string | null;
    notes: string;
    upcoming: number;
  }>(
    `SELECT c.id, c.name, c.is_subcontractor, c.contact_phone, to_char(c.coi_expires_on, 'YYYY-MM-DD') AS coi, c.notes,
            (SELECT count(*)::int FROM jobs j WHERE j.crew_id = c.id AND j.install_date >= $1::date AND j.stage <> 'lost') AS upcoming
       FROM crews c WHERE c.active ORDER BY c.name`,
    [today],
  );
  const members = await tx.query<{
    crew_id: string;
    user_id: string;
    name: string;
    phone: string | null;
    is_lead: boolean;
    locale: string;
  }>(
    `SELECT cm.crew_id, cm.user_id, u.name, u.phone, cm.is_lead, u.locale
       FROM crew_members cm JOIN users u ON u.id = cm.user_id ORDER BY cm.is_lead DESC, u.name`,
  );
  return crews.map((c) => ({
    id: c.id,
    name: c.name,
    isSubcontractor: c.is_subcontractor,
    contactPhone: c.contact_phone,
    coiExpiresOn: c.coi,
    coi: coiStatus(c.coi, today),
    notes: c.notes,
    upcomingJobs: c.upcoming,
    members: members
      .filter((m) => m.crew_id === c.id)
      .map((m) => ({ userId: m.user_id, name: m.name, phone: m.phone, isLead: m.is_lead, locale: m.locale })),
  }));
}

export type CrewInput = { name: string; isSubcontractor: boolean; phone: string; coiExpiresOn: string; notes: string };

export async function saveCrew(
  tx: TenantTx,
  input: CrewInput & { id?: string },
  actorUserId?: string,
): Promise<{ ok: true; id: string } | { ok: false; problems: string[] }> {
  const problems: string[] = [];
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) problems.push("Add the crew's name.");
  const phone = input.phone.trim() ? normalizeUsPhone(input.phone) : null;
  if (input.phone.trim() && phone === null) problems.push("Use a 10-digit US phone number.");
  const coi = input.coiExpiresOn.trim();
  if (coi && !/^\d{4}-\d{2}-\d{2}$/.test(coi)) problems.push("Pick the insurance expiration date.");
  if (problems.length > 0) return { ok: false, problems };
  try {
    const row = input.id
      ? await tx.one<{ id: string }>(
          `UPDATE crews SET name = $2, is_subcontractor = $3, contact_phone = $4, coi_expires_on = $5, notes = $6
            WHERE id = $1 AND active RETURNING id`,
          [input.id, name, input.isSubcontractor, phone, coi || null, input.notes.trim().slice(0, 500)],
        )
      : await tx.one<{ id: string }>(
          `INSERT INTO crews (name, is_subcontractor, contact_phone, coi_expires_on, notes)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [name, input.isSubcontractor, phone, coi || null, input.notes.trim().slice(0, 500)],
        );
    if (row === null) return { ok: false, problems: ["That crew wasn't found."] };
    await tx.query(
      "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'crew.saved', 'crew', $2, $3)",
      [actorUserId ?? null, row.id, JSON.stringify({ name, coi: coi || null })],
    );
    return { ok: true, id: row.id };
  } catch (e) {
    if (e instanceof Error && "code" in e && (e as { code: string }).code === "23505") {
      return { ok: false, problems: ["You already have a crew with that name."] };
    }
    throw e;
  }
}

/** Takes a crew off the list. Its past jobs keep their history; upcoming jobs need a new crew. */
export async function retireCrew(tx: TenantTx, id: string): Promise<void> {
  await tx.query("UPDATE crews SET active = false WHERE id = $1", [id]);
}

export async function removeCrewMember(tx: TenantTx, crewId: string, userId: string): Promise<void> {
  await tx.query("DELETE FROM crew_members WHERE crew_id = $1 AND user_id = $2", [crewId, userId]);
}

/** Puts a crew on a job (or takes it off with null). Only active crews in this division. */
export async function assignCrew(
  tx: TenantTx,
  input: { jobId: string; crewId: string | null; actorUserId?: string },
): Promise<string | null> {
  if (input.crewId) {
    const crew = await tx.one("SELECT 1 FROM crews WHERE id = $1 AND active", [input.crewId]);
    if (crew === null) return "Pick one of your crews.";
  }
  const job = await tx.one<{ stage: string }>("SELECT stage FROM jobs WHERE id = $1 FOR UPDATE", [input.jobId]);
  if (job === null) return "That job wasn't found.";
  if (input.crewId === null && ["scheduled", "in_progress"].includes(job.stage)) {
    return "A scheduled job needs a crew. Pick another crew instead.";
  }
  await tx.query("UPDATE jobs SET crew_id = $2, updated_at = now() WHERE id = $1", [input.jobId, input.crewId]);
  await tx.query(
    "INSERT INTO audit_log (actor_user_id, action, entity, entity_id, data) VALUES ($1, 'job.crew', 'job', $2, $3)",
    [input.actorUserId ?? null, input.jobId, JSON.stringify({ crewId: input.crewId })],
  );
  return null;
}
