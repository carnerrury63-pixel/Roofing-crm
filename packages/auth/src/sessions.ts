import { createHash, randomBytes } from "node:crypto";
import { divisionEnabled, isDivision, type Database, type Division, type PlatformTx } from "@reroof/db";
import { isRole, type Role } from "./permissions.js";

export type SignInMethod = "password" | "phone_code" | "platform_switch" | "crew_link" | "google" | "microsoft";

/** How long a session lasts. Crew phones stay signed in longer so they rarely need a new text code. */
export const SESSION_DAYS: Record<"office" | "crew", number> = { office: 14, crew: 30 };

export type SessionUser = {
  sessionId: string;
  userId: string;
  tenantId: string;
  role: Role;
  name: string;
  locale: "en" | "es";
  isPlatformAdmin: boolean;
  expiresAt: Date;
  /**
   * The division this session works in. Null means the person has more than one and
   * hasn't picked yet: screens send them to the division picker.
   */
  division: Division | null;
  /** Divisions this person may open, in display order, with the company's names for them. */
  divisions: { division: Division; label: string }[];
  /** The unlocked search bar that finds customers in every division. */
  canSearchAllDivisions: boolean;
  /** The company's subscription status (beta, trial, active, past_due, restricted, cancelled, complimentary). */
  billingStatus: string | null;
  /** True when the company can only look and export (unpaid past the grace period, or cancelled). */
  readOnly: boolean;
  /** How this session was signed in (a work-email sign-in gets the regular "is the account still on" check). */
  method?: string;
  /** Features still in testing that platform staff turned on for this company. */
  features: string[];
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Starts a session bound to one contractor. Returns the raw token for the cookie;
 * only its hash is stored, so a database leak does not leak live sessions.
 */
export async function createSession(
  tx: PlatformTx,
  input: { userId: string; tenantId: string; role: Role; method: SignInMethod; userAgent?: string; now?: Date },
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const now = input.now ?? new Date();
  const days = input.role === "crew" ? SESSION_DAYS.crew : SESSION_DAYS.office;
  const expiresAt = new Date(now.getTime() + days * 86_400_000);
  await tx.query(
    `INSERT INTO sessions (token_hash, user_id, tenant_id, method, created_at, last_seen_at, expires_at, user_agent)
     VALUES ($1, $2, $3, $4, $5, $5, $6, $7)`,
    [
      hashToken(token),
      input.userId,
      input.tenantId,
      input.method,
      now,
      expiresAt,
      input.userAgent?.slice(0, 300) ?? null,
    ],
  );
  await tx.query(
    `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
     VALUES ($1, $2, 'session.created', 'user', $3, $4)`,
    [input.tenantId, input.userId, input.userId, JSON.stringify({ method: input.method })],
  );
  return { token, expiresAt };
}

/**
 * Looks up a session on every request. It is only valid while the session is unexpired
 * and unrevoked, the contractor is active, and the person's membership is still active.
 * Disabling someone or suspending a contractor takes effect on their next click.
 */
export async function readSession(
  db: Database,
  token: string | undefined,
  now = new Date(),
): Promise<SessionUser | null> {
  if (!token || token.length < 40 || token.length > 60) return null;
  return db.platform(async (tx) => {
    const row = await tx.one<{
      id: string;
      user_id: string;
      tenant_id: string;
      expires_at: Date;
      last_seen_at: Date;
      role: string;
      name: string;
      locale: "en" | "es";
      is_platform_admin: boolean;
      division: string | null;
      can_search_all_divisions: boolean | null;
      billing_status: string | null;
      features: string[];
      method: string;
    }>(
      `SELECT s.id, s.method, s.user_id, s.tenant_id, s.expires_at, s.last_seen_at, m.role, u.name, u.locale, u.is_platform_admin,
              s.division, m.can_search_all_divisions,
              (SELECT ts.status FROM tenant_subscriptions ts WHERE ts.tenant_id = s.tenant_id) AS billing_status,
              ARRAY(SELECT f.feature FROM tenant_features f WHERE f.tenant_id = s.tenant_id) AS features
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN tenants t ON t.id = s.tenant_id AND t.status = 'active'
         LEFT JOIN memberships m ON m.tenant_id = s.tenant_id AND m.user_id = s.user_id AND m.status = 'active'
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2`,
      [hashToken(token), now],
    );
    if (row === null) return null;
    // Platform staff switched into a tenant have no membership there; they act as owner, audited.
    const role = row.role ?? (row.is_platform_admin ? "owner" : null);
    if (!isRole(role)) return null;
    // Platform staff can open every division that's on; everyone else, the ones granted to them.
    const divisions = await tx.query<{ division: string; label: string }>(
      row.role === null
        ? `SELECT division, label FROM tenant_divisions WHERE tenant_id = $1 AND active ORDER BY sort_order, division`
        : `SELECT d.division, d.label FROM tenant_divisions d
             JOIN membership_divisions md ON md.tenant_id = d.tenant_id AND md.division = d.division
            WHERE d.tenant_id = $1 AND d.active AND md.user_id = $2
            ORDER BY d.sort_order, d.division`,
      row.role === null ? [row.tenant_id] : [row.tenant_id, row.user_id],
    );
    // A paused division (restoration before launch) is hidden from everyone, even if switched on.
    const allowed = divisions.filter(
      (d): d is { division: Division; label: string } => isDivision(d.division) && divisionEnabled(d.division),
    );
    // The picked division if still allowed; otherwise the only one they have; otherwise none (pick first).
    const picked = allowed.find((d) => d.division === row.division);
    const division: Division | null =
      picked?.division ?? (allowed.length === 1 ? (allowed[0]?.division ?? null) : null);
    if (now.getTime() - new Date(row.last_seen_at).getTime() > 5 * 60_000) {
      await tx.query("UPDATE sessions SET last_seen_at = $2 WHERE id = $1", [row.id, now]);
    }
    return {
      sessionId: row.id,
      userId: row.user_id,
      tenantId: row.tenant_id,
      role,
      name: row.name,
      locale: row.locale,
      isPlatformAdmin: row.is_platform_admin,
      expiresAt: new Date(row.expires_at),
      division,
      divisions: allowed,
      canSearchAllDivisions: row.can_search_all_divisions === true || (row.role === null && row.is_platform_admin),
      billingStatus: row.billing_status,
      // Unpaid past the grace period, or cancelled: the company can look and export but not change anything.
      // Platform staff helping a company are never locked out.
      readOnly: (row.billing_status === "restricted" || row.billing_status === "cancelled") && !row.is_platform_admin,
      features: row.features,
      method: row.method,
    };
  });
}

/**
 * Switches a session into a division. Refused unless the person has access to it and it's on.
 * Every switch is written to the audit log.
 */
export async function setSessionDivision(db: Database, user: SessionUser, division: Division): Promise<void> {
  if (!user.divisions.some((d) => d.division === division)) {
    throw new Error("You don't have access to that division. Ask your owner.");
  }
  await db.platform(async (tx) => {
    await tx.query("UPDATE sessions SET division = $2 WHERE id = $1 AND revoked_at IS NULL", [
      user.sessionId,
      division,
    ]);
    await tx.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
       VALUES ($1, $2, 'session.division', 'user', $3, $4)`,
      [user.tenantId, user.userId, user.userId, JSON.stringify({ division })],
    );
  });
}

export async function revokeSession(db: Database, token: string): Promise<void> {
  await db.platform((tx) =>
    tx.query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [hashToken(token)]),
  );
}

/** Signs a person out everywhere, for example after a password change or when they leave. */
export async function revokeAllSessions(db: Database, userId: string): Promise<number> {
  const rows = await db.platform((tx) =>
    tx.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id", [userId]),
  );
  return rows.length;
}
