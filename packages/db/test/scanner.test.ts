import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  createLead,
  createScannerKey,
  disableDivision,
  enableDivision,
  listRoomScans,
  listScannerJobs,
  listScannerKeys,
  removeRoomScan,
  revokeScannerKey,
  saveRoomScans,
  verifyScannerKey,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let restJob: string;
let otherRestJob: string;
let roofJob: string;

const lead = (name: string) => ({
  customer: { name },
  property: { street: `${name.length} Main St`, city: "Franklin", state: "TN", zip: "37064" },
  track: "insurance" as const,
});
const room = (clientId: string, name = "Kitchen") => ({
  clientId,
  name,
  type: "kitchen",
  measurements: { floorSqFt: 120 },
  scopes: { tileFloor: true },
});
const R1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const rest = { division: "restoration" as const };

beforeAll(async () => {
  // The scanner belongs to Restoration, which is only on where a server turns it on (Generations).
  process.env.RESTORATION_ENABLED = "on";
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  await enableDivision(db, { tenantId: a.tenantId, division: "restoration" });
  restJob = (await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("Water Damage Wendy")), rest)).jobId;
  otherRestJob = (await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("Fire Fred")), rest)).jobId;
  roofJob = (await db.withTenant(a.tenantId, (tx) => createLead(tx, lead("Roof Rita")))).jobId;
});

afterAll(async () => {
  delete process.env.RESTORATION_ENABLED;
  await drop();
});

describe("scanner keys", () => {
  it("a new key works, is stored only as a hash, and can be turned off", async () => {
    const { id, key } = await db.withTenant(
      a.tenantId,
      (tx) => createScannerKey(tx, { name: "Dad's iPhone", actorUserId: a.ownerId }),
      rest,
    );
    expect(key).toMatch(/^rsk_[a-z0-9]{10}_/);
    const stored = await db.platform((tx) =>
      tx.one<{ key_hash: string }>("SELECT key_hash FROM api_keys WHERE id = $1", [id]),
    );
    expect(stored?.key_hash).not.toContain(key);
    expect(await verifyScannerKey(db, key)).toEqual({ tenantId: a.tenantId, keyId: id });

    await db.withTenant(a.tenantId, (tx) => revokeScannerKey(tx, { keyId: id, actorUserId: a.ownerId }), rest);
    expect(await verifyScannerKey(db, key)).toBeNull();
    const keys = await db.withTenant(a.tenantId, (tx) => listScannerKeys(tx), rest);
    expect(keys[0]?.revokedAt).not.toBeNull();
  });

  it("refuses made-up, altered and malformed keys", async () => {
    const { key } = await db.withTenant(
      a.tenantId,
      (tx) => createScannerKey(tx, { name: "Spare", actorUserId: a.ownerId }),
      rest,
    );
    const altered = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
    for (const bad of [altered, "rsk_0000000000_" + "x".repeat(43), "hello", "", null, undefined]) {
      expect(await verifyScannerKey(db, bad)).toBeNull();
    }
  });

  it("doesn't work at all on a server where Restoration is hidden", async () => {
    const { key } = await db.withTenant(
      a.tenantId,
      (tx) => createScannerKey(tx, { name: "Hidden", actorUserId: a.ownerId }),
      rest,
    );
    const saved = process.env.RESTORATION_ENABLED;
    delete process.env.RESTORATION_ENABLED;
    try {
      expect(await verifyScannerKey(db, key)).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.RESTORATION_ENABLED;
      else process.env.RESTORATION_ENABLED = saved;
    }
    expect(await verifyScannerKey(db, key)).not.toBeNull();
  });

  it("stops working when Restoration is turned off", async () => {
    const { key } = await db.withTenant(
      a.tenantId,
      (tx) => createScannerKey(tx, { name: "Temp", actorUserId: a.ownerId }),
      rest,
    );
    await disableDivision(db, { tenantId: a.tenantId, division: "restoration" });
    expect(await verifyScannerKey(db, key)).toBeNull();
    await enableDivision(db, { tenantId: a.tenantId, division: "restoration" });
    expect(await verifyScannerKey(db, key)).not.toBeNull();
  });
});

describe("room scans", () => {
  it("the phone's job list shows Restoration jobs only, and can be searched", async () => {
    const all = await db.withTenant(a.tenantId, (tx) => listScannerJobs(tx), rest);
    expect(all.map((j) => j.customerName).sort()).toEqual(["Fire Fred", "Water Damage Wendy"]);
    const found = await db.withTenant(a.tenantId, (tx) => listScannerJobs(tx, { search: "wendy" }), rest);
    expect(found.map((j) => j.id)).toEqual([restJob]);
    const odd = await db.withTenant(a.tenantId, (tx) => listScannerJobs(tx, { search: "%" }), rest);
    expect(odd).toEqual([]);
  });

  it("sending the same room twice updates it instead of adding a copy", async () => {
    await db.withTenant(
      a.tenantId,
      (tx) => saveRoomScans(tx, { jobId: restJob, rooms: [room(R1), room(R2, "Bath")] }),
      rest,
    );
    await db.withTenant(
      a.tenantId,
      (tx) => saveRoomScans(tx, { jobId: restJob, rooms: [room(R1, "Kitchen (fixed)")] }),
      rest,
    );
    const rooms = await db.withTenant(a.tenantId, (tx) => listRoomScans(tx, restJob), rest);
    expect(rooms.map((r) => r.name)).toEqual(["Kitchen (fixed)", "Bath"]);
    const jobs = await db.withTenant(a.tenantId, (tx) => listScannerJobs(tx, { search: "wendy" }), rest);
    expect(jobs[0]?.roomCount).toBe(2);
  });

  it("won't move a room to another job", async () => {
    await expect(
      db.withTenant(a.tenantId, (tx) => saveRoomScans(tx, { jobId: otherRestJob, rooms: [room(R1)] }), rest),
    ).rejects.toThrow(/different job/);
  });

  it("removing a room keeps the scan, and sending it again brings it back", async () => {
    const first = (await db.withTenant(a.tenantId, (tx) => listRoomScans(tx, restJob), rest)).find(
      (r) => r.clientId === R1,
    );
    await db.withTenant(
      a.tenantId,
      (tx) => removeRoomScan(tx, { jobId: restJob, roomId: first!.id, actorUserId: a.ownerId }),
      rest,
    );
    expect(await db.withTenant(a.tenantId, (tx) => listRoomScans(tx, restJob), rest)).toHaveLength(1);
    await db.withTenant(a.tenantId, (tx) => saveRoomScans(tx, { jobId: restJob, rooms: [room(R1)] }), rest);
    expect(await db.withTenant(a.tenantId, (tx) => listRoomScans(tx, restJob), rest)).toHaveLength(2);
  });

  it("scans can't go on Roofing jobs, or be seen from Roofing or another company", async () => {
    await expect(
      db.withTenant(a.tenantId, (tx) =>
        saveRoomScans(tx, { jobId: roofJob, rooms: [room("cccccccc-cccc-4ccc-8ccc-cccccccccccc")] }),
      ),
    ).rejects.toThrow(/Restoration/);
    await expect(
      db.withTenant(a.tenantId, (tx) =>
        tx.query(
          "INSERT INTO room_scans (job_id, client_id, name, room_type, measurements, scopes) VALUES ($1, $2, 'x', 'other', '{}', '{}')",
          [roofJob, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"],
        ),
      ),
    ).rejects.toThrow();
    expect(await db.withTenant(a.tenantId, (tx) => tx.query("SELECT id FROM room_scans"))).toEqual([]);
    expect(await db.withTenant(b.tenantId, (tx) => tx.query("SELECT id FROM room_scans"))).toEqual([]);
  });
});
