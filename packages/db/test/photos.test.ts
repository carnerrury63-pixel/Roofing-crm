import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addJobPhoto,
  coverPhotoId,
  createLead,
  deletePhoto,
  jobPhoto,
  listJobPhotos,
  recentPhotos,
  setCoverPhoto,
  updatePhoto,
  type Database,
} from "../src/index.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let jobId: string;

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  ({ jobId } = await db.withTenant(a.tenantId, (tx) =>
    createLead(tx, {
      customer: { name: "Pat Rivera" },
      property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
    }),
  ));
});
afterAll(async () => drop());

describe("FieldCam", () => {
  it("stores photos with a tag and preview, and serves the preview when asked", async () => {
    const add = (tag: "front" | "damage", thumb: Uint8Array | null) =>
      db.withTenant(a.tenantId, (tx) =>
        addJobPhoto(tx, { jobId, step: null, caption: "", bytes: PNG, thumb, tag, userId: a.ownerId }),
      );
    expect(await add("damage", JPEG)).toBeNull();
    // A preview that isn't a JPEG is dropped, not trusted.
    expect(await add("damage", PNG)).toBeNull();
    const photos = await db.withTenant(a.tenantId, (tx) => listJobPhotos(tx, jobId));
    expect(photos).toHaveLength(2);
    const [newest, oldest] = photos;
    const thumbOf = (id: string) => db.withTenant(a.tenantId, (tx) => jobPhoto(tx, id, "thumb"));
    expect((await thumbOf(oldest?.id ?? ""))?.type).toBe("image/jpeg");
    expect((await thumbOf(newest?.id ?? ""))?.type).toBe("image/png");
    expect(await db.withTenant(b.tenantId, (tx) => jobPhoto(tx, oldest?.id ?? "", "thumb"))).toBeNull();
  });

  it("picks the front-of-house photo for the presentation", async () => {
    expect(await db.withTenant(a.tenantId, (tx) => coverPhotoId(tx, jobId))).toBeNull();
    const [first, second] = await db.withTenant(a.tenantId, (tx) => listJobPhotos(tx, jobId));
    await db.withTenant(a.tenantId, (tx) =>
      updatePhoto(tx, { id: first?.id ?? "", tag: "front", caption: "Street view" }),
    );
    expect(await db.withTenant(a.tenantId, (tx) => coverPhotoId(tx, jobId))).toBe(first?.id);
    await db.withTenant(a.tenantId, (tx) => setCoverPhoto(tx, second?.id ?? ""));
    expect(await db.withTenant(a.tenantId, (tx) => coverPhotoId(tx, jobId))).toBe(second?.id);
    const after = await db.withTenant(a.tenantId, (tx) => listJobPhotos(tx, jobId));
    expect(after.filter((p) => p.isCover).map((p) => p.id)).toEqual([second?.id]);
  });

  it("shows a feed across jobs, filtered by tag, and only to its own company", async () => {
    const feed = await db.withTenant(a.tenantId, (tx) => recentPhotos(tx));
    expect(feed).toHaveLength(2);
    expect(feed[0]).toMatchObject({ customerName: "Pat Rivera", street: "12 Oak St" });
    expect(await db.withTenant(a.tenantId, (tx) => recentPhotos(tx, { tag: "after" }))).toEqual([]);
    expect(await db.withTenant(a.tenantId, (tx) => recentPhotos(tx, { search: "oak" }))).toHaveLength(2);
    expect(await db.withTenant(b.tenantId, (tx) => recentPhotos(tx))).toEqual([]);
  });

  it("deletes for good, with a history note", async () => {
    const [p] = await db.withTenant(a.tenantId, (tx) => listJobPhotos(tx, jobId));
    expect(await db.withTenant(b.tenantId, (tx) => deletePhoto(tx, p?.id ?? "", b.ownerId))).toBeNull();
    expect(await db.withTenant(a.tenantId, (tx) => deletePhoto(tx, p?.id ?? "", a.ownerId))).toBe(jobId);
    expect(await db.withTenant(a.tenantId, (tx) => listJobPhotos(tx, jobId))).toHaveLength(1);
  });
});
