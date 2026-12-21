import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addFieldNote,
  addJobPhoto,
  createCrewSigninLink,
  createLead,
  crewJob,
  crewJobs,
  fieldActivity,
  inviteCrewMember,
  jobPhoto,
  markFieldNotesSeen,
  saveCrew,
  setCrewStep,
  redeemCrewSigninLink,
  type Database,
} from "../src/index.js";

const TODAY = "2027-03-08";
let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let crewId: string;
let luis: string;
let jobId: string;
let otherJob: string;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  const saved = await db.withTenant(a.tenantId, (tx) =>
    saveCrew(tx, { name: "Reyes Roofing", isSubcontractor: true, phone: "", coiExpiresOn: "", notes: "" }),
  );
  if (!saved.ok) throw new Error(saved.problems.join(" "));
  crewId = saved.id;
  ({ userId: luis } = await inviteCrewMember(db, {
    tenantId: a.tenantId,
    crewId,
    phone: "6155550133",
    name: "Luis Reyes",
    locale: "es",
    invitedBy: a.ownerId,
  }));
  const lead = (name: string) =>
    db.withTenant(a.tenantId, (tx) =>
      createLead(tx, {
        customer: { name, phone: "+16155550199" },
        property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
        track: "retail",
      }),
    );
  ({ jobId } = await lead("Pat Rivera"));
  ({ jobId: otherJob } = await lead("Sam Lee"));
  await db.platform((tx) =>
    tx.query(
      `UPDATE jobs SET stage = 'scheduled', job_number = 1001, crew_id = $2, install_date = '2027-03-09' WHERE id = $1`,
      [jobId, crewId],
    ),
  );
  // Scheduled, but for nobody's crew: Luis must not see it.
  await db.platform((tx) =>
    tx.query(`UPDATE jobs SET stage = 'scheduled', job_number = 1002, install_date = '2027-03-09' WHERE id = $1`, [
      otherJob,
    ]),
  );
});
afterAll(async () => drop());

describe("crew sign-in links", () => {
  it("work once, turn the invite active, and replace earlier links", async () => {
    const first = await createCrewSigninLink(db, {
      tenantId: a.tenantId,
      userId: luis,
      createdBy: a.ownerId,
      baseUrl: "https://app.test/",
    });
    const second = await createCrewSigninLink(db, {
      tenantId: a.tenantId,
      userId: luis,
      createdBy: a.ownerId,
      baseUrl: "https://app.test",
    });
    expect(second.url).toMatch(/^https:\/\/app\.test\/c\/[A-Za-z0-9_-]{43}$/);
    expect(second.name).toBe("Luis Reyes");
    const token = (u: string) => u.split("/c/")[1] ?? "";
    expect(await redeemCrewSigninLink(db, token(first.url))).toBeNull();
    expect(await redeemCrewSigninLink(db, token(second.url))).toEqual({ userId: luis, tenantId: a.tenantId });
    expect(await redeemCrewSigninLink(db, token(second.url))).toBeNull();
    const status = await db.platform((tx) =>
      tx.one<{ status: string }>("SELECT status FROM memberships WHERE tenant_id = $1 AND user_id = $2", [
        a.tenantId,
        luis,
      ]),
    );
    expect(status?.status).toBe("active");
  });

  it("can't be made for office people or another company's crew", async () => {
    await expect(
      createCrewSigninLink(db, { tenantId: a.tenantId, userId: a.ownerId, createdBy: a.ownerId, baseUrl: "x" }),
    ).rejects.toThrow("crew member wasn't found");
    await expect(
      createCrewSigninLink(db, { tenantId: b.tenantId, userId: luis, createdBy: b.ownerId, baseUrl: "x" }),
    ).rejects.toThrow("crew member wasn't found");
  });

  it("expire after three days", async () => {
    const made = await createCrewSigninLink(db, {
      tenantId: a.tenantId,
      userId: luis,
      createdBy: a.ownerId,
      baseUrl: "x",
      now: new Date("2027-03-01T12:00:00Z"),
    });
    expect(await redeemCrewSigninLink(db, made.url.split("/c/")[1] ?? "", new Date("2027-03-04T12:00:01Z"))).toBeNull();
  });
});

describe("crew screens", () => {
  it("show only jobs on the person's crew, with no prices", async () => {
    const jobs = await db.withTenant(a.tenantId, (tx) => crewJobs(tx, luis, TODAY));
    expect(jobs.map((j) => j.jobNumber)).toEqual([1001]);
    expect(jobs[0]).toMatchObject({ customerName: "Pat Rivera", crewName: "Reyes Roofing", stepsDone: 0 });
    expect(JSON.stringify(jobs)).not.toMatch(/cents|price/i);
    expect(await db.withTenant(a.tenantId, (tx) => crewJob(tx, luis, otherJob))).toBeNull();
    const detail = await db.withTenant(a.tenantId, (tx) => crewJob(tx, luis, jobId));
    expect(detail).toMatchObject({ customerPhone: "+16155550199", materials: [], steps: [], squares: null });
    expect(await db.withTenant(b.tenantId, (tx) => crewJobs(tx, luis, TODAY))).toEqual([]);
  });

  it("checking the first step starts the job; unchecking works", async () => {
    const r = await db.withTenant(a.tenantId, (tx) =>
      setCrewStep(tx, { jobId, step: "tear_off", done: true, userId: luis }),
    );
    expect(r.started).toBe(true);
    const again = await db.withTenant(a.tenantId, (tx) =>
      setCrewStep(tx, { jobId, step: "dry_in", done: true, userId: luis }),
    );
    expect(again.started).toBe(false);
    await db.withTenant(a.tenantId, (tx) => setCrewStep(tx, { jobId, step: "dry_in", done: false, userId: luis }));
    const detail = await db.withTenant(a.tenantId, (tx) => crewJob(tx, luis, jobId));
    expect(detail?.stage).toBe("in_progress");
    expect(detail?.steps).toEqual([expect.objectContaining({ step: "tear_off", doneBy: "Luis Reyes" })]);
  });

  it("takes notes, issues and photos, and the office sees and clears them", async () => {
    const note = (kind: "note" | "decking" | "extra_sheets" | "other", sheets: string, body: string) =>
      db.withTenant(a.tenantId, (tx) => addFieldNote(tx, { jobId, kind, sheets, body, userId: luis }));
    expect(await note("extra_sheets", "0", "")).toBe("sheets");
    expect(await note("note", "", "  ")).toBe("body");
    expect(await note("extra_sheets", "4", "back slope")).toBeNull();
    expect(await note("decking", "", "")).toBeNull();

    const photo = (bytes: Uint8Array) =>
      db.withTenant(a.tenantId, (tx) =>
        addJobPhoto(tx, { jobId, step: "tear_off", caption: "Front", bytes, userId: luis }),
      );
    expect(await photo(new Uint8Array())).toBe("empty");
    expect(await photo(new TextEncoder().encode("<svg onload=alert(1)>"))).toBe("type");
    expect(await photo(PNG)).toBeNull();

    const activity = await db.withTenant(a.tenantId, (tx) => fieldActivity(tx, jobId));
    expect(activity.notes.map((n) => [n.kind, n.sheets, n.seen])).toEqual(
      expect.arrayContaining([
        ["extra_sheets", 4, false],
        ["decking", null, false],
      ]),
    );
    expect(activity.photos).toHaveLength(1);
    const id = activity.photos[0]?.id ?? "";
    expect((await db.withTenant(a.tenantId, (tx) => jobPhoto(tx, id)))?.type).toBe("image/png");
    expect(await db.withTenant(b.tenantId, (tx) => jobPhoto(tx, id))).toBeNull();

    await db.withTenant(a.tenantId, (tx) => markFieldNotesSeen(tx, jobId, a.ownerId));
    const after = await db.withTenant(a.tenantId, (tx) => fieldActivity(tx, jobId));
    expect(after.notes.every((n) => n.seen)).toBe(true);
  });
});
