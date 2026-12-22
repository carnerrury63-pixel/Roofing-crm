// Each company's own inspection and install checklists.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  createLead,
  DEFAULT_CHECKLISTS,
  getChecklists,
  installProgress,
  jobChecklist,
  saveChecklist,
  setCrewStep,
  tickChecklist,
  type Database,
} from "../src/index.js";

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
      customer: { name: "Check Test" },
      property: { street: "5 Pine St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
      salesRepId: a.ownerId,
    }),
  ));
});
afterAll(async () => drop());

describe("company checklists", () => {
  it("start with sensible inspection and install items", async () => {
    const lists = await db.withTenant(a.tenantId, (tx) => getChecklists(tx));
    expect(lists.install.map((i) => i.id)).toEqual([
      "tear_off",
      "dry_in",
      "shingles",
      "flashing",
      "cleanup",
      "final_walk",
    ]);
    expect(lists.inspection.length).toBe(DEFAULT_CHECKLISTS.inspection.length);
  });

  it("tick and untick on a job, and keep ticks through a rewrite that keeps the wording", async () => {
    const tick = (item: string, done = true) =>
      db.withTenant(a.tenantId, (tx) =>
        tickChecklist(tx, { jobId, kind: "inspection", itemId: item, done, userId: a.ownerId }),
      );
    expect(await tick("decking")).toBeNull();
    expect(await tick("decking")).toBeNull(); // twice is still one tick
    expect(await tick("nope_123")).toMatch(/isn't on the checklist/);
    // The owner rewrites the list: keeps "Soft spots or bad decking", drops gutters, adds one.
    const lines = [
      "1. Soft spots or bad decking",
      "- Skylights",
      "Photo of the front of the house",
      "photo of the front of the house", // duplicate, dropped
      "",
    ];
    expect(
      await db.withTenant(a.tenantId, (tx) => saveChecklist(tx, { kind: "inspection", lines, actorUserId: a.ownerId })),
    ).toBeNull();
    const list = await db.withTenant(a.tenantId, (tx) => jobChecklist(tx, jobId, "inspection"));
    expect(list.map((l) => [l.label, l.done])).toEqual([
      ["Soft spots or bad decking", true],
      ["Skylights", false],
      ["Photo of the front of the house", false],
    ]);
    // Untick.
    expect(await tick("decking", false)).toBeNull();
    expect((await db.withTenant(a.tenantId, (tx) => jobChecklist(tx, jobId, "inspection")))[0]?.done).toBe(false);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        saveChecklist(tx, { kind: "inspection", lines: ["", " "], actorUserId: a.ownerId }),
      ),
    ).toMatch(/at least one/);
  });

  it("drive the crew's install steps and the Complete count, keeping old ticks as history", async () => {
    await db.platform((tx) =>
      tx.query("UPDATE jobs SET stage = 'scheduled', job_number = 9001 WHERE id = $1", [jobId]),
    );
    await db.withTenant(a.tenantId, (tx) =>
      setCrewStep(tx, { jobId, step: "tear_off", done: true, userId: a.ownerId }),
    );
    expect(await db.withTenant(a.tenantId, (tx) => installProgress(tx, jobId))).toEqual({ done: 1, total: 6 });
    await expect(
      db.withTenant(a.tenantId, (tx) => setCrewStep(tx, { jobId, step: "made_up", done: true, userId: a.ownerId })),
    ).rejects.toThrow(/isn't on the install checklist/);
    await db.withTenant(a.tenantId, (tx) =>
      saveChecklist(tx, {
        kind: "install",
        lines: ["Permit posted", "Dried in", "Magnet sweep"],
        actorUserId: a.ownerId,
      }),
    );
    expect(await db.withTenant(a.tenantId, (tx) => installProgress(tx, jobId))).toEqual({ done: 0, total: 3 });
    const lines = await db.withTenant(a.tenantId, (tx) => jobChecklist(tx, jobId, "install"));
    expect(lines.find((l) => l.label === "Tear-off done")).toMatchObject({ done: true, retired: true });
    expect(lines.find((l) => l.label === "Dried in")?.id).toBe("dry_in");
  });

  it("are private to each company", async () => {
    const mine = await db.withTenant(a.tenantId, (tx) => getChecklists(tx));
    const theirs = await db.withTenant(b.tenantId, (tx) => getChecklists(tx));
    expect(mine.install.map((i) => i.label)).toEqual(["Permit posted", "Dried in", "Magnet sweep"]);
    expect(theirs.install).toEqual(DEFAULT_CHECKLISTS.install);
    expect(
      await db.withTenant(b.tenantId, (tx) =>
        tickChecklist(tx, { jobId, kind: "install", itemId: "dry_in", done: true, userId: b.ownerId }),
      ),
    ).toMatch(/wasn't found/);
  });
});
