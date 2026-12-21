import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  acceptTrackingPolicy,
  checkIn,
  checkOut,
  clockIn,
  clockOut,
  createLead,
  distanceMeters,
  livePositions,
  recordLocation,
  reportProblems,
  sweepOldLocations,
  type Database,
  type DepartureReport,
  type TenantTx,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let pm: string;
let jobId: string;

// A sample job location and a spot about 60 m away.
const JOB = { latitude: 36.1627, longitude: -86.7816 };
const NEAR = { latitude: 36.16324, longitude: -86.7816, accuracyM: 10 };
const FAR = { latitude: 36.1727, longitude: -86.7816, accuracyM: 10 };

const REPORT: DepartureReport = {
  stepsCompleted: ["tear_off", "dry_in"],
  photoIds: ["photo-1"],
  notes: "Tore off and dried in the back slope.",
  issues: [{ kind: "extra_sheets", detail: "Soft decking at the chimney", sheets: 3 }],
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  pm = await db.platform(async (tx) => {
    const u = await tx.one<{ id: string }>(
      "INSERT INTO users (email, name) VALUES ('pm@acme.example', 'Pat PM') RETURNING id",
    );
    await tx.query(
      "INSERT INTO memberships (tenant_id, user_id, role, status) VALUES ($1, $2, 'production', 'active')",
      [a.tenantId, u!.id],
    );
    return u!.id;
  });
  ({ jobId } = await db.withTenant(a.tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Sample Homeowner" },
      property: { street: "1 Example St", city: "Sampleville", state: "TN", zip: "37000" },
      track: "retail",
    }),
  ));
  await db.withTenant(a.tenantId, (tx) =>
    tx.query("UPDATE properties SET latitude = $1, longitude = $2", [JOB.latitude, JOB.longitude]),
  );
});

afterAll(async () => drop());

const asA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);

describe("distance", () => {
  it("measures meters between points", () => {
    expect(Math.round(distanceMeters(JOB, NEAR))).toBe(60);
    expect(Math.round(distanceMeters(JOB, FAR) / 100) * 100).toBe(1100);
  });
});

describe("departure report", () => {
  it("needs steps, a photo, notes and issues (or a deliberate none)", () => {
    expect(reportProblems(REPORT)).toEqual([]);
    expect(reportProblems({ stepsCompleted: [], photoIds: [], notes: "", issues: [] })).toEqual([
      'Mark which steps were done today, or choose "No steps finished".',
      "Add at least one photo.",
      "Add a short note on today's progress.",
      'Report issues and extras, or choose "No issues".',
    ]);
    expect(reportProblems({ ...REPORT, issues: [{ kind: "extra_sheets", detail: "x" }] })).toEqual([
      "Say how many extra sheets.",
    ]);
    expect(reportProblems({ ...REPORT, issues: "none" })).toEqual([]);
  });
});

describe("shifts and tracking", () => {
  it("won't start a shift until the location policy is accepted", async () => {
    await expect(asA((tx) => clockIn(tx, pm))).rejects.toThrow(/accept the location policy/);
    await asA((tx) => acceptTrackingPolicy(tx, pm));
  });

  it("records location only while on shift", async () => {
    expect(await asA((tx) => recordLocation(tx, pm, NEAR))).toBe(false);
    await asA((tx) => clockIn(tx, pm));
    expect(await asA((tx) => recordLocation(tx, pm, NEAR))).toBe(true);
  });

  it("checking in needs to be at the job, and a far check-in is flagged", async () => {
    const far = await asA((tx) => checkIn(tx, { userId: pm, jobId, position: FAR }));
    expect(far.flagged).toBe(true);
    // Close that visit properly before testing a normal one.
    await asA((tx) => checkOut(tx, { userId: pm, position: FAR, report: { ...REPORT, issues: "none" } }));
    const near = await asA((tx) => checkIn(tx, { userId: pm, jobId, position: NEAR }));
    expect(near).toMatchObject({ distanceM: 60, flagged: false });
  });

  it("can't check in at a second job without checking out of the first", async () => {
    await expect(asA((tx) => checkIn(tx, { userId: pm, jobId, position: NEAR }))).rejects.toThrow(
      /Check out of your current job/,
    );
  });

  it("can't check out without a complete report, and records time on site", async () => {
    await expect(
      asA((tx) => checkOut(tx, { userId: pm, position: NEAR, report: { ...REPORT, photoIds: [] } })),
    ).rejects.toThrow(/at least one photo/);
    const visit = await asA((tx) =>
      tx.one<{ checked_in_at: Date }>("SELECT checked_in_at FROM site_visits WHERE checked_out_at IS NULL"),
    );
    const leaveAt = new Date(new Date(visit!.checked_in_at).getTime() + 95 * 60_000);
    const out = await asA((tx) => checkOut(tx, { userId: pm, position: NEAR, report: REPORT, at: leaveAt }));
    expect(out.minutesOnSite).toBe(95);
  });

  it("the live map shows people on shift and hides them after clock-out", async () => {
    const live = await asA((tx) => livePositions(tx));
    expect(live.map((p) => p.user_id)).toEqual([pm]);
    await asA((tx) => checkIn(tx, { userId: pm, jobId, position: NEAR }));
    const result = await asA((tx) => clockOut(tx, pm));
    expect(result.visitsWithoutReport).toBe(1);
    expect(await asA((tx) => livePositions(tx))).toEqual([]);
    const missed = await asA((tx) =>
      tx.one<{ n: string }>("SELECT count(*) AS n FROM site_visits WHERE outcome = 'no_report'"),
    );
    expect(Number(missed?.n)).toBe(1);
  });

  it("old location points are deleted after 90 days", async () => {
    const later = new Date(Date.now() + 91 * 86_400_000);
    expect(await asA((tx) => sweepOldLocations(tx, later))).toBeGreaterThan(0);
  });

  it("another contractor can't see any of it", async () => {
    const seen = await db.withTenant(b.tenantId, (tx) =>
      tx.query("SELECT 1 FROM site_visits UNION ALL SELECT 1 FROM shifts UNION ALL SELECT 1 FROM location_points"),
    );
    expect(seen).toEqual([]);
  });
});
