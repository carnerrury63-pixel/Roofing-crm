// Homeowner portal links: only a fingerprint is kept, links open one job in one company, and turned-off, expired,
// lost-job and other-company links open nothing.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  createLead,
  createPortalLink,
  findPortalLink,
  isPortalToken,
  listPortalLinks,
  revokeJobPortalLinks,
  revokePortalLink,
  type Database,
  type TenantTx,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobA: string;
let jobB: string;

const lead = (tx: TenantTx, rep: string, name: string) =>
  createLead(tx, {
    customer: { name, phone: "+16155550111" },
    property: { street: "9 Elm St", city: "Franklin", state: "TN", zip: "37064" },
    track: "retail",
    salesRepId: rep,
  });
const inA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);
const find = (token: string, count = false) => db.platform((tx) => findPortalLink(tx, token, count));
const make = async (jobId = jobA) => {
  const r = await inA((tx) => createPortalLink(tx, { jobId, userId: a.ownerId }));
  if ("problem" in r) throw new Error(r.problem);
  return r;
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  jobA = (await inA((tx) => lead(tx, a.ownerId, "Ann Portal"))).jobId;
  jobB = (await db.withTenant(b.tenantId, (tx) => lead(tx, b.ownerId, "Ben Portal"))).jobId;
});
afterAll(async () => drop());

describe("homeowner portal links", () => {
  it("checks the shape of a link", () => {
    expect(isPortalToken("a".repeat(32))).toBe(true);
    expect(isPortalToken("short")).toBe(false);
    expect(isPortalToken("x".repeat(31) + "/")).toBe(false);
  });

  it("opens the right job, counts openings, and stores only a fingerprint", async () => {
    const { token, id } = await make();
    const found = await find(token, true);
    expect(found).toEqual({ tenantId: a.tenantId, division: "roofing", jobId: jobA, linkId: id });
    await find(token, true);
    await find(token, false);
    const [l] = await inA((tx) => listPortalLinks(tx, jobA));
    expect(l?.openedCount).toBe(2);
    const raw = await db.platform((tx) => tx.query("SELECT * FROM portal_links"));
    expect(JSON.stringify(raw)).not.toContain(token);
  });

  it("a made-up link opens nothing", async () => {
    expect(await find("Z".repeat(32))).toBeNull();
  });

  it("a turned-off link opens nothing", async () => {
    const { token, id } = await make();
    expect(await inA((tx) => revokePortalLink(tx, jobA, id, a.ownerId))).toBeNull();
    expect(await find(token)).toBeNull();
  });

  it("an expired link opens nothing", async () => {
    const { token, id } = await make();
    await db.platform((tx) =>
      tx.query(
        "UPDATE portal_links SET created_at = now() - interval '200 days', expires_at = now() - interval '1 minute' WHERE id = $1",
        [id],
      ),
    );
    expect(await find(token)).toBeNull();
  });

  it("losing the job turns off every link", async () => {
    const { token } = await make();
    expect(await inA((tx) => revokeJobPortalLinks(tx, jobA, a.ownerId))).toBeGreaterThan(0);
    expect(await find(token)).toBeNull();
  });

  it("another company can't see, make or turn off links on this job", async () => {
    const { id } = await make();
    const seen = await db.withTenant(b.tenantId, (tx) => listPortalLinks(tx, jobA));
    expect(seen).toEqual([]);
    const made = await db.withTenant(b.tenantId, (tx) => createPortalLink(tx, { jobId: jobA, userId: b.ownerId }));
    expect("problem" in made).toBe(true);
    const off = await db.withTenant(b.tenantId, (tx) => revokePortalLink(tx, jobA, id, b.ownerId));
    expect(off).not.toBeNull();
    expect(await db.withTenant(b.tenantId, (tx) => listPortalLinks(tx, jobB))).toEqual([]);
  });
});
