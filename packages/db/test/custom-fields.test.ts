// Each company's own job fields: setup rules, value checks, history, and walls between companies.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  createLead,
  jobCustomValues,
  listCustomFields,
  MAX_FIELDS,
  saveCustomField,
  setCustomFieldActive,
  setJobCustomValues,
  showFieldValue,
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
    property: { street: "5 Pine St", city: "Nashville", state: "TN", zip: "37201" },
    track: "retail",
    salesRepId: rep,
  });

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  jobA = (await db.withTenant(a.tenantId, (tx) => lead(tx, a.ownerId, "Ann Field"))).jobId;
  jobB = (await db.withTenant(b.tenantId, (tx) => lead(tx, b.ownerId, "Ben Field"))).jobId;
});
afterAll(async () => drop());

const inA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);
const field = (label: string, kind: string, choices = "") =>
  inA((tx) => saveCustomField(tx, { id: null, label, kind, choices, sort: 0 }, a.ownerId));

describe("job fields", () => {
  it("adds fields of each kind, with rules on names and pick lists", async () => {
    expect(await field("Gate code", "text")).toBeNull();
    expect(await field("Permit fee", "number")).toBeNull();
    expect(await field("Permit date", "date")).toBeNull();
    expect(await field("HOA", "yes_no")).toBeNull();
    expect(await field("Lead quality", "choice", "Hot\nWarm\nCold\nHot")).toBeNull();
    expect(await field("gate CODE", "text")).toMatch(/already/);
    expect(await field("Bad list", "choice", "Only one")).toMatch(/two choices/);
    expect(await field("", "text")).toMatch(/name/);
    expect(await field("Weird", "photo")).toMatch(/kind/);
    const list = await inA((tx) => listCustomFields(tx));
    expect(list.map((f) => f.label)).toEqual(["Gate code", "Permit fee", "Permit date", "HOA", "Lead quality"]);
    expect(list.find((f) => f.label === "Lead quality")?.choices).toEqual(["Hot", "Warm", "Cold"]);
  });

  it("checks each value against its field and keeps a history", async () => {
    const ids = Object.fromEntries((await inA((tx) => listCustomFields(tx))).map((f) => [f.label, f.id]));
    const set = (v: Record<string, string>) => inA((tx) => setJobCustomValues(tx, jobA, v, a.ownerId));
    expect(
      await set({
        [ids["Permit fee"] as string]: "abc",
        [ids["Permit date"] as string]: "2027-13-45",
        [ids["Lead quality"] as string]: "Lukewarm",
      }),
    ).toHaveLength(3);
    expect(
      await set({
        [ids["Gate code"] as string]: "  #4521  ",
        [ids["Permit fee"] as string]: "$1,250.50",
        [ids["Permit date"] as string]: "2027-04-02",
        [ids.HOA as string]: "yes",
        [ids["Lead quality"] as string]: "Hot",
      }),
    ).toEqual([]);
    const v = await inA((tx) => jobCustomValues(tx, jobA));
    expect(v[ids["Gate code"] as string]).toBe("#4521");
    expect(v[ids["Permit fee"] as string]).toBe("1250.5");
    expect(showFieldValue({ kind: "yes_no" }, v[ids.HOA as string])).toBe("Yes");
    const log = await inA((tx) =>
      tx.query<{ data: Record<string, unknown> }>(
        "SELECT data FROM audit_log WHERE action = 'job.custom_fields' AND entity_id = $1",
        [jobA],
      ),
    );
    expect(Object.keys(log[0]?.data ?? {})).toContain("Gate code");
    // Clearing one leaves the rest alone.
    expect(await set({ [ids["Gate code"] as string]: "" })).toEqual([]);
    const after = await inA((tx) => jobCustomValues(tx, jobA));
    expect(after[ids["Gate code"] as string]).toBeUndefined();
    expect(after[ids.HOA as string]).toBe("yes");
  });

  it("turning a field off hides it but keeps the values; the limit counts only fields in use", async () => {
    const hoa = (await inA((tx) => listCustomFields(tx))).find((f) => f.label === "HOA");
    expect(await inA((tx) => setCustomFieldActive(tx, hoa?.id as string, false, a.ownerId))).toBeNull();
    expect((await inA((tx) => listCustomFields(tx))).some((f) => f.label === "HOA")).toBe(false);
    expect((await inA((tx) => jobCustomValues(tx, jobA)))[hoa?.id as string]).toBe("yes");
    for (let i = (await inA((tx) => listCustomFields(tx))).length; i < MAX_FIELDS; i++)
      expect(await field(`Extra ${i}`, "text")).toBeNull();
    expect(await field("One too many", "text")).toMatch(/up to 15/);
    expect(await inA((tx) => setCustomFieldActive(tx, hoa?.id as string, true, a.ownerId))).toMatch(/up to 15/);
  });

  it("keeps each company's fields and values to itself", async () => {
    expect(await db.withTenant(b.tenantId, (tx) => listCustomFields(tx, { includeOff: true }))).toEqual([]);
    const someField = (await inA((tx) => listCustomFields(tx)))[0];
    // Company B can't fill company A's field, even naming its id.
    expect(
      await db.withTenant(b.tenantId, (tx) =>
        setJobCustomValues(tx, jobB, { [someField?.id as string]: "x" }, b.ownerId),
      ),
    ).toEqual([]);
    expect(await db.withTenant(b.tenantId, (tx) => jobCustomValues(tx, jobB))).toEqual({});
    // Nor reach company A's job.
    expect(await db.withTenant(b.tenantId, (tx) => setJobCustomValues(tx, jobA, {}, b.ownerId))).toEqual([
      "That job wasn't found.",
    ]);
  });
});
