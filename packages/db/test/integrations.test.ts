// The integrations page tells the truth: nothing shows as working unless it is, and activity is the company's own.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { companyIntegrations, createLead, type Database, type Integration } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  const { jobId } = await db.withTenant(a.tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Pat Payer", phone: "+16155550123" },
      property: { street: "1 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
      salesRepId: a.ownerId,
    }),
  );
  await db.withTenant(a.tenantId, (tx) =>
    tx.query(
      `INSERT INTO job_payments (job_id, kind, method, amount_cents, received_on, recorded_by)
       VALUES ($1, 'deposit', 'check', 100000, CURRENT_DATE, $2)`,
      [jobId, a.ownerId],
    ),
  );
});
afterAll(async () => drop());

const env = { emailConnected: false, smsConnected: false, roofScanOpen: false };
const all = async (tenantId: string, e = env) =>
  (await db.withTenant(tenantId, (tx) => companyIntegrations(tx, e))).flatMap((g) => g.items);
const find = (items: Integration[], key: string) => items.find((i) => i.key === key);

describe("integrations page", () => {
  it("never shows an outside connection as working when it isn't connected", async () => {
    const items = await all(a.tenantId);
    const working = items.filter((i) => i.state === "working").map((i) => i.key);
    expect(working).toEqual(["photos", "files"]); // stored in RooferPrime itself
    expect(find(items, "email")?.state).toBe("manual");
    expect(find(items, "sms")?.state).toBe("off");
    for (const k of ["quickbooks", "eagleview", "hover", "abc-supply", "srs-distribution", "qxo"])
      expect(find(items, k)?.state).toBe("awaiting_approval");
    // Every item that isn't working says what it takes.
    for (const i of items.filter((i) => !["working", "manual"].includes(i.state))) expect(i.needs).toBeTruthy();
  });

  it("follows the real switches", async () => {
    const items = await all(a.tenantId, { emailConnected: true, smsConnected: false, roofScanOpen: true });
    expect(find(items, "email")?.state).toBe("working");
    expect(find(items, "roof-scan")?.state).toBe("test");
  });

  it("shows each company only its own activity", async () => {
    expect(find(await all(a.tenantId), "payments-manual")?.activity).toMatch(/^1 payment recorded/);
    expect(find(await all(b.tenantId), "payments-manual")?.activity).toBeNull();
  });
});
