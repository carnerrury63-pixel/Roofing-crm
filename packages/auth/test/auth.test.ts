import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { createTenant, inviteCrewMember, type Database } from "@reroof/db";
import {
  can,
  finishPhoneSignIn,
  hashPassword,
  MAX_CODES_PER_HOUR,
  MAX_FAILURES,
  passwordProblem,
  permissionsFor,
  platformSwitchTenant,
  readSession,
  revokeAllSessions,
  revokeSession,
  signInWithPassword,
  startPhoneSignIn,
  textingNotSetUp,
  verifyPassword,
  type PhoneVerifier,
} from "../src/index.js";

/** Test-only stand-in for the texting provider: records codes instead of texting them. */
function recordingVerifier(): PhoneVerifier & { sent: { phone: string; company: string; locale: string }[] } {
  const sent: { phone: string; company: string; locale: string }[] = [];
  return {
    enabled: true,
    sent,
    async sendCode(phone, message) {
      sent.push({ phone, ...message });
    },
    async checkCode(_phone, code) {
      return code === "123456";
    },
  };
}

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
const PASSWORD = "correct horse battery";

async function setPassword(userId: string, password: string) {
  const hash = await hashPassword(password);
  await db.platform((tx) => tx.query("UPDATE users SET password_hash = $2 WHERE id = $1", [userId, hash]));
}

async function activate(tenantId: string, userId: string) {
  await db.platform((tx) =>
    tx.query("UPDATE memberships SET status = 'active' WHERE tenant_id = $1 AND user_id = $2", [tenantId, userId]),
  );
}

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  await setPassword(a.ownerId, PASSWORD);
  await activate(a.tenantId, a.ownerId);
});

afterAll(async () => drop());

describe("passwords", () => {
  it("hashes with a salt and verifies", async () => {
    const one = await hashPassword(PASSWORD);
    const two = await hashPassword(PASSWORD);
    expect(one).not.toBe(two);
    expect(one).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword(PASSWORD, one)).toBe(true);
    expect(await verifyPassword("wrong password", one)).toBe(false);
    expect(await verifyPassword(PASSWORD, null)).toBe(false);
    expect(await verifyPassword(PASSWORD, "plaintext")).toBe(false);
  });

  it("explains weak passwords in plain words", () => {
    expect(passwordProblem("short")).toMatch(/at least 10/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/repeat/);
    expect(passwordProblem(PASSWORD)).toBeNull();
  });
});

describe("password sign-in", () => {
  it("starts a session bound to the contractor", async () => {
    const result = await signInWithPassword(db, { email: "Owner@Acme.example", password: PASSWORD });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const session = await readSession(db, result.token);
    expect(session).toMatchObject({ tenantId: a.tenantId, role: "owner", name: "Ann Owner", locale: "en" });
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const wrong = await signInWithPassword(db, { email: "owner@acme.example", password: "not the password" });
    const unknown = await signInWithPassword(db, { email: "nobody@acme.example", password: PASSWORD });
    expect(wrong).toEqual({ ok: false, reason: "invalid" });
    expect(unknown).toEqual({ ok: false, reason: "invalid" });
  });

  it(`locks the account for a while after ${MAX_FAILURES} wrong tries, even with the right password`, async () => {
    await createTenant(db, { slug: "lockout-test", owner: { email: "lock@test.example", name: "Lock" } });
    const user = await db.platform((tx) =>
      tx.one<{ id: string }>("SELECT id FROM users WHERE email = 'lock@test.example'"),
    );
    await setPassword(user!.id, PASSWORD);
    await db.platform((tx) => tx.query("UPDATE memberships SET status = 'active' WHERE user_id = $1", [user!.id]));
    const now = new Date("2026-12-21T12:00:00Z");
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      await signInWithPassword(db, { email: "lock@test.example", password: "wrong guess", now });
    }
    expect(await signInWithPassword(db, { email: "lock@test.example", password: PASSWORD, now })).toEqual({
      ok: false,
      reason: "locked",
    });
    const later = new Date(now.getTime() + 16 * 60_000);
    expect((await signInWithPassword(db, { email: "lock@test.example", password: PASSWORD, now: later })).ok).toBe(
      true,
    );
  });

  it("an invited person who hasn't accepted can't sign in yet", async () => {
    await setPassword(b.ownerId, PASSWORD);
    expect(await signInWithPassword(db, { email: "owner@summit.example", password: PASSWORD })).toEqual({
      ok: false,
      reason: "no_access",
    });
    await activate(b.tenantId, b.ownerId);
  });

  it("someone in two contractors chooses which one to open", async () => {
    await db.platform((tx) =>
      tx.query("INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'office', 'active')", [
        b.tenantId,
        a.ownerId,
      ]),
    );
    const result = await signInWithPassword(db, { email: "owner@acme.example", password: PASSWORD });
    expect(result).toEqual({
      ok: false,
      reason: "choose_tenant",
      tenants: [
        { slug: "acme-roofing", companyName: "Acme Roofing" },
        { slug: "summit-exteriors", companyName: "Summit Exteriors" },
      ],
    });
    const chosen = await signInWithPassword(db, {
      email: "owner@acme.example",
      password: PASSWORD,
      tenantSlug: "summit-exteriors",
    });
    expect(chosen).toMatchObject({ ok: true, tenantId: b.tenantId, role: "office" });
    expect(
      await signInWithPassword(db, { email: "owner@acme.example", password: PASSWORD, tenantSlug: "not-mine" }),
    ).toEqual({ ok: false, reason: "no_access" });
  });
});

describe("sessions", () => {
  async function freshSession(tenantSlug = "acme-roofing") {
    const result = await signInWithPassword(db, { email: "owner@acme.example", password: PASSWORD, tenantSlug });
    if (!result.ok) throw new Error("sign-in failed");
    return result.token;
  }

  it("reject garbage and unknown tokens", async () => {
    expect(await readSession(db, undefined)).toBeNull();
    expect(await readSession(db, "short")).toBeNull();
    expect(await readSession(db, "x".repeat(43))).toBeNull();
  });

  it("end on sign-out, and everywhere at once when asked", async () => {
    const one = await freshSession();
    const two = await freshSession();
    await revokeSession(db, one);
    expect(await readSession(db, one)).toBeNull();
    expect(await readSession(db, two)).not.toBeNull();
    expect(await revokeAllSessions(db, a.ownerId)).toBeGreaterThanOrEqual(1);
    expect(await readSession(db, two)).toBeNull();
  });

  it("expire after 14 days for office users", async () => {
    const token = await freshSession();
    const fifteenDays = new Date(Date.now() + 15 * 86_400_000);
    expect(await readSession(db, token, fifteenDays)).toBeNull();
  });

  it("stop working as soon as the person is disabled or the contractor is suspended", async () => {
    const token = await freshSession("summit-exteriors");
    await db.platform((tx) =>
      tx.query("UPDATE memberships SET status = 'disabled' WHERE tenant_id = $1 AND user_id = $2", [
        b.tenantId,
        a.ownerId,
      ]),
    );
    expect(await readSession(db, token)).toBeNull();

    const acme = await freshSession();
    await db.platform((tx) => tx.query("UPDATE tenants SET status = 'suspended' WHERE id = $1", [a.tenantId]));
    expect(await readSession(db, acme)).toBeNull();
    await db.platform((tx) => tx.query("UPDATE tenants SET status = 'active' WHERE id = $1", [a.tenantId]));
  });

  it("are never visible to tenant code", async () => {
    await expect(db.withTenant(a.tenantId, (tx) => tx.query("SELECT * FROM sessions"))).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe("crew sign-in by text code", () => {
  let crewId: string;
  beforeAll(async () => {
    const crew = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ id: string }>("INSERT INTO crews (name) VALUES ('Ortiz Roofing') RETURNING id"),
    );
    crewId = crew!.id;
    await inviteCrewMember(db, {
      tenantId: a.tenantId,
      crewId,
      phone: "(615) 555-0101",
      name: "Rosa Sub",
      locale: "es",
      invitedBy: a.ownerId,
    });
  });

  it("is switched off until a texting provider is approved", async () => {
    expect(await startPhoneSignIn(db, textingNotSetUp, { phone: "6155550101" })).toEqual({
      ok: false,
      reason: "texts_off",
    });
    expect(await finishPhoneSignIn(db, textingNotSetUp, { phone: "6155550101", code: "123456" })).toEqual({
      ok: false,
      reason: "texts_off",
    });
  });

  it("texts a code in the crew member's language with the contractor's name", async () => {
    const verifier = recordingVerifier();
    expect(await startPhoneSignIn(db, verifier, { phone: "615-555-0101" })).toEqual({ ok: true });
    expect(verifier.sent).toEqual([{ phone: "+16155550101", company: "Acme Roofing", locale: "es" }]);
  });

  it("doesn't text numbers nobody invited", async () => {
    const verifier = recordingVerifier();
    expect(await startPhoneSignIn(db, verifier, { phone: "6155550199" })).toEqual({ ok: false, reason: "no_access" });
    expect(verifier.sent).toHaveLength(0);
  });

  it(`stops after ${MAX_CODES_PER_HOUR} codes an hour`, async () => {
    const verifier = recordingVerifier();
    const now = new Date(Date.now() + 2 * 86_400_000);
    for (let i = 0; i < MAX_CODES_PER_HOUR; i += 1) {
      await startPhoneSignIn(db, verifier, { phone: "6155550101", now });
    }
    expect(await startPhoneSignIn(db, verifier, { phone: "6155550101", now })).toEqual({
      ok: false,
      reason: "too_many_codes",
    });
    const nextHour = new Date(now.getTime() + 61 * 60_000);
    expect(await startPhoneSignIn(db, verifier, { phone: "6155550101", now: nextHour })).toEqual({ ok: true });
  });

  it("a right code accepts the invite and keeps the phone signed in for 30 days", async () => {
    const verifier = recordingVerifier();
    const result = await finishPhoneSignIn(db, verifier, { phone: "6155550101", code: "123 456" });
    expect(result).toMatchObject({ ok: true, tenantId: a.tenantId, role: "crew" });
    if (!result.ok) return;
    const days = (result.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    const session = await readSession(db, result.token);
    expect(session).toMatchObject({ role: "crew", locale: "es" });
  });

  it("locks the phone after repeated wrong codes", async () => {
    const verifier = recordingVerifier();
    const now = new Date(Date.now() + 4 * 86_400_000);
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      expect(await finishPhoneSignIn(db, verifier, { phone: "6155550101", code: "000000", now })).toEqual({
        ok: false,
        reason: "invalid",
      });
    }
    expect(await finishPhoneSignIn(db, verifier, { phone: "6155550101", code: "123456", now })).toEqual({
      ok: false,
      reason: "locked",
    });
  });
});

describe("roles", () => {
  it("crew never see prices, costs, other jobs or the back office", () => {
    expect(permissionsFor("crew")).toEqual(["jobs.view_own", "jobs.progress", "photos.add"]);
    for (const p of ["prices.view", "costs.view", "jobs.view_all", "books.view", "settings.manage"] as const) {
      expect(can("crew", p)).toBe(false);
    }
  });

  it("sales see their own jobs and prices but not costs or margin", () => {
    expect(can("sales", "prices.view")).toBe(true);
    expect(can("sales", "costs.view")).toBe(false);
    expect(can("sales", "jobs.view_all")).toBe(false);
  });

  it("only owners manage settings and users", () => {
    expect(can("owner", "settings.manage")).toBe(true);
    expect(can("owner", "users.manage")).toBe(true);
    expect(can("manager", "settings.manage")).toBe(false);
    expect(can("manager", "users.manage")).toBe(false);
    expect(can("manager", "costs.view")).toBe(true);
  });
});

describe("platform staff", () => {
  it("must be platform admins, give a reason, and are audited", async () => {
    await expect(
      platformSwitchTenant(db, { adminUserId: a.ownerId, tenantId: b.tenantId, reason: "helping with setup" }),
    ).rejects.toThrow(/Only platform staff/);

    const admin = await db.platform((tx) =>
      tx.one<{ id: string }>(
        "INSERT INTO users (email, name, is_platform_admin) VALUES ('staff@platform.example', 'Staff', true) RETURNING id",
      ),
    );
    await expect(
      platformSwitchTenant(db, { adminUserId: admin!.id, tenantId: b.tenantId, reason: "x" }),
    ).rejects.toThrow(/Say why/);
    const { token } = await platformSwitchTenant(db, {
      adminUserId: admin!.id,
      tenantId: b.tenantId,
      reason: "helping with price list upload",
    });
    expect(await readSession(db, token)).toMatchObject({ tenantId: b.tenantId, role: "owner", isPlatformAdmin: true });
    const audit = await db.withTenant(b.tenantId, (tx) =>
      tx.one<{ data: { reason: string } }>("SELECT data FROM audit_log WHERE action = 'platform.switched_in'"),
    );
    expect(audit?.data.reason).toBe("helping with price list upload");
  });
});
