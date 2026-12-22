import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../test-support/db.js";
import { createTenant, grantDivision, revokeDivision, type Database } from "@reroof/db";
import { createSession, readSession, setSessionDivision } from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let tenantId: string;
let ownerId: string;
let roofOnlyId: string;

async function signIn(userId: string, role: "owner" | "office") {
  const { token } = await db.platform((tx) => createSession(tx, { userId, tenantId, role, method: "password" }));
  return token;
}

beforeAll(async () => {
  // These cover two-sided companies; Restoration is paused by default, so switch it on here.
  process.env.RESTORATION_ENABLED = "on";
  ({ db, drop } = await freshDatabase());
  ({ tenantId, ownerId } = await createTenant(db, {
    slug: "dads-co",
    companyName: "Dad's Company",
    owner: { email: "dad@example.com", name: "Dad" },
    divisions: ["roofing", "restoration"],
  }));
  await db.platform((tx) => tx.query("UPDATE memberships SET status = 'active'"));
  roofOnlyId = (await db.platform((tx) =>
    tx.one<{ id: string }>("INSERT INTO users (email, name) VALUES ('roofer@example.com', 'Roofer') RETURNING id"),
  ))!.id;
  await db.platform((tx) =>
    tx.query("INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'office', 'active')", [
      tenantId,
      roofOnlyId,
    ]),
  );
  await grantDivision(db, { tenantId, userId: roofOnlyId, division: "roofing" });
});

afterAll(async () => {
  delete process.env.RESTORATION_ENABLED;
  await drop();
});

describe("sessions and divisions", () => {
  it("while Restoration is paused, it's hidden and roofing opens straight away", async () => {
    delete process.env.RESTORATION_ENABLED;
    try {
      const session = await readSession(db, await signIn(ownerId, "owner"));
      expect(session?.divisions.map((d) => d.division)).toEqual(["roofing"]);
      expect(session?.division).toBe("roofing");
    } finally {
      process.env.RESTORATION_ENABLED = "on";
    }
  });

  it("someone with two divisions has to pick one first", async () => {
    const session = await readSession(db, await signIn(ownerId, "owner"));
    expect(session?.division).toBeNull();
    expect(session?.divisions.map((d) => d.division)).toEqual(["roofing", "restoration"]);
    expect(session?.canSearchAllDivisions).toBe(true);
  });

  it("someone with one division goes straight in, without the all-divisions search", async () => {
    const session = await readSession(db, await signIn(roofOnlyId, "office"));
    expect(session?.division).toBe("roofing");
    expect(session?.divisions.map((d) => d.division)).toEqual(["roofing"]);
    expect(session?.canSearchAllDivisions).toBe(false);
  });

  it("switching is saved on the session and audited", async () => {
    const token = await signIn(ownerId, "owner");
    const before = (await readSession(db, token))!;
    await setSessionDivision(db, before, "restoration");
    expect((await readSession(db, token))?.division).toBe("restoration");
    const logged = await db.platform((tx) =>
      tx.one("SELECT 1 FROM audit_log WHERE action = 'session.division' AND actor_user_id = $1", [ownerId]),
    );
    expect(logged).not.toBeNull();
  });

  it("refuses a division the person doesn't have", async () => {
    const session = (await readSession(db, await signIn(roofOnlyId, "office")))!;
    await expect(setSessionDivision(db, session, "restoration")).rejects.toThrow(/don't have access/);
  });

  it("losing access sends the person back out on their next click", async () => {
    await grantDivision(db, { tenantId, userId: roofOnlyId, division: "restoration" });
    const token = await signIn(roofOnlyId, "office");
    await setSessionDivision(db, (await readSession(db, token))!, "restoration");
    await revokeDivision(db, { tenantId, userId: roofOnlyId, division: "restoration" });
    // Back to the one division they still have.
    expect((await readSession(db, token))?.division).toBe("roofing");
  });
});
