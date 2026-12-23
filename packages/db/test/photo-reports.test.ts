// FieldCam markup and shared photo reports: the original is kept, shapes are checked, links expire and can be
// turned off, and nothing crosses between companies.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addJobPhoto,
  cleanMarkup,
  createLead,
  createReportLink,
  jobPhoto,
  listJobPhotos,
  listReportLinks,
  openReportLink,
  photoMarkup,
  reportPhotos,
  revokeReportLink,
  saveMarkup,
  clearMarkup,
  type Database,
  type TenantTx,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobA: string;
let jobB: string;
let photoA: string;
let photoA2: string;
let photoB: string;

const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, 1, 2, 3, 4, 5]);
const lead = (tx: TenantTx, rep: string, name: string) =>
  createLead(tx, {
    customer: { name, phone: "+16155550111" },
    property: { street: "9 Elm St", city: "Franklin", state: "TN", zip: "37064" },
    track: "insurance",
    salesRepId: rep,
  });
const inA = <T>(fn: (tx: TenantTx) => Promise<T>) => db.withTenant(a.tenantId, fn);
const shape = (over: Record<string, unknown> = {}) => ({
  kind: "circle",
  color: "#ff3b30",
  width: 0.008,
  points: [
    [0.2, 0.2],
    [0.4, 0.5],
  ],
  ...over,
});

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  jobA = (await inA((tx) => lead(tx, a.ownerId, "Ann Mark"))).jobId;
  jobB = (await db.withTenant(b.tenantId, (tx) => lead(tx, b.ownerId, "Ben Mark"))).jobId;
  await inA(async (tx) => {
    await addJobPhoto(tx, {
      jobId: jobA,
      step: null,
      caption: "Hail hits",
      bytes: jpeg(1),
      userId: a.ownerId,
      tag: "damage",
    });
    await addJobPhoto(tx, {
      jobId: jobA,
      step: null,
      caption: "Front",
      bytes: jpeg(2),
      userId: a.ownerId,
      tag: "front",
    });
  });
  await db.withTenant(b.tenantId, (tx) =>
    addJobPhoto(tx, { jobId: jobB, step: null, caption: "", bytes: jpeg(3), userId: b.ownerId }),
  );
  const list = await inA((tx) => listJobPhotos(tx, jobA));
  photoA = list.find((p) => p.tag === "damage")!.id;
  photoA2 = list.find((p) => p.tag === "front")!.id;
  photoB = (await db.withTenant(b.tenantId, (tx) => listJobPhotos(tx, jobB)))[0]!.id;
});
afterAll(async () => drop());

describe("checking shapes", () => {
  it("accepts every tool, rounded", () => {
    const m = cleanMarkup({
      shapes: [
        shape(),
        shape({ kind: "box" }),
        shape({ kind: "arrow" }),
        shape({ kind: "line" }),
        shape({
          kind: "pen",
          points: [
            [0.1, 0.1],
            [0.123456789, 0.2],
            [0.3, 0.3],
          ],
        }),
        shape({ kind: "text", points: [[0.5, 0.5]], text: "  Soft   decking ", size: 0.05 }),
      ],
    });
    expect(m?.shapes).toHaveLength(6);
    expect(m?.shapes[4]?.points[1]?.[0]).toBe(0.1235);
    expect(m?.shapes[5]?.text).toBe("Soft decking");
  });
  it("refuses anything odd", () => {
    expect(cleanMarkup(null)).toBeNull();
    expect(cleanMarkup({ shapes: [shape({ kind: "star" })] })).toBeNull();
    expect(cleanMarkup({ shapes: [shape({ color: "#123456" })] })).toBeNull();
    expect(cleanMarkup({ shapes: [shape({ width: 5 })] })).toBeNull();
    expect(cleanMarkup({ shapes: [shape({ points: [[0.1, 0.1]] })] })).toBeNull();
    expect(
      cleanMarkup({
        shapes: [
          shape({
            points: [
              [0.1, 0.1],
              [9, 9],
            ],
          }),
        ],
      }),
    ).toBeNull();
    expect(cleanMarkup({ shapes: [shape({ kind: "text", points: [[0.5, 0.5]], text: "", size: 0.05 })] })).toBeNull();
    expect(cleanMarkup({ shapes: Array.from({ length: 201 }, () => shape()) })).toBeNull();
  });
});

describe("marking up", () => {
  it("saves a marked copy and keeps the original", async () => {
    const problem = await inA((tx) =>
      saveMarkup(tx, {
        photoId: photoA,
        jobId: jobA,
        bytes: jpeg(9),
        thumb: jpeg(8),
        markup: { shapes: [shape()] },
        userId: a.ownerId,
      }),
    );
    expect(problem).toBeNull();
    const shown = await inA((tx) => jobPhoto(tx, photoA));
    const original = await inA((tx) => jobPhoto(tx, photoA, "full", { original: true }));
    expect(shown?.bytes[4]).toBe(9);
    expect(original?.bytes[4]).toBe(1);
    expect((await inA((tx) => jobPhoto(tx, photoA, "thumb")))?.bytes[4]).toBe(8);
    expect((await inA((tx) => photoMarkup(tx, photoA)))?.shapes).toHaveLength(1);
    expect((await inA((tx) => listJobPhotos(tx, jobA))).find((p) => p.id === photoA)?.markedAt).not.toBeNull();
  });
  it("refuses a non-picture, a bad drawing, or another job's photo", async () => {
    const save = (bytes: Uint8Array, markup: unknown, job = jobA, photo = photoA) =>
      inA((tx) => saveMarkup(tx, { photoId: photo, jobId: job, bytes, thumb: null, markup, userId: a.ownerId }));
    expect(await save(new TextEncoder().encode("<svg/>"), { shapes: [shape()] })).toMatch(/couldn't be saved/);
    expect(await save(jpeg(1), { shapes: [shape({ kind: "bomb" })] })).toMatch(/couldn't be read/);
    expect(await save(jpeg(1), { shapes: [shape()] }, jobA, photoB)).toBe("That photo wasn't found.");
  });
  it("goes back to the original", async () => {
    expect(await inA((tx) => clearMarkup(tx, photoA, jobA, a.ownerId))).toBeNull();
    expect((await inA((tx) => jobPhoto(tx, photoA)))?.bytes[4]).toBe(1);
    expect(await inA((tx) => photoMarkup(tx, photoA))).toBeNull();
  });
});

describe("the report", () => {
  it("groups by type, uses marked copies, and can be a hand-picked set", async () => {
    await inA((tx) =>
      saveMarkup(tx, {
        photoId: photoA,
        jobId: jobA,
        bytes: jpeg(7),
        thumb: null,
        markup: { shapes: [shape()] },
        userId: a.ownerId,
      }),
    );
    const all = await inA((tx) => reportPhotos(tx, jobA));
    expect(all.map((p) => p.tag)).toEqual(["front", "damage"]);
    expect(all[1]).toMatchObject({ marked: true, caption: "Hail hits" });
    expect(all[1]!.bytes[4]).toBe(7);
    expect(await inA((tx) => reportPhotos(tx, jobA, [photoA2]))).toHaveLength(1);
    expect(await inA((tx) => reportPhotos(tx, jobA, [photoB]))).toHaveLength(0);
  });
});

describe("share links", () => {
  it("makes a link that opens without signing in, and counts openings", async () => {
    const made = await inA((tx) =>
      createReportLink(tx, { jobId: jobA, photoIds: [], title: "Hail claim", days: 7, userId: a.ownerId }),
    );
    expect("token" in made).toBe(true);
    const token = (made as { token: string }).token;
    const opened = await db.platform((tx) => openReportLink(tx, token));
    expect(opened).toMatchObject({ tenantId: a.tenantId, jobId: jobA, title: "Hail claim" });
    const links = await inA((tx) => listReportLinks(tx, jobA));
    expect(links[0]).toMatchObject({ openedCount: 1, photoCount: null });
    // Only a fingerprint is kept.
    const stored = await inA((tx) => tx.query<{ token_sha256: string }>("SELECT token_sha256 FROM photo_report_links"));
    expect(stored.some((s) => s.token_sha256 === token)).toBe(false);
  });
  it("wrong, turned-off and expired links all fail the same way", async () => {
    expect(await db.platform((tx) => openReportLink(tx, "nope"))).toBeNull();
    expect(await db.platform((tx) => openReportLink(tx, "x".repeat(32)))).toBeNull();
    const made = (await inA((tx) =>
      createReportLink(tx, { jobId: jobA, photoIds: [photoA], title: "", days: 30, userId: a.ownerId }),
    )) as { token: string; id: string };
    expect(await inA((tx) => revokeReportLink(tx, jobA, made.id, a.ownerId))).toBeNull();
    expect(await db.platform((tx) => openReportLink(tx, made.token))).toBeNull();
    const old = (await inA((tx) =>
      createReportLink(tx, { jobId: jobA, photoIds: [], title: "Old", days: 7, userId: a.ownerId }),
    )) as { token: string; id: string };
    await db.platform((tx) =>
      tx.query(
        "UPDATE photo_report_links SET created_at = now() - interval '9 days', expires_at = now() - interval '1 day' WHERE id = $1",
        [old.id],
      ),
    );
    expect(await db.platform((tx) => openReportLink(tx, old.token))).toBeNull();
  });
  it("odd day counts become 30, photos must be on the job, and a job needs photos", async () => {
    const made = (await inA((tx) =>
      createReportLink(tx, { jobId: jobA, photoIds: [], title: "x", days: 9999, userId: a.ownerId }),
    )) as { id: string };
    const row = await inA((tx) =>
      tx.one<{ d: number }>(
        "SELECT round(extract(epoch FROM expires_at - created_at) / 86400)::int AS d FROM photo_report_links WHERE id = $1",
        [made.id],
      ),
    );
    expect(row?.d).toBe(30);
    expect(
      await inA((tx) =>
        createReportLink(tx, { jobId: jobA, photoIds: [photoB], title: "x", days: 7, userId: a.ownerId }),
      ),
    ).toEqual({
      problem: "Some of those photos aren't on this job.",
    });
    const empty = (await inA((tx) => lead(tx, a.ownerId, "No Photos"))).jobId;
    expect(
      await inA((tx) => createReportLink(tx, { jobId: empty, photoIds: [], title: "x", days: 7, userId: a.ownerId })),
    ).toEqual({
      problem: "Add photos to the job first.",
    });
  });
  it("one company can't make, see or turn off another's links", async () => {
    expect(
      await inA((tx) => createReportLink(tx, { jobId: jobB, photoIds: [], title: "x", days: 7, userId: a.ownerId })),
    ).toEqual({
      problem: "That job wasn't found.",
    });
    const mine = (await db.withTenant(b.tenantId, (tx) =>
      createReportLink(tx, { jobId: jobB, photoIds: [], title: "B", days: 7, userId: b.ownerId }),
    )) as { id: string };
    expect(await inA((tx) => revokeReportLink(tx, jobB, mine.id, a.ownerId))).toBe("That link wasn't found.");
    expect(await inA((tx) => listReportLinks(tx, jobB))).toHaveLength(0);
    await expect(inA((tx) => tx.query("DELETE FROM photo_report_links"))).rejects.toThrow();
  });
});
