import { normalizeUsPhone } from "./crew.js";
import { isDivision, type Database, type Division, type TenantTx } from "./tenant-db.js";

export const OFFICE_ROLES = ["owner", "manager", "sales", "production", "office"] as const;
export type OfficeRole = (typeof OFFICE_ROLES)[number];

export type TeamMember = {
  userId: string;
  name: string;
  email: string | null;
  phone: string | null;
  title: string;
  role: string;
  status: string;
  divisions: string[];
};

/** Everyone at the company except crew (crews have their own screen). */
export async function listTeam(tx: TenantTx): Promise<TeamMember[]> {
  const rows = await tx.query<{
    user_id: string;
    name: string;
    email: string | null;
    phone: string | null;
    title: string;
    role: string;
    status: string;
    divisions: string[];
  }>(
    `SELECT m.user_id, u.name, u.email, u.phone, m.title, m.role, m.status,
            array(SELECT md.division FROM membership_divisions md
                   WHERE md.tenant_id = m.tenant_id AND md.user_id = m.user_id ORDER BY md.division) AS divisions
       FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.role <> 'crew'
      ORDER BY m.status = 'disabled', CASE m.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, u.name`,
  );
  return rows.map((r) => ({
    userId: r.user_id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    title: r.title,
    role: r.role,
    status: r.status,
    divisions: r.divisions,
  }));
}

export type TeamInvite = {
  tenantId: string;
  name: string;
  email: string;
  phone: string;
  title: string;
  role: string;
  divisions: string[];
  invitedBy: string;
};

export type TeamInviteResult =
  | { ok: true; userId: string; isNew: boolean }
  | {
      ok: false;
      errors: Partial<Record<"name" | "email" | "phone" | "title" | "role" | "divisions" | "seats", string>>;
    };

/**
 * Adds an office person (not crew): their name, title, phone and role, and which divisions
 * they work in. They get a one-time link to set their own password. Seat limits apply.
 */
export async function inviteTeamMember(db: Database, invite: TeamInvite): Promise<TeamInviteResult> {
  const errors: Partial<Record<"name" | "email" | "phone" | "title" | "role" | "divisions" | "seats", string>> = {};
  const name = invite.name.trim().replace(/\s+/g, " ").slice(0, 80);
  const email = invite.email.trim().toLowerCase().slice(0, 320);
  const title = invite.title.trim().replace(/\s+/g, " ").slice(0, 60);
  const phoneRaw = invite.phone.trim();
  const phone = phoneRaw ? normalizeUsPhone(phoneRaw) : null;
  if (!name) errors.name = "Add their name.";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.email = "Add their work email; it's how they sign in.";
  if (phoneRaw && phone === null) errors.phone = "Use a 10-digit US mobile number.";
  if (!(OFFICE_ROLES as readonly string[]).includes(invite.role)) errors.role = "Pick what they can do.";
  const divisions = [...new Set(invite.divisions)].filter(isDivision) as Division[];
  if (divisions.length === 0) errors.divisions = "Pick at least one division.";
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  try {
    return await db.platform(async (tx) => {
      const has = await tx.query<{ division: string }>(
        "SELECT division FROM tenant_divisions WHERE tenant_id = $1 AND active AND division = ANY($2::text[])",
        [invite.tenantId, divisions],
      );
      if (has.length !== divisions.length)
        return { ok: false as const, errors: { divisions: "Pick divisions this company has." } };
      const existing = await tx.one<{ id: string; has_password: boolean; elsewhere: boolean }>(
        `SELECT u.id, u.password_hash IS NOT NULL AS has_password,
                EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.tenant_id <> $2) AS elsewhere
           FROM users u WHERE u.email = $1`,
        [email, invite.tenantId],
      );
      // Someone who already signs in elsewhere can't be added here: the setup link that follows
      // would let this company set their password and get into the other company's account.
      if (existing && (existing.has_password || existing.elsewhere)) {
        const here = await tx.one("SELECT 1 FROM memberships WHERE tenant_id = $1 AND user_id = $2", [
          invite.tenantId,
          existing.id,
        ]);
        if (here) return { ok: false as const, errors: { email: "That person is already on your team." } };
        return {
          ok: false as const,
          errors: { email: "That email already has an account with another company. Use a different email." },
        };
      }
      let userId = existing?.id;
      if (!userId) {
        const phoneFree = phone ? (await tx.one("SELECT 1 FROM users WHERE phone = $1", [phone])) === null : false;
        const created = await tx.one<{ id: string }>(
          "INSERT INTO users (email, name, phone) VALUES ($1, $2, $3) RETURNING id",
          [email, name, phoneFree ? phone : null],
        );
        if (created === null) throw new Error("User insert returned nothing.");
        userId = created.id;
      }
      const already = await tx.one<{ role: string }>(
        "SELECT role FROM memberships WHERE tenant_id = $1 AND user_id = $2",
        [invite.tenantId, userId],
      );
      if (already) return { ok: false as const, errors: { email: "That person is already on your team." } };
      await tx.query(
        "INSERT INTO memberships (tenant_id, user_id, role, status, title) VALUES ($1, $2, $3, 'invited', $4)",
        [invite.tenantId, userId, invite.role, title],
      );
      for (const d of divisions) {
        await tx.query("INSERT INTO membership_divisions (tenant_id, user_id, division) VALUES ($1, $2, $3)", [
          invite.tenantId,
          userId,
          d,
        ]);
      }
      if (invite.role === "owner") {
        await tx.query("UPDATE memberships SET can_search_all_divisions = true WHERE tenant_id = $1 AND user_id = $2", [
          invite.tenantId,
          userId,
        ]);
      }
      await tx.query(
        `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
         VALUES ($1, $2, 'team_member.invited', 'user', $3, $4)`,
        [invite.tenantId, invite.invitedBy, userId, JSON.stringify({ role: invite.role, title, divisions })],
      );
      return { ok: true as const, userId, isNew: !existing };
    });
  } catch (e) {
    if (e instanceof Error && /seat limit reached/.test(e.message)) {
      return {
        ok: false,
        errors: {
          seats: "All user licenses on your plan are in use. Turn off someone who left, or move to a bigger plan.",
        },
      };
    }
    throw e;
  }
}

/** Changes a person's title (anyone) or turns their access off and on (never the last owner). */
export async function updateTeamMember(
  db: Database,
  input: { tenantId: string; userId: string; title?: string; status?: "active" | "disabled"; actorUserId: string },
): Promise<string | null> {
  return db.platform(async (tx) => {
    const m = await tx.one<{ role: string; status: string }>(
      "SELECT role, status FROM memberships WHERE tenant_id = $1 AND user_id = $2 AND role <> 'crew'",
      [input.tenantId, input.userId],
    );
    if (m === null) return "That person isn't on your team.";
    if (input.status === "disabled") {
      if (input.userId === input.actorUserId) return "You can't turn off your own access.";
      if (m.role === "owner") {
        const owners = await tx.one<{ n: number }>(
          "SELECT count(*)::int AS n FROM memberships WHERE tenant_id = $1 AND role = 'owner' AND status = 'active'",
          [input.tenantId],
        );
        if ((owners?.n ?? 0) <= 1) return "The company needs at least one owner.";
      }
      await tx.query(
        "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND tenant_id = $2 AND revoked_at IS NULL",
        [input.userId, input.tenantId],
      );
    }
    // Turning access back on returns someone to "invited" if they never set a password.
    let status: string | null = null;
    if (input.status === "disabled") status = "disabled";
    if (input.status === "active" && m.status === "disabled") {
      const pw = await tx.one<{ set: boolean }>("SELECT password_hash IS NOT NULL AS set FROM users WHERE id = $1", [
        input.userId,
      ]);
      status = pw?.set ? "active" : "invited";
      // Turning someone back on takes a license: say so plainly instead of failing.
      const room = await tx.one<{ used: number; limit: number }>(
        `SELECT (SELECT count(*)::int FROM memberships WHERE tenant_id = $1 AND role <> 'crew' AND status <> 'disabled') AS used,
                (SELECT user_limit FROM tenants WHERE id = $1) AS limit`,
        [input.tenantId],
      );
      if (room && room.used >= room.limit)
        return `All ${room.limit} user licenses on your plan are in use. Turn someone else off or move to a bigger plan first.`;
    }
    await tx.query(
      "UPDATE memberships SET title = COALESCE($3, title), status = COALESCE($4, status) WHERE tenant_id = $1 AND user_id = $2",
      [input.tenantId, input.userId, input.title?.trim().slice(0, 60) ?? null, status],
    );
    await tx.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
       VALUES ($1, $2, 'team_member.updated', 'user', $3, $4)`,
      [input.tenantId, input.actorUserId, input.userId, JSON.stringify({ title: input.title, status: input.status })],
    );
    return null;
  });
}
