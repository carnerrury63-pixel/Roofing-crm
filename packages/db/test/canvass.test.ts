// PrimeCanvas: visits, do-not-knock, leads from doors, territories, sessions and rep numbers.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addressKey } from "@reroof/workflow";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  canvassNumbers,
  changeSession,
  clearDoNotKnock,
  doorHistory,
  doorsInView,
  featuresByCompany,
  followUps,
  jobsInZips,
  leadFromDoor,
  listTerritories,
  recordVisits,
  saveTerritory,
  setFeature,
  sweepCanvassLocations,
  territoryNumbers,
  type Database,
  type TenantTx,
  type VisitInput,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let rep: string;

const LON = -86.5186;
const LAT = 36.2001;
const HERE = { west: LON - 0.05, east: LON + 0.05, south: LAT - 0.05, north: LAT + 0.05 };
let house = 100;
const home = (n = ++house) => ({
  address: `${n} Oak Ridge Dr`,
  city: "Mount Juliet",
  state: "TN",
  zip: "37122",
  latitude: LAT + (n % 50) * 0.0003,
  longitude: LON,
});
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const visit = (outcome: string, door = home(), over: Partial<VisitInput> = {}): VisitInput => ({
  id: randomUUID(),
  door,
  outcome,
  happenedAt: ago(1),
  ...over,
});
const inA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);
const save = (list: VisitInput[], who = rep) => inA((tx) => recordVisits(tx, who, list));
const doorAt = async (address: string) =>
  (await inA((tx) => doorsInView(tx, HERE, { userId: rep, canSeeAll: false }))).doors.find(
    (d) => d.address === address,
  );
const today = async () =>
  (await inA((tx) =>
    tx.one<{ d: string }>("SELECT (now() AT TIME ZONE time_zone)::date::text AS d FROM tenant_settings"),
  ))!.d;
const numbers = async (id = rep) => {
  const t = await today();
  return (await inA((tx) => canvassNumbers(tx, { from: "2020-01-01", to: t }))).find((r) => r.userId === id);
};

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  rep = await db.platform(async (tx) => {
    await tx.query("UPDATE memberships SET status = 'active'");
    const u = await tx.one<{ id: string }>(
      "INSERT INTO users (email, name) VALUES ('rep@acme.example', 'Rae Rep') RETURNING id",
    );
    await tx.query("INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, 'sales')", [a.tenantId, u!.id]);
    await tx.query("INSERT INTO membership_divisions (tenant_id, user_id, division) VALUES ($1, $2, 'roofing')", [
      a.tenantId,
      u!.id,
    ]);
    return u!.id;
  });
});
afterAll(async () => drop());

describe("recording doors", () => {
  it("saves one visit once, however many times the phone sends it", async () => {
    const v = visit("not_home");
    const [first] = await save([v]);
    const again = await save([v, v]);
    expect(first).toMatchObject({ ok: true });
    expect(again).toEqual([first, first]);
    expect(await inA((tx) => doorHistory(tx, (first as { doorId: string }).doorId))).toHaveLength(1);
  });

  it("saves the good ones when one is bad, and says why the bad one failed", async () => {
    const results = await save([
      visit("not_home"),
      visit("sold_a_roof"),
      visit("not_home", { ...home(), address: "" }),
      visit("not_home", home(), { followUpOn: "2027-02-31" }),
      visit("interested", home(), { happenedAt: ago(60 * 24 * 40) }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.problem.length > 10)).toBe(true);
  });

  it("puts the same address on one record, spelled either way, but not the neighbor or the other duplex half", async () => {
    const d = home();
    const list = await save([
      visit("not_home", d, { happenedAt: ago(200) }),
      visit("not_home", {
        ...d,
        address: d.address.toUpperCase().replace("DR", "DRIVE"),
        latitude: d.latitude + 0.0001,
      }),
      visit("not_home", { ...d, address: `${d.address} Unit B` }),
    ]);
    const ids = list.map((r) => (r.ok ? r.doorId : ""));
    expect(new Set(ids).size).toBe(2);
  });

  it("puts two reps at one door at the same moment on one record", async () => {
    const d = home();
    const got = await Promise.all([save([visit("not_home", d)]), save([visit("interested", d)], a.ownerId)]);
    const ids = got.flat().map((r) => (r.ok ? r.doorId : "bad"));
    expect(ids[0]).toBe(ids[1]);
  });

  it("an older visit arriving late is kept but doesn't change what the map shows", async () => {
    const d = home();
    await save([visit("interested", d, { happenedAt: ago(5) })]);
    await save([visit("not_home", d, { happenedAt: ago(500) })]);
    const door = await doorAt(d.address);
    expect(door?.status).toBe("interested");
    expect(await inA((tx) => doorHistory(tx, door!.id))).toHaveLength(2);
  });
});

describe("do not knock", () => {
  it("sticks, no matter what arrives after it, until a manager clears it with a reason", async () => {
    const d = home();
    await save([visit("do_not_knock", d, { happenedAt: ago(300) })]);
    await save([visit("interested", d, { happenedAt: ago(400) }), visit("not_home", d, { happenedAt: ago(1) })]);
    const door = (await doorAt(d.address))!;
    expect(door.status).toBe("do_not_knock");
    expect(await inA((tx) => clearDoNotKnock(tx, { doorId: door.id, reason: "ok" }, a.ownerId))).toMatch(/why/);
    expect(
      await inA((tx) =>
        clearDoNotKnock(tx, { doorId: door.id, reason: "Homeowner called and asked us back" }, a.ownerId),
      ),
    ).toBeNull();
    expect((await doorAt(d.address))?.status).toBe("return_later");
    // A phone that was offline since before the clear can't bring it back.
    await save([visit("do_not_knock", d, { happenedAt: ago(290) })]);
    expect((await doorAt(d.address))?.status).toBe("return_later");
  });

  it("blocks making a lead there", async () => {
    const d = home();
    await save([visit("do_not_knock", d)]);
    const r = await lead(d);
    expect(r).toMatchObject({ ok: false });
    expect((await doorAt(d.address))?.hasJob).toBe(false);
  });
});

const lead = (
  door: ReturnType<typeof home>,
  over: Partial<Parameters<typeof leadFromDoor>[2]> = {},
  id = randomUUID(),
) =>
  leadFromDoor(
    db,
    { tenantId: a.tenantId, userId: rep, division: "roofing", canSeeAll: false },
    {
      visit: { id, door, happenedAt: ago(0) },
      name: "Pat Homeowner",
      phone: "615-555-0142",
      city: door.city,
      state: door.state,
      zip: door.zip,
      track: "retail",
      ...over,
    },
  );

describe("a door becomes a lead", () => {
  it("makes the customer, job and inspection together, credited to the rep, once", async () => {
    const d = home();
    const id = randomUUID();
    const book = { kind: "inspection", date: "2027-06-15", start: "10:00", minutes: 60 };
    const r = await lead(d, { book }, id);
    expect(r.ok).toBe(true);
    // The connection dropped and the phone sent it again.
    expect(await lead(d, { book }, id)).toEqual(r);
    expect((await doorAt(d.address))?.status).toBe("inspection_scheduled");
    const jobs = await inA((tx) =>
      tx.query<{ source: string; lead_origin: string; sales_rep_id: string; latitude: number }>(
        `SELECT j.source, j.lead_origin, j.sales_rep_id, p.latitude FROM jobs j JOIN properties p ON p.id = j.property_id
          WHERE p.street = $1`,
        [d.address],
      ),
    );
    expect(jobs).toEqual([{ source: "Door knocking", lead_origin: "self", sales_rep_id: rep, latitude: d.latitude }]);
  });

  it("saves nothing at all when the time clashes", async () => {
    const d = home();
    const r = await lead(d, { book: { kind: "inspection", date: "2027-06-15", start: "10:30", minutes: 60 } });
    expect(r).toMatchObject({ ok: false });
    expect(await doorAt(d.address)).toBeUndefined();
  });

  it("won't make a second record for a house that already has an open job", async () => {
    const d = home();
    expect((await lead(d)).ok).toBe(true);
    expect(await lead(d)).toMatchObject({ ok: false });
    const known = await inA((tx) => jobsInZips(tx, ["37122"], { userId: a.ownerId, canSeeAll: false }));
    const mine = known.find((k) => k.key === addressKey(d.address));
    // Another person learns it's taken, but not whose it is or a link to it.
    expect(mine).toMatchObject({ jobId: null });
  });

  it("follows the job: signed only when the job is sold, and back to the door's own outcome when it's lost", async () => {
    const d = home();
    const r = await lead(d);
    const jobId = r.ok ? r.jobId : "";
    const stage = (s: string, n: number | null) =>
      inA((tx) => tx.query("UPDATE jobs SET stage = $2, job_number = $3 WHERE id = $1", [jobId, s, n]));
    expect((await doorAt(d.address))?.status).toBe("interested");
    await stage("sold", 90001);
    expect((await doorAt(d.address))?.status).toBe("contract_signed");
    await stage("lost", 90001);
    await save([visit("not_interested", d, { happenedAt: new Date().toISOString() })]);
    expect((await doorAt(d.address))?.status).toBe("not_interested");
  });
});

describe("numbers", () => {
  it("a changed mind right after is a fix, a visit later is another knock, and repeat taps don't earn new doors", async () => {
    const before = (await numbers(a.ownerId)) ?? { knocks: 0, doors: 0, conversations: 0 };
    const d = home();
    await save(
      [
        visit("not_home", d, { happenedAt: ago(600) }),
        visit("not_home", d, { happenedAt: ago(100) }),
        visit("interested", d, { happenedAt: ago(99) }),
        visit("not_home", d, { happenedAt: ago(98), leftInfo: "door_hanger" }),
        visit("vacant", home(), { happenedAt: ago(97) }),
      ],
      a.ownerId,
    );
    const after = (await numbers(a.ownerId))!;
    expect(after.knocks - before.knocks).toBe(2);
    expect(after.doors - before.doors).toBe(1);
    expect(after.conversations - before.conversations).toBe(0);
  });

  it("counts an inspection only when the appointment is done, and drops a lost contract", async () => {
    const start = (await numbers())!;
    const r = await lead(home(), { book: { kind: "inspection", date: await today(), start: "00:15", minutes: 30 } });
    const jobId = r.ok ? r.jobId : "";
    expect((await numbers())!.inspectionsBooked - start.inspectionsBooked).toBe(1);
    expect((await numbers())!.inspectionsDone).toBe(start.inspectionsDone);
    await inA(async (tx) => {
      await tx.query("UPDATE appointments SET status = 'done' WHERE job_id = $1", [jobId]);
      await tx.query("UPDATE jobs SET stage = 'sold', job_number = 90002, price_cents = 1500000 WHERE id = $1", [
        jobId,
      ]);
      await tx.query("INSERT INTO stage_events (job_id, from_stage, to_stage) VALUES ($1, 'presented', 'sold')", [
        jobId,
      ]);
      // Handing the job to someone else doesn't move the credit.
      await tx.query("UPDATE jobs SET sales_rep_id = $2 WHERE id = $1", [jobId, a.ownerId]);
    });
    const sold = (await numbers())!;
    expect(sold.inspectionsDone - start.inspectionsDone).toBe(1);
    expect([sold.contracts - start.contracts, sold.soldCents - start.soldCents]).toEqual([1, 1_500_000]);
    await inA((tx) => tx.query("UPDATE jobs SET stage = 'lost' WHERE id = $1", [jobId]));
    expect((await numbers())!.contracts).toBe(start.contracts);
  });
});

describe("time out and location", () => {
  it("keeps location only while a session is running, flags a far one, and erases old ones", async () => {
    const d = home();
    const at = { latitude: d.latitude, longitude: d.longitude, accuracyM: 10 };
    const spot = (address: string) =>
      inA((tx) =>
        tx.one<{ latitude: number | null; far: boolean }>(
          `SELECT v.latitude, v.far FROM canvass_visits v JOIN canvass_doors d ON d.id = v.door_id
            WHERE d.address = $1 ORDER BY v.received_at DESC, v.happened_at DESC LIMIT 1`,
          [address],
        ),
      );
    await save([visit("not_home", d, { position: at, happenedAt: new Date().toISOString() })]);
    expect(await spot(d.address)).toEqual({ latitude: null, far: false });
    expect((await inA((tx) => changeSession(tx, rep, "start"))).ok).toBe(true);
    const far = home();
    await save([
      visit("not_home", far, {
        position: { ...at, latitude: far.latitude + 0.01 },
        happenedAt: new Date().toISOString(),
      }),
    ]);
    expect(await spot(far.address)).toMatchObject({ far: true });
    const poor = home();
    await save([
      visit("not_home", poor, {
        position: { latitude: poor.latitude + 0.002, longitude: poor.longitude, accuracyM: 500 },
        happenedAt: new Date().toISOString(),
      }),
    ]);
    // A phone that isn't sure where it is never makes a rep look bad.
    expect(await spot(poor.address)).toMatchObject({ far: false });
    await inA((tx) => changeSession(tx, rep, "pause"));
    const paused = home();
    await new Promise((r) => setTimeout(r, 20));
    await save([visit("not_home", paused, { position: at, happenedAt: new Date().toISOString() })]);
    expect((await spot(paused.address))?.latitude).toBeNull();
    expect(await inA((tx) => changeSession(tx, rep, "end"))).toEqual({ ok: true, session: null });
    await db.platform((tx) => tx.query("UPDATE canvass_visits SET happened_at = now() - interval '91 days' WHERE far"));
    expect(await sweepCanvassLocations(db)).toBe(1);
    expect(await spot(far.address)).toMatchObject({ latitude: null });
  });
});

describe("territories", () => {
  const box = (s: number) => [
    [LON - s, LAT - s],
    [LON + s, LAT - s],
    [LON + s, LAT + s],
    [LON - s, LAT + s],
  ];
  it("saves an area with its people, warns about overlap, and counts what's inside", async () => {
    const one = await inA((tx) =>
      saveTerritory(tx, { name: "Oak Ridge", ring: box(0.03), people: [rep], knownDoors: 400 }, a.ownerId),
    );
    expect(one).toMatchObject({ ok: true, overlaps: [] });
    const two = await inA((tx) =>
      saveTerritory(tx, { name: "Next door", ring: box(0.01), people: [], knownDoors: null }, a.ownerId),
    );
    expect(two).toMatchObject({ ok: true, overlaps: ["Oak Ridge"] });
    const list = await inA((tx) => listTerritories(tx));
    expect(list.find((t) => t.name === "Oak Ridge")?.people).toEqual([{ id: rep, name: "Rae Rep" }]);
    const n = await inA((tx) => territoryNumbers(tx, list));
    expect(n.find((t) => t.id === (one.ok ? one.id : ""))?.doors).toBeGreaterThan(5);
  });
  it("refuses crossed lines, huge areas and people from another company", async () => {
    const tryIt = (ring: unknown, people: string[] = []) =>
      inA((tx) => saveTerritory(tx, { name: "X", ring, people, knownDoors: null }, a.ownerId));
    expect(await tryIt([box(0.01)[0], box(0.01)[2], box(0.01)[1], box(0.01)[3]])).toMatchObject({ ok: false });
    expect(await tryIt(box(2))).toMatchObject({ ok: false });
    expect(await tryIt([[1, 2]])).toMatchObject({ ok: false });
    expect(await tryIt(box(0.01), [b.ownerId])).toMatchObject({ ok: false });
  });
});

describe("follow-ups", () => {
  it("lists doors to go back to, and drops one once someone has been back", async () => {
    const d = home();
    await save([visit("return_later", d, { followUpOn: "2027-01-05", note: "After 5pm", happenedAt: ago(50) })]);
    const mine = await inA((tx) => followUps(tx, rep));
    expect(mine.find((f) => f.address === d.address)).toMatchObject({ on: "2027-01-05", note: "After 5pm" });
    expect((await inA((tx) => followUps(tx, a.ownerId))).some((f) => f.address === d.address)).toBe(false);
    await save([visit("not_interested", d)]);
    expect((await inA((tx) => followUps(tx, rep))).some((f) => f.address === d.address)).toBe(false);
  });
});

describe("company walls", () => {
  it("another company sees none of it, can't touch it, and outsiders can't record", async () => {
    const theirs = await db.withTenant(b.tenantId, async (tx) => ({
      doors: (await doorsInView(tx, HERE, { userId: b.ownerId, canSeeAll: true })).doors,
      areas: await listTerritories(tx),
      jobs: await jobsInZips(tx, ["37122"], { userId: b.ownerId, canSeeAll: true }),
      numbers: await canvassNumbers(tx, { from: "2020-01-01", to: "2030-01-01" }),
    }));
    expect(theirs).toEqual({ doors: [], areas: [], jobs: [], numbers: [] });
    const door = (await inA((tx) => doorsInView(tx, HERE, { userId: rep, canSeeAll: false }))).doors[0]!;
    expect(await db.withTenant(b.tenantId, (tx) => doorHistory(tx, door.id))).toEqual([]);
    expect(await save([visit("not_home")], b.ownerId)).toMatchObject([{ ok: false }]);
  });
  it("visits can't be changed or erased by the app", async () => {
    await expect(inA((tx) => tx.query("UPDATE canvass_visits SET outcome = 'interested'"))).rejects.toThrow(/denied/);
    await expect(inA((tx) => tx.query("DELETE FROM canvass_visits"))).rejects.toThrow(/denied/);
  });
  it("a company can't turn features on for itself", async () => {
    await expect(
      inA((tx) =>
        tx.query("INSERT INTO tenant_features (tenant_id, feature) VALUES ($1, 'prime_canvas')", [a.tenantId]),
      ),
    ).rejects.toThrow(/denied|policy/);
    expect(await setFeature(db, { tenantId: a.tenantId, feature: "prime_canvas", on: true }, a.ownerId)).toBeNull();
    expect((await featuresByCompany(db))[a.tenantId]).toEqual(["prime_canvas"]);
    expect(await setFeature(db, { tenantId: a.tenantId, feature: "prime_canvas", on: false }, a.ownerId)).toBeNull();
    expect((await featuresByCompany(db))[a.tenantId]).toBeUndefined();
  });
});
