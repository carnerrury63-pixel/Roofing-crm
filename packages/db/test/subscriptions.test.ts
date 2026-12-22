// Plans, user licensing and the platform admin's controls.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  describePromotion,
  getSubscription,
  inviteCrewMember,
  inviteTeamMember,
  listPlans,
  monthlyValue,
  platformMetrics,
  savePlan,
  savePromotion,
  setSubscription,
  updateTeamMember,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let admin: string;

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  admin = a.ownerId;
});
afterAll(async () => drop());

const base = {
  status: "active" as const,
  billing: "monthly" as const,
  priceCentsOverride: null,
  userLimitOverride: null,
  promoCode: null,
  trialEndsOn: null,
  commitmentEndsOn: null,
  graceDays: 14,
  notes: "",
};
const invite = (tenantId: string, n: number, role: "office" | "sales" = "sales") =>
  inviteTeamMember(db, {
    tenantId,
    name: `Person ${n}`,
    email: `p${n}-${tenantId.slice(0, 4)}@example.test`,
    phone: "",
    title: "",
    role,
    divisions: ["roofing"],
    invitedBy: a.ownerId,
  });

describe("plans", () => {
  it("come with the four official plans and their user numbers", async () => {
    const plans = await listPlans(db);
    expect(plans.map((p) => [p.key, p.monthlyCents, p.userLimit, p.customPrice])).toEqual([
      ["professional", 29900, 15, false],
      ["growth", 49900, 30, false],
      ["enterprise", 79900, 60, false],
      ["corporate", null, 100, true],
    ]);
  });

  it("start every company as a no-charge beta on Professional with 15 users", async () => {
    const s = await getSubscription(db, a.tenantId);
    expect(s).toMatchObject({ planKey: "professional", status: "beta", userLimit: 15, monthlyCents: 0 });
  });

  it("count what each subscription brings in, only for paying statuses", () => {
    const plan = { monthlyCents: 29900, annualCents: 299000 };
    expect(monthlyValue(plan, { billing: "monthly", priceCentsOverride: null, status: "active" })).toBe(29900);
    expect(monthlyValue(plan, { billing: "annual_upfront", priceCentsOverride: null, status: "active" })).toBe(24917);
    expect(monthlyValue(plan, { billing: "monthly", priceCentsOverride: 25000, status: "past_due" })).toBe(25000);
    for (const status of ["beta", "trial", "complimentary", "cancelled", "restricted"] as const)
      expect(monthlyValue(plan, { billing: "monthly", priceCentsOverride: null, status })).toBe(0);
  });
});

describe("user licensing", () => {
  it("stops the 16th full-access user on Professional, in the database itself", async () => {
    for (let i = 1; i < 15; i++) expect((await invite(a.tenantId, i)).ok).toBe(true); // owner + 14 = 15
    const over = await invite(a.tenantId, 99);
    expect(over.ok).toBe(false);
    // Even a direct insert can't get around it.
    await expect(
      db.platform(async (tx) => {
        const u = await tx.one<{ id: string }>(
          "INSERT INTO users (email, name) VALUES ('sneak@example.test', 'Sneak') RETURNING id",
        );
        await tx.query(
          "INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'office', 'active')",
          [a.tenantId, u!.id],
        );
      }),
    ).rejects.toThrow(/seat limit reached/);
  });

  it("lets crews in without counting, and won't let a crew login be turned into a full user past the limit", async () => {
    const crew = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ id: string }>("INSERT INTO crews (name) VALUES ('Sub crew') RETURNING id"),
    );
    const c = await inviteCrewMember(db, {
      tenantId: a.tenantId,
      crewId: crew!.id,
      phone: "6155557001",
      name: "Crew One",
      invitedBy: admin,
    });
    await expect(
      db.platform((tx) =>
        tx.query("UPDATE memberships SET role = 'manager' WHERE tenant_id = $1 AND user_id = $2", [
          a.tenantId,
          c.userId,
        ]),
      ),
    ).rejects.toThrow(/seat limit reached/);
  });

  it("frees a license when someone is turned off, and keeps their history", async () => {
    const team = await db.platform((tx) =>
      tx.query<{ user_id: string }>(
        "SELECT user_id FROM memberships WHERE tenant_id = $1 AND role = 'sales' AND status <> 'disabled' LIMIT 1",
        [a.tenantId],
      ),
    );
    expect(
      await updateTeamMember(db, {
        tenantId: a.tenantId,
        userId: team[0]!.user_id,
        status: "disabled",
        actorUserId: admin,
      }),
    ).toBeNull();
    expect((await invite(a.tenantId, 50)).ok).toBe(true);
    const still = await db.platform((tx) =>
      tx.one<{ n: number }>("SELECT count(*)::int n FROM memberships WHERE tenant_id = $1 AND user_id = $2", [
        a.tenantId,
        team[0]!.user_id,
      ]),
    );
    expect(still?.n).toBe(1);
    // Turning them back on needs a free license again.
    expect(
      await updateTeamMember(db, {
        tenantId: a.tenantId,
        userId: team[0]!.user_id,
        status: "active",
        actorUserId: admin,
      }),
    ).toMatch(/seat|license|users/i);
  });

  it("won't move a company to a plan smaller than the users it has", async () => {
    await savePlan(
      db,
      {
        key: "starter",
        name: "Starter",
        monthlyCents: 9900,
        annualCents: null,
        userLimit: 5,
        support: "",
        customPrice: false,
        active: true,
      },
      admin,
    );
    const r = await setSubscription(db, { tenantId: a.tenantId, planKey: "starter", ...base }, admin);
    expect(r).toMatch(/has 15 full-access users/);
    expect((await getSubscription(db, a.tenantId))?.planKey).toBe("professional");
  });

  it("upgrading raises the limit right away", async () => {
    expect(await setSubscription(db, { tenantId: a.tenantId, planKey: "growth", ...base }, admin)).toBeNull();
    const s = await getSubscription(db, a.tenantId);
    expect(s).toMatchObject({ planKey: "growth", userLimit: 30, monthlyCents: 49900, status: "active" });
    expect((await invite(a.tenantId, 60)).ok).toBe(true);
    const t = await db.platform((tx) =>
      tx.one<{ user_limit: number }>("SELECT user_limit FROM tenants WHERE id = $1", [a.tenantId]),
    );
    expect(t?.user_limit).toBe(30);
  });

  it("corporate needs a price agreed with the company", async () => {
    expect(await setSubscription(db, { tenantId: b.tenantId, planKey: "corporate", ...base }, admin)).toMatch(
      /custom-priced/,
    );
    expect(
      await setSubscription(
        db,
        { tenantId: b.tenantId, planKey: "corporate", ...base, priceCentsOverride: 150000, userLimitOverride: 120 },
        admin,
      ),
    ).toBeNull();
    expect(await getSubscription(db, b.tenantId)).toMatchObject({ userLimit: 120, monthlyCents: 150000 });
  });

  it("a plan change can't push companies below the users they already have", async () => {
    expect(
      await savePlan(
        db,
        {
          key: "growth",
          name: "Growth",
          monthlyCents: 49900,
          annualCents: null,
          userLimit: 10,
          support: "",
          customPrice: false,
          active: true,
        },
        admin,
      ),
    ).toMatch(/already use more than 10/);
  });
});

describe("promotions", () => {
  it("check plan, commitment, dates and how many times they can be used", async () => {
    expect(
      await savePromotion(
        db,
        {
          code: "FIRSTFREE",
          name: "First month free",
          kind: "free_months",
          value: 1,
          months: null,
          requiresAnnual: true,
          plans: ["professional"],
          startsOn: null,
          endsOn: null,
          maxUses: 1,
          terms: "First month free, then $299 a month for the rest of 12 months.",
          active: true,
        },
        admin,
      ),
    ).toBeNull();
    expect(describePromotion({ kind: "free_months", value: 1, months: null, requiresAnnual: true })).toBe(
      "1 month free, with a 12-month commitment",
    );
    expect(
      await setSubscription(
        db,
        { tenantId: b.tenantId, planKey: "professional", ...base, promoCode: "FIRSTFREE" },
        admin,
      ),
    ).toMatch(/12-month/);
    expect(
      await setSubscription(
        db,
        { tenantId: b.tenantId, planKey: "growth", ...base, billing: "annual_monthly", promoCode: "firstfree" },
        admin,
      ),
    ).toMatch(/isn't for this plan/);
    expect(
      await setSubscription(
        db,
        { tenantId: b.tenantId, planKey: "professional", ...base, billing: "annual_monthly", promoCode: "firstfree" },
        admin,
      ),
    ).toBeNull();
    expect(
      await setSubscription(
        db,
        { tenantId: a.tenantId, planKey: "growth", ...base, billing: "annual_monthly", promoCode: "FIRSTFREE" },
        admin,
      ),
    ).toMatch(/isn't for this plan|used as many times/);
    expect(
      await savePromotion(
        db,
        {
          code: "x",
          name: "",
          kind: "percent_off",
          value: 150,
          months: null,
          requiresAnnual: false,
          plans: [],
          startsOn: null,
          endsOn: null,
          maxUses: null,
          terms: "",
          active: true,
        },
        admin,
      ),
    ).not.toBeNull();
  });
});

describe("platform view", () => {
  it("adds up recurring revenue and logs every change, and no company can read the platform tables", async () => {
    const m = await platformMetrics(db);
    expect(m.mrrCents).toBe(49900 + 29900);
    expect(m.arrCents).toBe(m.mrrCents * 12);
    expect(m.audit.map((x) => x.action)).toEqual(
      expect.arrayContaining(["subscription.changed", "plan.saved", "promotion.saved"]),
    );
    for (const table of ["tenant_subscriptions", "platform_plans", "platform_promotions", "platform_audit"]) {
      await expect(db.withTenant(a.tenantId, (tx) => tx.query(`SELECT * FROM ${table}`))).rejects.toThrow(
        /permission denied/,
      );
    }
  });
});
