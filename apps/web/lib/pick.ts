import "server-only";
import { isDivision, type TenantTx } from "@reroof/db";
import { db } from "./server";

const TOKEN = /^[A-Za-z0-9_-]{40,60}$/;

/**
 * The homeowner's link has no login. The token says which company and division it belongs
 * to; from there it works inside that company and division only, like any other request.
 */
export async function withOffer<T>(token: string, fn: (tx: TenantTx) => Promise<T>): Promise<T | null> {
  if (!TOKEN.test(token)) return null;
  const owner = await db().platform((tx) =>
    tx.one<{ tenant_id: string; division: string }>("SELECT tenant_id, division FROM install_offers WHERE token = $1", [
      token,
    ]),
  );
  if (owner === null || !isDivision(owner.division)) return null;
  return db().withTenant(owner.tenant_id, fn, { division: owner.division });
}
