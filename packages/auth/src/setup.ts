import { randomBytes } from "node:crypto";
import type { Database } from "@reroof/db";
import { hashPassword, passwordProblem } from "./password.js";
import { hashToken, revokeAllSessions } from "./sessions.js";

export const SETUP_LINK_HOURS = 24;

/** Makes a one-time link for a person to set their own password. Earlier unused links stop working. */
export async function createPasswordSetupLink(
  db: Database,
  input: { userId: string; baseUrl: string; now?: Date },
): Promise<{ url: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + SETUP_LINK_HOURS * 3_600_000);
  await db.platform(async (tx) => {
    await tx.query("UPDATE password_setup_tokens SET used_at = $2 WHERE user_id = $1 AND used_at IS NULL", [
      input.userId,
      now,
    ]);
    await tx.query(
      "INSERT INTO password_setup_tokens (token_hash, user_id, expires_at, created_at) VALUES ($1, $2, $3, $4)",
      [hashToken(token), input.userId, expiresAt, now],
    );
  });
  return { url: `${input.baseUrl.replace(/\/$/, "")}/setup/${token}`, expiresAt };
}

export type SetupResult = { ok: true; userId: string } | { ok: false; reason: "expired" | "weak"; message: string };

/**
 * Sets the password from a setup link, once. Accepts any pending invites for that
 * person and signs them out everywhere else.
 */
export async function usePasswordSetupLink(
  db: Database,
  input: { token: string; password: string; now?: Date },
): Promise<SetupResult> {
  const now = input.now ?? new Date();
  const problem = passwordProblem(input.password);
  if (problem !== null) return { ok: false, reason: "weak", message: problem };
  const hash = await hashPassword(input.password);
  const userId = await db.platform(async (tx) => {
    const row = await tx.one<{ user_id: string }>(
      `UPDATE password_setup_tokens SET used_at = $2
        WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2
        RETURNING user_id`,
      [hashToken(input.token), now],
    );
    if (row === null) return null;
    await tx.query("UPDATE users SET password_hash = $2 WHERE id = $1", [row.user_id, hash]);
    await tx.query(
      "UPDATE memberships SET status = 'active' WHERE user_id = $1 AND status = 'invited' AND role <> 'crew'",
      [row.user_id],
    );
    return row.user_id;
  });
  if (userId === null) {
    return { ok: false, reason: "expired", message: "This link has expired or was already used. Ask for a new one." };
  }
  await revokeAllSessions(db, userId);
  return { ok: true, userId };
}

/** Who a setup link is for, without using it up. Null when it's expired or used. */
export async function peekSetupLink(
  db: Database,
  token: string,
  now: Date = new Date(),
): Promise<{ userId: string; email: string; name: string } | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  return db.platform((tx) =>
    tx.one<{ userId: string; email: string; name: string }>(
      `SELECT u.id AS "userId", u.email, u.name FROM password_setup_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > $2`,
      [hashToken(token), now],
    ),
  );
}

/**
 * Uses up a setup link because the person chose to sign in with their email instead of a password. Accepts
 * their pending invites and signs them out everywhere else. False if the link was used in the meantime.
 */
export async function useSetupLinkForEmailSignIn(
  db: Database,
  input: { token: string; userId: string; now?: Date },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const ok = await db.platform(async (tx) => {
    const row = await tx.one<{ user_id: string }>(
      `UPDATE password_setup_tokens SET used_at = $3
        WHERE token_hash = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > $3 RETURNING user_id`,
      [hashToken(input.token), input.userId, now],
    );
    if (!row) return false;
    await tx.query(
      "UPDATE memberships SET status = 'active' WHERE user_id = $1 AND status = 'invited' AND role <> 'crew'",
      [input.userId],
    );
    return true;
  });
  if (ok) await revokeAllSessions(db, input.userId);
  return ok;
}
