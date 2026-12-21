import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  composeStory,
  getProfile,
  inviteTeamMember,
  listTeam,
  saveCompany,
  saveLogo,
  saveStory,
  setupStatus,
  sniffImage,
  updateTeamMember,
  type CompanyFields,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

const COMPANY: CompanyFields = {
  companyName: "Ridgeline Roofing",
  phone: "(615) 555-0100",
  email: "Office@Ridgeline.example",
  website: "ridgeline.example",
  street: "1 Main St",
  city: "Nashville",
  state: "tn",
  zip: "37201",
  foundedYear: "2008",
  serviceAreas: "Middle Tennessee",
  licenses: "TN #12345",
  primaryColor: "#16325c",
  secondaryColor: "#0a0a0b",
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

describe("company step", () => {
  it("says what to fix", async () => {
    const errors = await db.withTenant(a.tenantId, (tx) =>
      saveCompany(
        tx,
        { ...COMPANY, companyName: " ", phone: "12", foundedYear: "3000", primaryColor: "blue" },
        { thisYear: 2026 },
      ),
    );
    expect(Object.keys(errors).sort()).toEqual(["companyName", "foundedYear", "phone", "primaryColor"]);
  });

  it("saves the details, the name and colors, and only for this company", async () => {
    expect(await db.withTenant(a.tenantId, (tx) => saveCompany(tx, COMPANY, { thisYear: 2026 }))).toEqual({});
    const p = await db.withTenant(a.tenantId, (tx) => getProfile(tx));
    expect(p).toMatchObject({
      companyName: "Ridgeline Roofing",
      phone: "+16155550100",
      email: "office@ridgeline.example",
      website: "https://ridgeline.example",
      state: "TN",
      foundedYear: 2008,
      primaryColor: "#16325C",
    });
    expect((await db.withTenant(b.tenantId, (tx) => getProfile(tx))).companyName).toBe("Summit Exteriors");
  });
});

describe("story", () => {
  it("turns answers into two pages of plain prose", () => {
    const story = composeStory(
      {
        start: "after a hailstorm hit our neighborhood in 2008",
        founder: "Mike Reyes spent 15 years on crews before starting his own company",
        different: "we photograph every step of every roof",
        customers: '"They left the yard cleaner than they found it."',
        promise: "We answer the phone, and we finish what we start",
      },
      { companyName: "Ridgeline Roofing", foundedYear: 2008, serviceAreas: "Middle Tennessee", thisYear: 2026 },
    );
    expect(story.page1).toContain("since 2008, 18 years and counting.");
    expect(story.page1).toContain("It all started after a hailstorm hit our neighborhood in 2008.");
    expect(story.page1).toContain("Today we serve Middle Tennessee.");
    expect(story.page2).toContain("We photograph every step of every roof.");
    expect(story.page2).toContain(
      "Ask our customers and you'll hear it: They left the yard cleaner than they found it.",
    );
    expect(story.page2).toContain("Our promise to you: we answer the phone, and we finish what we start.");
  });

  it("saves answers and pages, and the checklist sees it", async () => {
    await db.withTenant(a.tenantId, (tx) =>
      saveStory(tx, { answers: { start: "In a garage", unknown: "ignored" }, page1: "Page one.", page2: "Page two." }),
    );
    const p = await db.withTenant(a.tenantId, (tx) => getProfile(tx));
    expect(p.story.answers.start).toBe("In a garage");
    expect("unknown" in p.story.answers).toBe(false);
    const steps = await db.withTenant(a.tenantId, (tx) => setupStatus(tx));
    expect(steps.find((s) => s.key === "story")?.done).toBe(true);
    expect(steps.find((s) => s.key === "company")?.done).toBe(true);
    expect(steps.find((s) => s.key === "calendar")?.done).toBe(false);
  });
});

describe("logo", () => {
  it("accepts real PNG, JPEG and WebP files only, under 512 KB", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect(sniffImage(png)).toBe("image/png");
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(await db.withTenant(a.tenantId, (tx) => saveLogo(tx, new TextEncoder().encode("<svg/>")))).toContain("PNG");
    expect(await db.withTenant(a.tenantId, (tx) => saveLogo(tx, new Uint8Array(600 * 1024).fill(0x89)))).toContain(
      "512 KB",
    );
    expect(await db.withTenant(a.tenantId, (tx) => saveLogo(tx, png))).toBeNull();
    expect((await db.withTenant(a.tenantId, (tx) => getProfile(tx))).hasLogo).toBe(true);
  });
});

describe("team", () => {
  it("adds people with titles and divisions, refuses duplicates, and never turns off the last owner", async () => {
    const bad = await inviteTeamMember(db, {
      tenantId: a.tenantId,
      name: "",
      email: "nope",
      phone: "1",
      title: "",
      role: "boss",
      divisions: [],
      invitedBy: a.ownerId,
    });
    expect(bad.ok).toBe(false);
    const ok = await inviteTeamMember(db, {
      tenantId: a.tenantId,
      name: "Dana Brooks",
      email: "Dana@Ridgeline.example",
      phone: "615-555-0111",
      title: "Project Manager",
      role: "production",
      divisions: ["roofing"],
      invitedBy: a.ownerId,
    });
    expect(ok.ok).toBe(true);
    const again = await inviteTeamMember(db, {
      tenantId: a.tenantId,
      name: "Dana Brooks",
      email: "dana@ridgeline.example",
      phone: "",
      title: "",
      role: "sales",
      divisions: ["roofing"],
      invitedBy: a.ownerId,
    });
    expect(again).toEqual({ ok: false, errors: { email: "That person is already on your team." } });
    const team = await db.withTenant(a.tenantId, (tx) => listTeam(tx));
    expect(team.find((m) => m.name === "Dana Brooks")).toMatchObject({
      title: "Project Manager",
      role: "production",
      status: "invited",
      phone: "+16155550111",
      divisions: ["roofing"],
    });
    expect((await db.withTenant(b.tenantId, (tx) => listTeam(tx))).some((m) => m.name === "Dana Brooks")).toBe(false);
    expect(
      await updateTeamMember(db, {
        tenantId: a.tenantId,
        userId: a.ownerId,
        status: "disabled",
        actorUserId: a.ownerId,
      }),
    ).toBe("You can't turn off your own access.");
    const dana = team.find((m) => m.name === "Dana Brooks")!;
    expect(
      await updateTeamMember(db, {
        tenantId: a.tenantId,
        userId: dana.userId,
        title: "Senior PM",
        actorUserId: a.ownerId,
      }),
    ).toBeNull();
    expect((await db.withTenant(a.tenantId, (tx) => listTeam(tx))).find((m) => m.userId === dana.userId)?.title).toBe(
      "Senior PM",
    );
  });
});
