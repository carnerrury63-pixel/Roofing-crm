import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { inviteCrewMember, normalizeUsPhone, type Database } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let crewA: string;
let crewB: string;

async function makeCrew(tenantId: string, name: string): Promise<string> {
  const row = await db.withTenant(tenantId, (tx) =>
    tx.one<{ id: string }>("INSERT INTO crews (name) VALUES ($1) RETURNING id", [name]),
  );
  return row!.id;
}

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  crewA = await makeCrew(a.tenantId, "Ortiz Roofing (sub)");
  crewB = await makeCrew(b.tenantId, "Ortiz Roofing (sub)");
});

afterAll(async () => drop());

describe("phone numbers", () => {
  it("normalizes US numbers and rejects bad ones", () => {
    expect(normalizeUsPhone("(615) 555-0142")).toBe("+16155550142");
    expect(normalizeUsPhone("1-615-555-0142")).toBe("+16155550142");
    expect(normalizeUsPhone("555-0142")).toBeNull();
    expect(normalizeUsPhone("(015) 555-0142")).toBeNull();
  });
});

describe("crew logins", () => {
  it("are unlimited: crew never count toward the seat limit", async () => {
    await db.platform((tx) => tx.query("UPDATE tenants SET user_limit = 2 WHERE id = $1", [a.tenantId]));
    for (let i = 0; i < 30; i += 1) {
      await inviteCrewMember(db, {
        tenantId: a.tenantId,
        crewId: crewA,
        phone: `615555${String(1000 + i)}`,
        name: `Crew Member ${i}`,
        invitedBy: a.ownerId,
      });
    }
    const crew = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ n: string }>("SELECT count(*) AS n FROM memberships WHERE role = 'crew'"),
    );
    expect(Number(crew?.n)).toBe(30);
  });

  it("office seats still stop at the limit", async () => {
    const add = (email: string) =>
      db.platform(async (tx) => {
        const u = await tx.one<{ id: string }>("INSERT INTO users (email, name) VALUES ($1, 'Office') RETURNING id", [
          email,
        ]);
        await tx.query("INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, 'office')", [
          a.tenantId,
          u!.id,
        ]);
      });
    await add("office1@acme.example"); // owner + 1 = 2 seats
    await expect(add("office2@acme.example")).rejects.toThrow(/seat limit reached/);
  });

  it("promoting a crew member to an office role needs a free seat", async () => {
    const crewUser = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ user_id: string }>("SELECT user_id FROM memberships WHERE role = 'crew' LIMIT 1"),
    );
    await expect(
      db.withTenant(a.tenantId, (tx) =>
        tx.query("UPDATE memberships SET role = 'office' WHERE user_id = $1", [crewUser!.user_id]),
      ),
    ).rejects.toThrow(/seat limit reached/);
  });

  it("one subcontractor can work for two contractors and sees each one separately", async () => {
    const phone = "6155559999";
    const first = await inviteCrewMember(db, {
      tenantId: a.tenantId,
      crewId: crewA,
      phone,
      name: "Luis Sub",
      isLead: true,
      invitedBy: a.ownerId,
    });
    const second = await inviteCrewMember(db, {
      tenantId: b.tenantId,
      crewId: crewB,
      phone,
      name: "Luis Sub",
      invitedBy: b.ownerId,
    });
    expect(second.userId).toBe(first.userId);

    const seenInB = await db.withTenant(b.tenantId, (tx) =>
      tx.query<{ crew_id: string; is_lead: boolean }>("SELECT crew_id, is_lead FROM crew_members WHERE user_id = $1", [
        first.userId,
      ]),
    );
    expect(seenInB).toEqual([{ crew_id: crewB, is_lead: false }]);
  });

  it("cannot put a person on another contractor's crew", async () => {
    await expect(
      inviteCrewMember(db, {
        tenantId: a.tenantId,
        crewId: crewB,
        phone: "6155558888",
        name: "Wrong Crew",
        invitedBy: a.ownerId,
      }),
    ).rejects.toThrow(/crew was not found/);
    await expect(
      db.withTenant(a.tenantId, async (tx) => {
        const u = await tx.one<{ user_id: string }>("SELECT user_id FROM memberships WHERE role = 'crew' LIMIT 1");
        await tx.query("INSERT INTO crew_members (crew_id, user_id) VALUES ($1, $2)", [crewB, u!.user_id]);
      }),
    ).rejects.toThrow(/foreign key|row-level security/);
  });

  it("remembers each crew member's language", async () => {
    const { userId } = await inviteCrewMember(db, {
      tenantId: a.tenantId,
      crewId: crewA,
      phone: "6155557777",
      name: "Rosa Sub",
      locale: "es",
      invitedBy: a.ownerId,
    });
    const row = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ locale: string }>("SELECT locale FROM users WHERE id = $1", [userId]),
    );
    expect(row?.locale).toBe("es");
  });

  it("tenant code sees crew phone numbers only for its own people", async () => {
    const phones = await db.withTenant(b.tenantId, (tx) =>
      tx.query<{ phone: string | null }>("SELECT phone FROM users WHERE phone IS NOT NULL"),
    );
    expect(phones.map((r) => r.phone)).toEqual(["+16155559999"]);
  });
});
