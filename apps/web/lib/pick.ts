import "server-only";
import { findPortalLink, isDivision, openReportLink, type TenantTx } from "@reroof/db";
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

/** Same as withOffer, for a homeowner's invoice link. */
export async function withInvoice<T>(token: string, fn: (tx: TenantTx) => Promise<T>): Promise<T | null> {
  if (!TOKEN.test(token)) return null;
  const owner = await db().platform((tx) =>
    tx.one<{ tenant_id: string; division: string }>(
      "SELECT tenant_id, division FROM job_invoices WHERE token = $1 AND voided_at IS NULL",
      [token],
    ),
  );
  if (owner === null || !isDivision(owner.division)) return null;
  return db().withTenant(owner.tenant_id, fn, { division: owner.division });
}

/** The company behind a homeowner link, for its name, colors and logo. */
export async function tenantOfInvoice(token: string): Promise<string | null> {
  if (!TOKEN.test(token)) return null;
  const row = await db().platform((tx) =>
    tx.one<{ tenant_id: string }>("SELECT tenant_id FROM job_invoices WHERE token = $1", [token]),
  );
  return row?.tenant_id ?? null;
}

/** Same as withOffer, for a certificate of completion link. Also returns the company. */
export async function withCertificate<T>(
  token: string,
  fn: (tx: TenantTx, tenantId: string) => Promise<T>,
): Promise<T | null> {
  if (!TOKEN.test(token)) return null;
  const owner = await db().platform((tx) =>
    tx.one<{ tenant_id: string; division: string }>(
      "SELECT tenant_id, division FROM completion_certificates WHERE token = $1 AND voided_at IS NULL",
      [token],
    ),
  );
  if (owner === null || !isDivision(owner.division)) return null;
  return db().withTenant(owner.tenant_id, (tx) => fn(tx, owner.tenant_id), { division: owner.division });
}

/** A shared photo report link: which company, division and job it opens, if it's still live. */
export async function withReportLink<T>(
  token: string,
  fn: (tx: TenantTx, link: { jobId: string; photoIds: string[]; title: string; tenantId: string }) => Promise<T>,
  opts: { count?: boolean } = {},
): Promise<T | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const link = await db().platform(async (tx) => {
    if (opts.count) return openReportLink(tx, token);
    const r = await tx.one<{ tenant_id: string; division: string; job_id: string; photo_ids: string[]; title: string }>(
      `SELECT tenant_id, division, job_id, photo_ids, title FROM photo_report_links
        WHERE token_sha256 = encode(sha256(convert_to($1, 'UTF8')), 'hex') AND revoked_at IS NULL AND expires_at > now()`,
      [token],
    );
    return r
      ? { tenantId: r.tenant_id, division: r.division, jobId: r.job_id, photoIds: r.photo_ids, title: r.title }
      : null;
  });
  if (link === null || !isDivision(link.division)) return null;
  return db().withTenant(link.tenantId, (tx) => fn(tx, link), { division: link.division });
}

/** A homeowner portal link: works inside its company, division and job only, while it's live. */
export async function withPortal<T>(
  token: string,
  fn: (tx: TenantTx, link: { jobId: string; tenantId: string; linkId: string }) => Promise<T>,
  opts: { count?: boolean } = {},
): Promise<T | null> {
  const link = await db().platform((tx) => findPortalLink(tx, token, Boolean(opts.count)));
  if (link === null || !isDivision(link.division)) return null;
  return db().withTenant(link.tenantId, (tx) => fn(tx, link), { division: link.division });
}
