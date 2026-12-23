import type { Database, PlatformTx } from "@reroof/db";
import { hasEmailSignIn, identityBySubject, normalizeUsPhone, type MailProvider } from "@reroof/db";
import type { Locale } from "@reroof/i18n";
import { verifyPassword } from "./password.js";
import { isRole, type Role } from "./permissions.js";
import type { PhoneVerifier } from "./phone-verifier.js";
import { createSession } from "./sessions.js";

export const MAX_FAILURES = 5;
export const FAILURE_WINDOW_MINUTES = 15;
export const LOCK_MINUTES = 15;
export const MAX_CODES_PER_HOUR = 5;

export type TenantChoice = { slug: string; companyName: string };

export type SignInResult =
  | { ok: true; token: string; expiresAt: Date; tenantId: string; role: Role }
  | { ok: false; reason: "invalid" | "locked" | "no_access" | "texts_off" | "too_many_codes" | "use_email" }
  | { ok: false; reason: "choose_tenant"; tenants: TenantChoice[] };

type Membership = { tenant_id: string; slug: string; company_name: string; role: string; status: string };

async function lockedUntil(tx: PlatformTx, identifier: string, now: Date): Promise<Date | null> {
  const row = await tx.one<{ locked_until: Date | null }>(
    "SELECT locked_until FROM sign_in_attempts WHERE identifier = $1",
    [identifier],
  );
  return row?.locked_until && new Date(row.locked_until) > now ? new Date(row.locked_until) : null;
}

async function recordFailure(tx: PlatformTx, identifier: string, now: Date): Promise<void> {
  await tx.query(
    `INSERT INTO sign_in_attempts (identifier, failures, window_start) VALUES ($1, 1, $2::timestamptz)
     ON CONFLICT (identifier) DO UPDATE SET
       failures = CASE WHEN sign_in_attempts.window_start < $2::timestamptz - make_interval(mins => $3::int)
                       THEN 1 ELSE sign_in_attempts.failures + 1 END,
       window_start = CASE WHEN sign_in_attempts.window_start < $2::timestamptz - make_interval(mins => $3::int)
                           THEN $2::timestamptz ELSE sign_in_attempts.window_start END`,
    [identifier, now, FAILURE_WINDOW_MINUTES],
  );
  await tx.query(
    `UPDATE sign_in_attempts SET locked_until = $2::timestamptz + make_interval(mins => $3::int)
      WHERE identifier = $1 AND failures >= $4`,
    [identifier, now, LOCK_MINUTES, MAX_FAILURES],
  );
}

async function clearFailures(tx: PlatformTx, identifier: string): Promise<void> {
  await tx.query("UPDATE sign_in_attempts SET failures = 0, locked_until = NULL WHERE identifier = $1", [identifier]);
}

async function memberships(tx: PlatformTx, userId: string): Promise<Membership[]> {
  return tx.query<Membership>(
    `SELECT m.tenant_id, t.slug, s.company_name, m.role, m.status
       FROM memberships m
       JOIN tenants t ON t.id = m.tenant_id AND t.status = 'active'
       JOIN tenant_settings s ON s.tenant_id = m.tenant_id
      WHERE m.user_id = $1 AND m.status IN ('active', 'invited')
      ORDER BY s.company_name`,
    [userId],
  );
}

/** Picks the contractor to sign into, or asks the person to choose when they belong to several. */
function pick(list: Membership[], tenantSlug: string | undefined): Membership | { choose: TenantChoice[] } | null {
  if (tenantSlug !== undefined) return list.find((m) => m.slug === tenantSlug) ?? null;
  if (list.length === 0) return null;
  if (list.length === 1) return list[0] ?? null;
  return { choose: list.map((m) => ({ slug: m.slug, companyName: m.company_name })) };
}

/** Email and password, for owners, managers, sales, production and office staff. */
export async function signInWithPassword(
  db: Database,
  input: { email: string; password: string; tenantSlug?: string; userAgent?: string; now?: Date },
): Promise<SignInResult> {
  const email = input.email.trim().toLowerCase();
  const now = input.now ?? new Date();
  return db.platform(async (tx) => {
    if (await lockedUntil(tx, email, now)) return { ok: false, reason: "locked" };
    const user = await tx.one<{ id: string; password_hash: string | null }>(
      "SELECT id, password_hash FROM users WHERE email = $1",
      [email],
    );
    const passwordOk = await verifyPassword(input.password, user?.password_hash ?? null);
    if (!user || !passwordOk) {
      await recordFailure(tx, email, now);
      return { ok: false, reason: "invalid" };
    }
    const chosen = pick(
      (await memberships(tx, user.id)).filter((m) => m.status === "active"),
      input.tenantSlug,
    );
    if (chosen === null) return { ok: false, reason: "no_access" };
    if ("choose" in chosen) return { ok: false, reason: "choose_tenant", tenants: chosen.choose };
    if (!isRole(chosen.role)) return { ok: false, reason: "no_access" };
    // Once someone signs in with their Google or Microsoft email, that's their only way in, so shutting off
    // their email shuts off the CRM too. Owners keep their password as a backup so no company locks itself out.
    if (chosen.role !== "owner" && (await hasEmailSignIn(tx, user.id))) {
      await clearFailures(tx, email);
      return { ok: false, reason: "use_email" };
    }
    await clearFailures(tx, email);
    const session = await createSession(tx, {
      userId: user.id,
      tenantId: chosen.tenant_id,
      role: chosen.role,
      method: "password",
      ...(input.userAgent === undefined ? {} : { userAgent: input.userAgent }),
      now,
    });
    return { ok: true, ...session, tenantId: chosen.tenant_id, role: chosen.role };
  });
}

/**
 * Google or Microsoft has just confirmed who this is (by the account's permanent id). Starts a session if that
 * account is linked to a person with access. The caller has already saved the fresh sign-in on the link.
 */
export async function signInWithIdentity(
  db: Database,
  input: { provider: MailProvider; subject: string; tenantSlug?: string; userAgent?: string; now?: Date },
): Promise<SignInResult> {
  const now = input.now ?? new Date();
  return db.platform(async (tx) => {
    const identity = await identityBySubject(tx, input.provider, input.subject);
    if (!identity) return { ok: false, reason: "invalid" };
    const chosen = pick(
      (await memberships(tx, identity.userId)).filter((m) => m.status === "active" && m.role !== "crew"),
      input.tenantSlug,
    );
    if (chosen === null) return { ok: false, reason: "no_access" };
    if ("choose" in chosen) return { ok: false, reason: "choose_tenant", tenants: chosen.choose };
    if (!isRole(chosen.role)) return { ok: false, reason: "no_access" };
    const session = await createSession(tx, {
      userId: identity.userId,
      tenantId: chosen.tenant_id,
      role: chosen.role,
      method: input.provider,
      ...(input.userAgent === undefined ? {} : { userAgent: input.userAgent }),
      now,
    });
    return { ok: true, ...session, tenantId: chosen.tenant_id, role: chosen.role };
  });
}

/** Step 1 of crew sign-in: text a code to a phone that has been invited. */
export async function startPhoneSignIn(
  db: Database,
  verifier: PhoneVerifier,
  input: { phone: string; tenantSlug?: string; now?: Date },
): Promise<{ ok: true } | { ok: false; reason: "invalid" | "no_access" | "texts_off" | "too_many_codes" | "locked" }> {
  if (!verifier.enabled) return { ok: false, reason: "texts_off" };
  const phone = normalizeUsPhone(input.phone);
  if (phone === null) return { ok: false, reason: "invalid" };
  const now = input.now ?? new Date();

  const prepared = await db.platform(async (tx) => {
    if (await lockedUntil(tx, phone, now)) return { ok: false as const, reason: "locked" as const };
    const user = await tx.one<{ id: string; locale: Locale }>("SELECT id, locale FROM users WHERE phone = $1", [phone]);
    const list = user ? await memberships(tx, user.id) : [];
    const target = input.tenantSlug ? list.find((m) => m.slug === input.tenantSlug) : list[0];
    // Don't pay for texts to numbers nobody invited.
    if (!user || !target) return { ok: false as const, reason: "no_access" as const };
    const counted = await tx.one<{ codes_sent: number }>(
      `INSERT INTO sign_in_attempts (identifier, codes_sent, codes_window) VALUES ($1, 1, $2::timestamptz)
       ON CONFLICT (identifier) DO UPDATE SET
         codes_sent = CASE WHEN sign_in_attempts.codes_window < $2::timestamptz - interval '1 hour'
                           THEN 1 ELSE sign_in_attempts.codes_sent + 1 END,
         codes_window = CASE WHEN sign_in_attempts.codes_window < $2::timestamptz - interval '1 hour'
                             THEN $2::timestamptz ELSE sign_in_attempts.codes_window END
       RETURNING codes_sent`,
      [phone, now],
    );
    if ((counted?.codes_sent ?? 0) > MAX_CODES_PER_HOUR) {
      return { ok: false as const, reason: "too_many_codes" as const };
    }
    return { ok: true as const, locale: user.locale, company: target.company_name };
  });
  if (!prepared.ok) return prepared;
  await verifier.sendCode(phone, { locale: prepared.locale, company: prepared.company });
  return { ok: true };
}

/** Step 2 of crew sign-in: check the code and start a 30-day session on this phone. */
export async function finishPhoneSignIn(
  db: Database,
  verifier: PhoneVerifier,
  input: { phone: string; code: string; tenantSlug?: string; userAgent?: string; now?: Date },
): Promise<SignInResult> {
  if (!verifier.enabled) return { ok: false, reason: "texts_off" };
  const phone = normalizeUsPhone(input.phone);
  const code = input.code.replace(/\s/g, "");
  if (phone === null || !/^\d{4,8}$/.test(code)) return { ok: false, reason: "invalid" };
  const now = input.now ?? new Date();

  const locked = await db.platform((tx) => lockedUntil(tx, phone, now));
  if (locked) return { ok: false, reason: "locked" };
  const valid = await verifier.checkCode(phone, code);

  return db.platform(async (tx) => {
    if (!valid) {
      await recordFailure(tx, phone, now);
      return { ok: false, reason: "invalid" };
    }
    const user = await tx.one<{ id: string }>("SELECT id FROM users WHERE phone = $1", [phone]);
    const chosen = user ? pick(await memberships(tx, user.id), input.tenantSlug) : null;
    if (!user || chosen === null) return { ok: false, reason: "no_access" };
    if ("choose" in chosen) return { ok: false, reason: "choose_tenant", tenants: chosen.choose };
    if (!isRole(chosen.role)) return { ok: false, reason: "no_access" };
    // Proving the phone accepts the invite.
    await tx.query(
      "UPDATE memberships SET status = 'active' WHERE tenant_id = $1 AND user_id = $2 AND status = 'invited'",
      [chosen.tenant_id, user.id],
    );
    await clearFailures(tx, phone);
    const session = await createSession(tx, {
      userId: user.id,
      tenantId: chosen.tenant_id,
      role: chosen.role,
      method: "phone_code",
      ...(input.userAgent === undefined ? {} : { userAgent: input.userAgent }),
      now,
    });
    return { ok: true, ...session, tenantId: chosen.tenant_id, role: chosen.role };
  });
}

/** Platform staff open a contractor's account for support. Explicit and audited. */
export async function platformSwitchTenant(
  db: Database,
  input: { adminUserId: string; tenantId: string; reason: string; now?: Date },
): Promise<{ token: string; expiresAt: Date }> {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new Error("Say why you are opening this account.");
  return db.platform(async (tx) => {
    const admin = await tx.one<{ is_platform_admin: boolean }>("SELECT is_platform_admin FROM users WHERE id = $1", [
      input.adminUserId,
    ]);
    if (!admin?.is_platform_admin) throw new Error("Only platform staff can open another account.");
    const tenant = await tx.one<{ id: string }>("SELECT id FROM tenants WHERE id = $1", [input.tenantId]);
    if (!tenant) throw new Error("Unknown tenant.");
    await tx.query(
      `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
       VALUES ($1, $2, 'platform.switched_in', 'tenant', $3, $4)`,
      [input.tenantId, input.adminUserId, input.tenantId, JSON.stringify({ reason })],
    );
    return createSession(tx, {
      userId: input.adminUserId,
      tenantId: input.tenantId,
      role: "owner",
      method: "platform_switch",
      ...(input.now === undefined ? {} : { now: input.now }),
    });
  });
}
