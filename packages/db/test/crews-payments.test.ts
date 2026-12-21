import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  assignCrew,
  coiStatus,
  createLead,
  inviteCrewMember,
  listCrews,
  listPayments,
  recordPayment,
  removeCrewMember,
  saveCrew,
  voidPayment,
  type Database,
} from "../src/index.js";

const TODAY = "2027-01-04";
let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

const crew = {
  name: "Reyes Roofing",
  isSubcontractor: true,
  phone: "615-555-0122",
  coiExpiresOn: "2027-01-20",
  notes: "",
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

describe("crews", () => {
  it("warns about insurance but never blocks", () => {
    expect(coiStatus(null, TODAY)).toBe("none");
    expect(coiStatus("2027-01-03", TODAY)).toBe("expired");
    expect(coiStatus("2027-01-20", TODAY)).toBe("soon");
    expect(coiStatus("2027-06-01", TODAY)).toBe("ok");
  });

  it("adds a crew with members, refuses a duplicate name, and keeps companies apart", async () => {
    const saved = await db.withTenant(a.tenantId, (tx) => saveCrew(tx, crew));
    if (!saved.ok) throw new Error(saved.problems.join(" "));
    expect(await db.withTenant(a.tenantId, (tx) => saveCrew(tx, { ...crew, name: "reyes roofing" }))).toEqual({
      ok: false,
      problems: ["You already have a crew with that name."],
    });
    await inviteCrewMember(db, {
      tenantId: a.tenantId,
      crewId: saved.id,
      phone: "6155550133",
      name: "Luis Reyes",
      isLead: true,
      locale: "es",
      invitedBy: a.ownerId,
    });
    const list = await db.withTenant(a.tenantId, (tx) => listCrews(tx, TODAY));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Reyes Roofing", coi: "soon", contactPhone: "+16155550122" });
    expect(list[0]?.members).toEqual([
      expect.objectContaining({ name: "Luis Reyes", isLead: true, locale: "es", phone: "+16155550133" }),
    ]);
    expect(await db.withTenant(b.tenantId, (tx) => listCrews(tx, TODAY))).toEqual([]);
    await db.withTenant(a.tenantId, (tx) => removeCrewMember(tx, saved.id, list[0]!.members[0]!.userId));
    expect((await db.withTenant(a.tenantId, (tx) => listCrews(tx, TODAY)))[0]?.members).toEqual([]);
  });

  it("assigns a crew to a job, only this company's", async () => {
    const { jobId } = await db.withTenant(a.tenantId, (tx) =>
      createLead(tx, {
        customer: { name: "Pat" },
        property: { street: "1 St", city: "X", state: "TN", zip: "37000" },
        track: "retail",
      }),
    );
    const theirs = await db.withTenant(b.tenantId, (tx) => saveCrew(tx, { ...crew, name: "Other Co Crew" }));
    if (!theirs.ok) throw new Error("fixture");
    expect(await db.withTenant(a.tenantId, (tx) => assignCrew(tx, { jobId, crewId: theirs.id }))).toBe(
      "Pick one of your crews.",
    );
    const mine = (await db.withTenant(a.tenantId, (tx) => listCrews(tx, TODAY)))[0]!;
    expect(await db.withTenant(a.tenantId, (tx) => assignCrew(tx, { jobId, crewId: mine.id }))).toBeNull();
    const row = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ crew_id: string }>("SELECT crew_id FROM jobs WHERE id = $1", [jobId]),
    );
    expect(row?.crew_id).toBe(mine.id);
  });
});

describe("payments", () => {
  it("deposits add up on the job; a voided one stops counting but stays in the history", async () => {
    const { jobId } = await db.withTenant(a.tenantId, (tx) =>
      createLead(tx, {
        customer: { name: "Lee" },
        property: { street: "2 St", city: "X", state: "TN", zip: "37000" },
        track: "retail",
      }),
    );
    const pay = (amount: string, kind = "deposit", receivedOn = TODAY) =>
      db.withTenant(a.tenantId, (tx) =>
        recordPayment(tx, { jobId, kind, method: "check", amount, receivedOn, reference: "#1042" }, { today: TODAY }),
      );
    expect(await pay("abc")).toEqual(["Enter the amount, like 7,186.00."]);
    expect(await pay("100", "deposit", "2027-02-01")).toEqual(["Pick the day it was received (not in the future)."]);
    expect(await pay("5,000.00")).toEqual([]);
    expect(await pay("2,186.50")).toEqual([]);
    expect(await pay("900", "progress")).toEqual([]);
    const deposit = async () =>
      (
        await db.withTenant(a.tenantId, (tx) =>
          tx.one<{ d: number }>("SELECT deposit_verified_cents AS d FROM jobs WHERE id = $1", [jobId]),
        )
      )?.d;
    expect(await deposit()).toBe(718_650);
    const list = await db.withTenant(a.tenantId, (tx) => listPayments(tx, jobId));
    await db.withTenant(a.tenantId, (tx) => voidPayment(tx, { jobId, paymentId: list[0]!.id, actorUserId: a.ownerId }));
    expect(await deposit()).toBe(218_650);
    const after = await db.withTenant(a.tenantId, (tx) => listPayments(tx, jobId));
    expect(after.map((p) => p.voided)).toEqual([true, false, false]);
    expect(await db.withTenant(b.tenantId, (tx) => listPayments(tx, jobId))).toEqual([]);
  });
});
