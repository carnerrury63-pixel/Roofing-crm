// Signing in to the CRM with your own Google or Microsoft email. One linked account per person per provider.
// Sign-ins match on the account's permanent id (subject), never on the address alone. The same permission lets
// the CRM send from that address. A regular check asks Google or Microsoft whether the account still works; when
// the company has shut it off, the person's CRM sessions end. Platform-level: called with a PlatformTx only.
import type { MailProvider } from "./mail.js";
import type { PlatformTx } from "./tenant-db.js";

export type Identity = {
  id: string;
  userId: string;
  provider: MailProvider;
  email: string;
  displayName: string;
  canSend: boolean;
  linkedAt: Date;
  lastSignedInAt: Date | null;
  lastCheckedAt: Date | null;
  blockedAt: Date | null;
  blockedReason: string | null;
};

type Row = {
  id: string;
  user_id: string;
  provider: MailProvider;
  email: string;
  display_name: string;
  can_send: boolean;
  linked_at: Date;
  last_signed_in_at: Date | null;
  last_checked_at: Date | null;
  blocked_at: Date | null;
  blocked_reason: string | null;
};
const COLS =
  "id, user_id, provider, email, display_name, can_send, linked_at, last_signed_in_at, last_checked_at, blocked_at, blocked_reason";
const shape = (r: Row): Identity => ({
  id: r.id,
  userId: r.user_id,
  provider: r.provider,
  email: r.email,
  displayName: r.display_name,
  canSend: r.can_send,
  linkedAt: r.linked_at,
  lastSignedInAt: r.last_signed_in_at,
  lastCheckedAt: r.last_checked_at,
  blockedAt: r.blocked_at,
  blockedReason: r.blocked_reason,
});

export const PROVIDER_LABEL: Record<MailProvider, string> = { google: "Google", microsoft: "Microsoft" };

/** Writes the same entry into the audit log of every company the person belongs to. */
async function auditEverywhere(
  tx: PlatformTx,
  userId: string,
  actor: string | null,
  action: string,
  data: object,
): Promise<void> {
  await tx.query(
    `INSERT INTO audit_log (tenant_id, actor_user_id, action, entity, entity_id, data)
     SELECT tenant_id, $2::uuid, $3, 'user', $1::text, $4::jsonb FROM memberships WHERE user_id = $1::uuid`,
    [userId, actor, action, JSON.stringify(data)],
  );
}

export async function identityBySubject(
  tx: PlatformTx,
  provider: MailProvider,
  subject: string,
): Promise<Identity | null> {
  const r = await tx.one<Row>(
    `SELECT ${COLS} FROM user_identities WHERE provider = $1 AND subject = $2 AND unlinked_at IS NULL`,
    [provider, subject],
  );
  return r ? shape(r) : null;
}

export async function identitiesForUser(tx: PlatformTx, userId: string): Promise<Identity[]> {
  const rows = await tx.query<Row>(
    `SELECT ${COLS} FROM user_identities WHERE user_id = $1 AND unlinked_at IS NULL ORDER BY provider`,
    [userId],
  );
  return rows.map(shape);
}

/** Which of these people sign in with their email (for the team list). */
export async function identitiesForUsers(tx: PlatformTx, userIds: string[]): Promise<Map<string, Identity[]>> {
  const out = new Map<string, Identity[]>();
  if (userIds.length === 0) return out;
  const rows = await tx.query<Row>(
    `SELECT ${COLS} FROM user_identities WHERE user_id = ANY($1::uuid[]) AND unlinked_at IS NULL ORDER BY provider`,
    [userIds.slice(0, 1000)],
  );
  for (const r of rows) out.set(r.user_id, [...(out.get(r.user_id) ?? []), shape(r)]);
  return out;
}

export async function hasEmailSignIn(tx: PlatformTx, userId: string): Promise<boolean> {
  return (await tx.one("SELECT 1 FROM user_identities WHERE user_id = $1 AND unlinked_at IS NULL", [userId])) !== null;
}

/**
 * Links an email account to a person (or refreshes the link). The account must not belong to someone else.
 * A person can have one Google and one Microsoft account; linking a different one of the same kind replaces it.
 */
export async function linkIdentity(
  tx: PlatformTx,
  input: {
    userId: string;
    provider: MailProvider;
    subject: string;
    email: string;
    displayName: string;
    tokenLocked: string | null;
    canSend: boolean;
    actor: string | null;
  },
): Promise<{ id: string } | { problem: string }> {
  const taken = await identityBySubject(tx, input.provider, input.subject);
  if (taken && taken.userId !== input.userId) {
    return { problem: `That ${PROVIDER_LABEL[input.provider]} account is already used by another person's login.` };
  }
  if (taken) {
    await noteIdentitySignIn(tx, taken.id, input);
    return { id: taken.id };
  }
  await tx.query(
    `UPDATE user_identities SET unlinked_at = now(), unlinked_by = $3, token_locked = NULL
      WHERE user_id = $1 AND provider = $2 AND unlinked_at IS NULL`,
    [input.userId, input.provider, input.actor],
  );
  const row = await tx.one<{ id: string }>(
    `INSERT INTO user_identities (user_id, provider, subject, email, display_name, token_locked, can_send,
                                  last_signed_in_at, last_checked_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now()) RETURNING id`,
    [
      input.userId,
      input.provider,
      input.subject.slice(0, 300),
      input.email.toLowerCase().slice(0, 254),
      input.displayName.slice(0, 120),
      input.tokenLocked,
      input.canSend && input.tokenLocked !== null,
    ],
  );
  if (!row) return { problem: "The link couldn't be saved. Try again." };
  await auditEverywhere(tx, input.userId, input.actor, "identity.linked", {
    provider: input.provider,
    email: input.email.toLowerCase(),
  });
  return { id: row.id };
}

/** A fresh sign-in: the account works, so any block is cleared. A new key replaces the old one when given. */
export async function noteIdentitySignIn(
  tx: PlatformTx,
  id: string,
  input: { email: string; displayName: string; tokenLocked: string | null; canSend: boolean },
): Promise<void> {
  await tx.query(
    `UPDATE user_identities SET last_signed_in_at = now(), last_checked_at = now(), blocked_at = NULL,
            blocked_reason = NULL, last_error = NULL, email = $2, display_name = $3,
            token_locked = coalesce($4, token_locked),
            can_send = CASE WHEN $4::text IS NOT NULL THEN $5 ELSE can_send END
      WHERE id = $1`,
    [id, input.email.toLowerCase().slice(0, 254), input.displayName.slice(0, 120), input.tokenLocked, input.canSend],
  );
}

/** Stops email sign-in for a person (by an owner, or the person). Their sessions end too. */
export async function unlinkIdentity(
  tx: PlatformTx,
  input: { userId: string; identityId: string; actor: string },
): Promise<string | null> {
  const r = await tx.one<{ provider: string; email: string }>(
    `UPDATE user_identities SET unlinked_at = now(), unlinked_by = $3, token_locked = NULL, can_send = false
      WHERE id = $1 AND user_id = $2 AND unlinked_at IS NULL RETURNING provider, email`,
    [input.identityId, input.userId, input.actor],
  );
  if (!r) return "That sign-in wasn't found.";
  await tx.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [input.userId]);
  await auditEverywhere(tx, input.userId, input.actor, "identity.unlinked", { provider: r.provider, email: r.email });
  return null;
}

/**
 * Linked accounts that are due for a check: someone is signed in with them, and they weren't checked lately.
 * Each one is claimed (marked checked now) so two runs never check the same account at once.
 */
export async function identitiesToCheck(
  tx: PlatformTx,
  opts: { everyMinutes?: number; limit?: number; userId?: string } = {},
): Promise<{ id: string; userId: string; provider: MailProvider; tokenLocked: string }[]> {
  const rows = await tx.query<{ id: string; user_id: string; provider: MailProvider; token_locked: string }>(
    `UPDATE user_identities u SET last_checked_at = now()
      WHERE u.id IN (
        SELECT i.id FROM user_identities i
         WHERE i.unlinked_at IS NULL AND i.blocked_at IS NULL AND i.token_locked IS NOT NULL
           AND (i.last_checked_at IS NULL OR i.last_checked_at < now() - make_interval(mins => $1::int))
           AND ($3::uuid IS NULL OR i.user_id = $3::uuid)
           AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = i.user_id AND s.revoked_at IS NULL
                                                  AND s.expires_at > now())
         ORDER BY i.last_checked_at NULLS FIRST LIMIT $2
         FOR UPDATE SKIP LOCKED)
      RETURNING u.id, u.user_id, u.provider, u.token_locked`,
    [opts.everyMinutes ?? 14, Math.min(500, opts.limit ?? 200), opts.userId ?? null],
  );
  return rows.map((r) => ({ id: r.id, userId: r.user_id, provider: r.provider, tokenLocked: r.token_locked }));
}

/** The account still works. Google or Microsoft may hand back a new key. */
export async function noteIdentityOk(tx: PlatformTx, id: string, newTokenLocked: string | null): Promise<void> {
  await tx.query(
    `UPDATE user_identities SET last_checked_at = now(), last_error = NULL,
            token_locked = coalesce($2, token_locked) WHERE id = $1 AND unlinked_at IS NULL`,
    [id, newTokenLocked],
  );
}

/** Couldn't reach Google or Microsoft: try again next time, don't lock anyone out over it. */
export async function noteIdentityTrouble(tx: PlatformTx, id: string, error: string): Promise<void> {
  await tx.query("UPDATE user_identities SET last_checked_at = now(), last_error = $2 WHERE id = $1", [
    id,
    error.slice(0, 500),
  ]);
}

/**
 * Google or Microsoft says the account is shut off or the permission is gone: the person is signed out of the
 * CRM everywhere, and can only get back in by signing in with that account again (which only works if it's
 * been turned back on).
 */
export async function blockIdentity(tx: PlatformTx, id: string, reason: string): Promise<number> {
  const r = await tx.one<{ user_id: string; provider: string }>(
    `UPDATE user_identities SET blocked_at = now(), blocked_reason = $2, last_checked_at = now(), can_send = false
      WHERE id = $1 AND unlinked_at IS NULL AND blocked_at IS NULL RETURNING user_id, provider`,
    [id, reason.slice(0, 300)],
  );
  if (!r) return 0;
  const ended = await tx.query(
    "UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id",
    [r.user_id],
  );
  await auditEverywhere(tx, r.user_id, null, "identity.blocked", {
    provider: r.provider,
    reason,
    sessions: ended.length,
  });
  return ended.length;
}

export type Sender = {
  identityId: string;
  userId: string;
  provider: MailProvider;
  email: string;
  displayName: string;
  tokenLocked: string;
  linkedAt: Date;
};

/** The people (of these) who can send from their own address, active in this company. */
export async function sendersFor(tx: PlatformTx, tenantId: string, userIds: string[]): Promise<Map<string, Sender>> {
  const out = new Map<string, Sender>();
  const ids = [...new Set(userIds)].slice(0, 200);
  if (ids.length === 0) return out;
  const rows = await tx.query<{
    id: string;
    user_id: string;
    provider: MailProvider;
    email: string;
    display_name: string;
    token_locked: string;
    linked_at: Date;
  }>(
    `SELECT i.id, i.user_id, i.provider, i.email, i.display_name, i.token_locked, i.linked_at
       FROM user_identities i
       JOIN memberships m ON m.user_id = i.user_id AND m.tenant_id = $1 AND m.status = 'active'
      WHERE i.user_id = ANY($2::uuid[]) AND i.unlinked_at IS NULL AND i.blocked_at IS NULL
        AND i.can_send AND i.token_locked IS NOT NULL
      ORDER BY i.last_signed_in_at DESC NULLS LAST`,
    [tenantId, ids],
  );
  for (const r of rows) {
    if (out.has(r.user_id)) continue;
    out.set(r.user_id, {
      identityId: r.id,
      userId: r.user_id,
      provider: r.provider,
      email: r.email,
      displayName: r.display_name,
      tokenLocked: r.token_locked,
      linkedAt: r.linked_at,
    });
  }
  return out;
}

/** Sending failed because the permission is gone: stop sending from this address until they sign in again. */
export async function noteSenderRevoked(tx: PlatformTx, identityId: string, error: string): Promise<void> {
  await tx.query("UPDATE user_identities SET can_send = false, last_error = $2 WHERE id = $1", [
    identityId,
    error.slice(0, 500),
  ]);
}

export async function replaceSenderToken(tx: PlatformTx, identityId: string, tokenLocked: string): Promise<void> {
  await tx.query("UPDATE user_identities SET token_locked = $2 WHERE id = $1 AND unlinked_at IS NULL", [
    identityId,
    tokenLocked,
  ]);
}
