import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, MIGRATIONS_DIR, twoTenants } from "../../../test-support/db.js";
import {
  createLead,
  createTenant,
  disableDivision,
  enableDivision,
  grantDivision,
  inviteCrewMember,
  migrate,
  revokeDivision,
  searchAllDivisions,
  setCrossDivisionSearch,
  TenantAccessError,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let officeId: string;
let roofJob: { jobId: string; customerId: string };
let restJob: { jobId: string; customerId: string };

const lead = (name: string, street: string) => ({
  customer: { name, phone: "+16155550123" },
  property: { street, city: "Nashville", state: "TN", zip: "37201" },
  track: "insurance" as const,
});

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  await enableDivision(db, { tenantId: a.tenantId, division: "restoration", actorUserId: a.ownerId });
  // Owners start as invited until they set a password; search needs an active membership.
  await db.platform((tx) => tx.query("UPDATE memberships SET status = 'active' WHERE role = 'owner'"));

  // An office person with roofing only and no all-divisions search.
  officeId = (await db.platform((tx) =>
    tx.one<{ id: string }>(
      "INSERT INTO users (email, name) VALUES ('office@acme.example', 'Olive Office') RETURNING id",
    ),
  ))!.id;
  await db.platform((tx) =>
    tx.query("INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'office', 'active')", [
      a.tenantId,
      officeId,
    ]),
  );
  await grantDivision(db, { tenantId: a.tenantId, userId: officeId, division: "roofing" });

  roofJob = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("Rita Roofer", "10 Shingle St")), {
    division: "roofing",
  });
  restJob = await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("Rita Roofer", "22 Drywall Dr")), {
    division: "restoration",
  });
  // Same name in another company, which must never show up.
  await db.withTenant(b.tenantId, (tx) => createLead(tx, lead("Rita Roofer", "99 Other Co Rd")));
});

afterAll(async () => drop());

describe("divisions keep their data apart", () => {
  it("each division sees only its own customers, properties and jobs", async () => {
    for (const [division, mine, theirs] of [
      ["roofing", roofJob, restJob],
      ["restoration", restJob, roofJob],
    ] as const) {
      await db.withTenant(
        a.tenantId,
        async (tx) => {
          const jobs = await tx.query<{ id: string }>("SELECT id FROM jobs");
          const customers = await tx.query<{ id: string }>("SELECT id FROM customers");
          const events = await tx.query<{ job_id: string }>("SELECT job_id FROM stage_events");
          expect(jobs.map((j) => j.id)).toEqual([mine.jobId]);
          expect(customers.map((c) => c.id)).toEqual([mine.customerId]);
          expect(events.every((e) => e.job_id === mine.jobId)).toBe(true);
          expect(await tx.one("SELECT 1 FROM jobs WHERE id = $1", [theirs.jobId])).toBeNull();
        },
        { division },
      );
    }
  });

  it("a request without a division sees nothing in division tables", async () => {
    const rows = await db.withTenant(a.tenantId, async (tx) => {
      await tx.query("SELECT set_config('app.division', '', true)");
      return tx.query("SELECT id FROM jobs");
    });
    expect(rows).toEqual([]);
  });

  it("defaults to the first division when none is named", async () => {
    const division = await db.withTenant(a.tenantId, async (tx) => tx.division);
    expect(division).toBe("roofing");
  });

  it("cannot write a row into the other division", async () => {
    await expect(
      db.withTenant(
        a.tenantId,
        (tx) => tx.query("INSERT INTO customers (name, division) VALUES ('Sneaky', 'roofing')"),
        { division: "restoration" },
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot move a row to the other division", async () => {
    await expect(
      db.withTenant(a.tenantId, (tx) => tx.query("UPDATE customers SET division = 'restoration'"), {
        division: "roofing",
      }),
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot link a restoration job to a roofing customer, even by its exact id", async () => {
    const prop = await db.withTenant(a.tenantId, (tx) => tx.one<{ id: string }>("SELECT id FROM properties"), {
      division: "restoration",
    });
    await expect(
      db.withTenant(
        a.tenantId,
        (tx) =>
          tx.query("INSERT INTO jobs (customer_id, property_id, track) VALUES ($1, $2, 'retail')", [
            roofJob.customerId,
            prop!.id,
          ]),
        { division: "restoration" },
      ),
    ).rejects.toThrow(/same_division/);
  });

  it("refuses a division the company hasn't turned on", async () => {
    await expect(db.withTenant(b.tenantId, async () => 1, { division: "restoration" })).rejects.toThrow(
      TenantAccessError,
    );
  });

  it("lets each division use the same supplier name and option keys", async () => {
    for (const division of ["roofing", "restoration"] as const) {
      await db.withTenant(
        a.tenantId,
        async (tx) => {
          await tx.query("INSERT INTO suppliers (name) VALUES ('ABC Supply')");
          await tx.query("INSERT INTO workflow_statuses (key, label, stage) VALUES ('waiting', 'Waiting', 'lead')");
        },
        { division },
      );
    }
    const all = await db.platform((tx) =>
      tx.query<{ division: string }>("SELECT division FROM suppliers WHERE tenant_id = $1 ORDER BY division", [
        a.tenantId,
      ]),
    );
    expect(all.map((r) => r.division)).toEqual(["restoration", "roofing"]);
  });

  it("a crew invite gives access to that crew's division only", async () => {
    const crew = await db.withTenant(
      a.tenantId,
      (tx) => tx.one<{ id: string }>("INSERT INTO crews (name) VALUES ('Paint crew') RETURNING id"),
      { division: "restoration" },
    );
    const { userId } = await inviteCrewMember(db, {
      tenantId: a.tenantId,
      crewId: crew!.id,
      phone: "615-555-0177",
      name: "Pat Painter",
      invitedBy: a.ownerId,
    });
    const divisions = await db.platform((tx) =>
      tx.query<{ division: string }>(
        "SELECT division FROM membership_divisions WHERE tenant_id = $1 AND user_id = $2",
        [a.tenantId, userId],
      ),
    );
    expect(divisions.map((d) => d.division)).toEqual(["restoration"]);
  });
});

describe("search across divisions", () => {
  it("finds the customer in both divisions for a permitted person, never another company", async () => {
    const results = await db.withTenant(a.tenantId, (tx) =>
      searchAllDivisions(tx, { userId: a.ownerId, term: "rita" }),
    );
    expect(results.map((r) => r.division).sort()).toEqual(["restoration", "roofing"]);
    expect(results.some((r) => r.street === "99 Other Co Rd")).toBe(false);
  });

  it("matches phone digits however they're typed", async () => {
    const results = await db.withTenant(a.tenantId, (tx) =>
      searchAllDivisions(tx, { userId: a.ownerId, term: "(615) 555-0123" }),
    );
    expect(results).toHaveLength(2);
  });

  it("treats % and _ as plain characters", async () => {
    const results = await db.withTenant(a.tenantId, (tx) => searchAllDivisions(tx, { userId: a.ownerId, term: "%%" }));
    expect(results).toEqual([]);
  });

  it("refuses people without the switch, and logs every allowed search", async () => {
    await expect(
      db.withTenant(a.tenantId, (tx) => searchAllDivisions(tx, { userId: officeId, term: "rita" })),
    ).rejects.toThrow(/not allowed/);

    await setCrossDivisionSearch(db, { tenantId: a.tenantId, userId: officeId, allowed: true });
    const found = await db.withTenant(a.tenantId, (tx) =>
      searchAllDivisions(tx, { userId: officeId, term: "drywall" }),
    );
    expect(found.map((r) => r.division)).toEqual(["restoration"]);

    const logged = await db.platform((tx) =>
      tx.query<{ data: { term: string } }>(
        "SELECT data FROM audit_log WHERE tenant_id = $1 AND actor_user_id = $2 AND action = 'search.all_divisions'",
        [a.tenantId, officeId],
      ),
    );
    expect(logged.map((l) => l.data.term)).toEqual(["drywall"]);
    await setCrossDivisionSearch(db, { tenantId: a.tenantId, userId: officeId, allowed: false });
  });

  it("can't be used to search another company by passing its owner's id", async () => {
    await expect(
      db.withTenant(a.tenantId, (tx) => searchAllDivisions(tx, { userId: b.ownerId, term: "rita" })),
    ).rejects.toThrow(/not allowed/);
  });
});

describe("turning divisions and access on and off", () => {
  it("revoking a division clears sessions working in it", async () => {
    await grantDivision(db, { tenantId: a.tenantId, userId: officeId, division: "restoration" });
    await db.platform((tx) =>
      tx.query(
        `INSERT INTO sessions (token_hash, user_id, tenant_id, method, expires_at, division)
         VALUES ('h-office', $1, $2, 'password', now() + interval '1 day', 'restoration')`,
        [officeId, a.tenantId],
      ),
    );
    await revokeDivision(db, { tenantId: a.tenantId, userId: officeId, division: "restoration" });
    const s = await db.platform((tx) =>
      tx.one<{ division: string | null }>("SELECT division FROM sessions WHERE token_hash = 'h-office'"),
    );
    expect(s?.division).toBeNull();
  });

  it("keeps at least one division on", async () => {
    await expect(disableDivision(db, { tenantId: b.tenantId, division: "roofing" })).rejects.toThrow(/stay on/);
  });

  it("can't grant a division that's off", async () => {
    await expect(
      grantDivision(db, { tenantId: b.tenantId, userId: b.ownerId, division: "restoration" }),
    ).rejects.toThrow(/Turn that division on/);
  });

  it("a new company can start with both divisions", async () => {
    const c = await createTenant(db, {
      slug: "both-co",
      companyName: "Both Co",
      owner: { email: "owner@both.example", name: "Bo Owner" },
      divisions: ["roofing", "restoration"],
    });
    const rows = await db.platform((tx) =>
      tx.query<{ division: string }>(
        "SELECT division FROM membership_divisions WHERE tenant_id = $1 AND user_id = $2 ORDER BY division",
        [c.tenantId, c.ownerId],
      ),
    );
    expect(rows.map((r) => r.division)).toEqual(["restoration", "roofing"]);
  });
});

describe("upgrading a database that already has data", () => {
  it("puts every existing row and person in Roofing and keeps it visible", async () => {
    const old = await freshDatabase({ migrateThrough: "0010_measurements_quotes.sql" });
    try {
      const { tenantId, userId } = await old.db.platform(async (tx) => {
        const t = await tx.one<{ id: string }>("INSERT INTO tenants (slug) VALUES ('old-co') RETURNING id");
        const u = await tx.one<{ id: string }>(
          "INSERT INTO users (email, name) VALUES ('o@old.example', 'Old') RETURNING id",
        );
        await tx.query("INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, 'owner')", [t!.id, u!.id]);
        const c = await tx.one<{ id: string }>(
          "INSERT INTO customers (tenant_id, name) VALUES ($1, 'Existing Customer') RETURNING id",
          [t!.id],
        );
        const p = await tx.one<{ id: string }>(
          `INSERT INTO properties (tenant_id, customer_id, street, city, state, zip)
           VALUES ($1, $2, '1 Old Rd', 'Town', 'TN', '37000') RETURNING id`,
          [t!.id, c!.id],
        );
        await tx.query("INSERT INTO jobs (tenant_id, customer_id, property_id, track) VALUES ($1, $2, $3, 'retail')", [
          t!.id,
          c!.id,
          p!.id,
        ]);
        return { tenantId: t!.id, userId: u!.id };
      });

      await migrate(old.db.pool, MIGRATIONS_DIR);

      const jobs = await old.db.withTenant(tenantId, (tx) => tx.query("SELECT id FROM jobs"), { division: "roofing" });
      expect(jobs).toHaveLength(1);
      const member = await old.db.platform((tx) =>
        tx.one<{ can_search_all_divisions: boolean; division: string }>(
          `SELECT m.can_search_all_divisions, md.division FROM memberships m
             JOIN membership_divisions md USING (tenant_id, user_id) WHERE m.user_id = $1`,
          [userId],
        ),
      );
      expect(member).toEqual({ can_search_all_divisions: true, division: "roofing" });
    } finally {
      await old.drop();
    }
  });

  it("also works when orders and outbox were applied before divisions", async () => {
    const old = await freshDatabase({ migrateThrough: "0010_measurements_quotes.sql" });
    try {
      const { mkdtemp, copyFile } = await import("node:fs/promises");
      const { tmpdir } = await import("node:os");
      const path = await import("node:path");
      const partial = await mkdtemp(path.join(tmpdir(), "mig-order-"));
      for (const f of ["0010_measurements_quotes.sql", "0011_orders_outbox.sql"]) {
        await copyFile(path.join(MIGRATIONS_DIR, f), path.join(partial, f));
      }
      await migrate(old.db.pool, partial);
      const result = await migrate(old.db.pool, MIGRATIONS_DIR);
      expect(result.applied.slice(0, 2)).toEqual(["0011_divisions.sql", "0012_divisions_orders_outbox.sql"]);
      const policy = await old.db.platform((tx) =>
        tx.one<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_policies WHERE tablename IN ('outbox', 'purchase_orders') AND policyname = 'division_isolation'",
        ),
      );
      expect(policy?.n).toBe(2);
    } finally {
      await old.drop();
    }
  });
});
