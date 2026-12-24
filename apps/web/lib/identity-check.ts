import "server-only";
import {
  blockIdentity,
  identitiesToCheck,
  lockToken,
  mailKey,
  noteIdentityOk,
  noteIdentityTrouble,
  unlockToken,
} from "@reroof/db";
import { accessToken, providerConfig } from "./mail-providers";
import { db } from "./server";

type Fetch = typeof fetch;

/**
 * Asks Google or Microsoft whether linked email accounts still work. When the company has shut one off (or the
 * person took the CRM's permission away), their CRM sessions end. If Google or Microsoft can't be reached,
 * nobody is locked out: it's tried again next time.
 */
export async function checkLinkedAccounts(
  opts: { userId?: string; limit?: number; everyMinutes?: number; f?: Fetch } = {},
): Promise<{ checked: number; locked: number; trouble: number }> {
  const key = mailKey();
  if (!key) return { checked: 0, locked: 0, trouble: 0 };
  const due = await db().platform((tx) =>
    identitiesToCheck(tx, {
      ...(opts.userId ? { userId: opts.userId } : {}),
      limit: opts.limit ?? 100,
      everyMinutes: opts.everyMinutes ?? 14,
    }),
  );
  let locked = 0;
  let trouble = 0;
  for (const i of due) {
    const cfg = providerConfig(i.provider);
    const refresh = unlockToken(i.tokenLocked, key);
    if (!cfg || !refresh) {
      await db().platform((tx) => noteIdentityTrouble(tx, i.id, "The server's keys are missing or changed."));
      trouble++;
      continue;
    }
    const r = await accessToken(i.provider, cfg, refresh, opts.f).catch(() => ({
      problem: "Couldn't reach Google or Microsoft.",
      revoked: false,
    }));
    if ("token" in r) {
      const fresh = r.newRefresh ? lockToken(r.newRefresh, key) : null;
      await db().platform((tx) => noteIdentityOk(tx, i.id, fresh));
    } else if (r.revoked) {
      await db().platform((tx) =>
        blockIdentity(tx, i.id, "The email account was shut off, or it no longer allows the CRM."),
      );
      locked++;
    } else {
      await db().platform((tx) => noteIdentityTrouble(tx, i.id, r.problem));
      trouble++;
    }
  }
  return { checked: due.length, locked, trouble };
}
