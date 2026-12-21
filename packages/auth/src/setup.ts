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
