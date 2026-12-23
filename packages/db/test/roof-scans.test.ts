import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScanReport } from "@reroof/roof";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  askForPin,
  roofScanMap,
  createLead,
  currentMeasurement,
  failRoofScan,
  finishRoofScan,
  getRoofScan,
  latestRoofScan,
  parseMeasurementForm,
  pickRoof,
  placeRoofPin,
  roofScanPhoto,
  roofScanToForm,
  startRoofScan,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

const roof = (grade: "review" | "insufficient") => ({
  grade,
  flags: [],
  areaSqFt: 2384.4,
  planSqFt: 2132,
  crossCheckSqFt: 2390,
  mainPitch: 6,
  lowSlopeSqFt: 0,
  steepSqFt: 0,
  lengthsFt: { ridge: 59.1, hip: 0, valley: 0, eave: 118.2, rake: 80.6, transition: 0, step: 0 },
  facets: [],
  edges: [],
  outline: [],
  pointsPerSqM: 8,
});
const REPORT: ScanReport = {
  engine: "test",
  matchedAddress: "1 TEST ST",
  lon: -86,
  lat: 36,
  survey: "TN_Test_2018",
  flownOn: "2018-01-14",
  surveyYear: 2018,
  heightsWere: "meters",
  pointsUsed: 1,
  megabytes: 1,
  seconds: 1,
  photoRadius: 75,
  buildings: [
    { number: 1, distanceM: 0, roof: roof("review") },
    { number: 2, distanceM: 30, roof: roof("insufficient") },
  ],
};

const newJob = (tenantId: string, street = "1 Test St") =>
  db.withTenant(tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Scan Person" },
      property: { street, city: "Sampleville", state: "TN", zip: "37000" },
      track: "retail",
    }),
  );
const start = async (t: { tenantId: string; ownerId: string }, jobId: string) => {
  const r = await db.withTenant(t.tenantId, (tx) => startRoofScan(tx, { jobId, actorUserId: t.ownerId }));
  if (!r.ok) throw new Error(r.reason);
  return r;
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
});
afterAll(async () => drop());

describe("automatic roof measurements", () => {
  it("starts once for two taps at the same moment", async () => {
    const { jobId } = await newJob(a.tenantId);
    const go = () => db.withTenant(a.tenantId, (tx) => startRoofScan(tx, { jobId, actorUserId: a.ownerId }));
    const results = await Promise.all([go(), go(), go()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => r.ok)).toMatchObject({ address: "1 Test St, Sampleville, TN 37000" });
  });

  it("only fills the form: it saves no measurement, and leaves what a laser can't see for a person", async () => {
    const { jobId } = await newJob(a.tenantId);
    const s = await start(a, jobId);
    const out = await db.withTenant(a.tenantId, async (tx) => {
      await finishRoofScan(tx, { id: s.id, report: REPORT, photo: new Uint8Array([1, 2, 3]) });
      const picked = await pickRoof(tx, { jobId, scanId: s.id, building: 1, actorUserId: a.ownerId });
      return {
        form: roofScanToForm(picked!.scan, picked!.building, null),
        saved: await currentMeasurement(tx, jobId),
        scan: await latestRoofScan(tx, jobId),
        log: await tx.query("SELECT 1 FROM audit_log WHERE action = 'roof_scan.pick' AND entity_id = $1", [s.id]),
      };
    });
    expect(out.saved).toBeNull();
    expect(out.scan).toMatchObject({ status: "done", picked: 1, hasPhoto: true });
    expect(out.log).toHaveLength(1);
    expect(out.form).toMatchObject({ squares: "23.84", pitch: "6/12", eave: "118", penetrations: "", layers: "" });
    expect(parseMeasurementForm(out.form).ok).toBe(true);
  });

  it("won't hand over a roof it couldn't measure", async () => {
    const { jobId } = await newJob(a.tenantId);
    const s = await start(a, jobId);
    await db.withTenant(a.tenantId, async (tx) => {
      await finishRoofScan(tx, { id: s.id, report: REPORT, photo: null });
      expect(await pickRoof(tx, { jobId, scanId: s.id, building: 2, actorUserId: a.ownerId })).toBeNull();
      expect(await pickRoof(tx, { jobId, scanId: s.id, building: 9, actorUserId: a.ownerId })).toBeNull();
    });
  });

  it("keeps the reason when it fails, and lets a run that died be started again", async () => {
    const { jobId } = await newJob(a.tenantId);
    const s = await start(a, jobId);
    await db.withTenant(a.tenantId, (tx) => failRoofScan(tx, { id: s.id, problem: "No free scan here." }));
    expect(await db.withTenant(a.tenantId, (tx) => latestRoofScan(tx, jobId))).toMatchObject({
      status: "failed",
      problem: "No free scan here.",
    });
    const again = await start(a, jobId);
    await db.platform((tx) =>
      tx.query("UPDATE roof_scans SET created_at = now() - interval '10 minutes' WHERE id = $1", [again.id]),
    );
    expect((await db.withTenant(a.tenantId, (tx) => getRoofScan(tx, jobId, again.id)))?.status).toBe("failed");
    expect((await start(a, jobId)).ok).toBe(true);
  });

  it("waits for the pin, starts once for two taps, and lets the pin move after a miss", async () => {
    const { jobId } = await newJob(a.tenantId);
    const s = await start(a, jobId);
    const spot = { lon: -86.9, lat: 36, matched: "1 TEST ST", photoRadius: 110 };
    await db.withTenant(a.tenantId, (tx) =>
      askForPin(tx, { id: s.id, ...spot, photo: new Uint8Array([1]), mapPhoto: new Uint8Array([7, 8]), exact: false }),
    );
    expect(await db.withTenant(a.tenantId, (tx) => latestRoofScan(tx, jobId))).toMatchObject({
      status: "pin",
      located: spot,
      pin: null,
    });
    const map = (t: typeof a) => db.withTenant(t.tenantId, (tx) => roofScanMap(tx, jobId, s.id));
    expect([...((await map(a)) ?? [])]).toEqual([7, 8]);
    expect(await map(b)).toBeNull();
    const tap = (t: typeof a, x = 12.5) =>
      db.withTenant(t.tenantId, (tx) => placeRoofPin(tx, { jobId, scanId: s.id, x, y: -40, actorUserId: t.ownerId }));
    expect(await tap(b)).toBeNull();
    expect(await tap(a, 900)).toBeNull();
    const taps = await Promise.all([tap(a), tap(a)]);
    expect(taps.filter((t) => t !== null)).toHaveLength(1);
    await db.withTenant(a.tenantId, (tx) => failRoofScan(tx, { id: s.id, problem: "No roof there." }));
    expect(await tap(a, 20)).toMatchObject({ lon: -86.9, lat: 36 });
    await db.withTenant(a.tenantId, (tx) => finishRoofScan(tx, { id: s.id, report: REPORT, photo: null }));
    expect(await db.withTenant(a.tenantId, (tx) => latestRoofScan(tx, jobId))).toMatchObject({
      status: "done",
      pin: { x: 20, y: -40 },
      problem: null,
      hasPhoto: true,
    });
    expect(await tap(a)).toBeNull();
    // The map is only needed while picking.
    expect(await map(a)).toBeNull();
  });

  it("never shows one company another's scans, photos or jobs", async () => {
    const { jobId } = await newJob(a.tenantId);
    const s = await start(a, jobId);
    await db.withTenant(a.tenantId, (tx) =>
      finishRoofScan(tx, { id: s.id, report: REPORT, photo: new Uint8Array([1]) }),
    );
    await db.withTenant(b.tenantId, async (tx) => {
      expect(await latestRoofScan(tx, jobId)).toBeNull();
      expect(await roofScanPhoto(tx, jobId, s.id)).toBeNull();
      expect(await pickRoof(tx, { jobId, scanId: s.id, building: 1, actorUserId: b.ownerId })).toBeNull();
      expect(await startRoofScan(tx, { jobId, actorUserId: b.ownerId })).toEqual({ ok: false, reason: "not_found" });
      await failRoofScan(tx, { id: s.id, problem: "sabotage" });
    });
    expect((await db.withTenant(a.tenantId, (tx) => latestRoofScan(tx, jobId)))?.status).toBe("done");
  });
});
