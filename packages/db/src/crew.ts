import type { Database } from "./tenant-db.js";

export type CrewInvite = {
  tenantId: string;
  crewId: string;
  phone: string;
  name: string;
  isLead?: boolean;
  /** Language for the crew member's screens and texts. Defaults to English. */
  locale?: "en" | "es";
  invitedBy: string;
};

/** US numbers to +1XXXXXXXXXX; null when it is not a valid US phone number. */
export function normalizeUsPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null;
  return `+1${ten}`;
}

/**
 * Gives a person crew access to one contractor and puts them on a crew.
 * The same phone number can be invited by several contractors; each invite adds a
 * separate membership, and the person only ever sees one contractor's jobs at a time.
 * Crew memberships never count toward the contractor's seat limit.
 */
export async function inviteCrewMember(db: Database, invite: CrewInvite): Promise<{ userId: string }> {
  const phone = normalizeUsPhone(invite.phone);
  if (phone === null) throw new Error("Enter a 10-digit US phone number.");
  const name = invite.name.trim();
  if (name.length === 0) throw new Error("Enter the crew member's name.");

  return db.platform(async (tx) => {
    const crew = await tx.one<{ id: string; division: string }>(
      "SELECT id, division FROM crews WHERE id = $1 AND tenant_id = $2 AND active",
      [invite.crewId, invite.tenantId],
    );
    if (crew === null) throw new Error("That crew was not found.");

    const user = await tx.one<{ id: string }>(
      `INSERT INTO users (phone, name, locale) VALUES ($1, $2, $3)
       ON CONFLICT (phone) DO UPDATE SET phone = EXCLUDED.phone
       RETURNING id`,
      [phone, name, invite.locale ?? "en"],
    );
    if (user === null) throw new Error("User insert returned nothing.");

    await tx.query(
      `INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'crew', 'invited')
       ON CONFLICT (tenant_id, user_id) DO NOTHING`,
      [invite.tenantId, user.id],
    );
    // A crew belongs to one division; joining it gives access to that division only.
    await tx.query(
      `INSERT INTO membership_divisions (tenant_id, user_id, division) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [invite.tenantId, user.id, crew.division],
    );
    await tx.query(
      `INSERT INTO crew_members (tenant_id, crew_id, user_id, is_lead, division) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, crew_id, user_id) DO UPDATE SET is_lead = EXCLUDED.is_lead`,
      [invite.tenantId, invite.crewId, user.id, invite.isLead ?? false, crew.division],
    );
    await tx.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
       VALUES ($1, $2, 'crew_member.invited', 'user', $3, $4)`,
      [invite.tenantId, invite.invitedBy, user.id, JSON.stringify({ crew_id: invite.crewId })],
    );
    return { userId: user.id };
  });
}
