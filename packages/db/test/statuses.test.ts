import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STAGE_LABELS } from "@reroof/workflow";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  createLead,
  jobStatus,
  listPipeline,
  listStatuses,
  moveStatus,
  recordStageChange,
  retireStatus,
  saveStatus,
  setChecklistItem,
  setJobStatus,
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
      customer: { name: "Pat Rivera" },
      property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
    }),
  ));
});
afterAll(async () => drop());

describe("statuses and checklists", () => {
  it("accept every stage but Lost, and check names and lists", async () => {
    for (const stage of Object.keys(STAGE_LABELS).filter((s) => s !== "lost")) {
      const r = await db.withTenant(a.tenantId, (tx) =>
        saveStatus(tx, { label: `Check ${stage}`, stage, checklist: "" }),
      );
      expect(r.ok).toBe(true);
    }
    const bad = await db.withTenant(a.tenantId, (tx) => saveStatus(tx, { label: " ", stage: "lost", checklist: "" }));
    expect(bad).toEqual({
      ok: false,
      problems: ["Give the status a name.", "Pick which stage it belongs under."],
    });
    const dupe = await db.withTenant(a.tenantId, (tx) =>
      saveStatus(tx, { label: "check LEAD", stage: "lead", checklist: "" }),
    );
    expect(dupe).toEqual({ ok: false, problems: ["You already have a status with that name."] });
    for (const s of await db.withTenant(a.tenantId, (tx) => listStatuses(tx))) {
      await db.withTenant(a.tenantId, (tx) => retireStatus(tx, s.id));
    }
  });

  it("puts a status with a checklist on a job and shows progress on the pipeline", async () => {
    const hoa = await db.withTenant(a.tenantId, (tx) =>
      saveStatus(tx, {
        label: "Waiting on HOA",
        stage: "lead",
        checklist: "HOA form sent\n\nHOA approved\nHOA form sent",
      }),
    );
    const call = await db.withTenant(a.tenantId, (tx) =>
      saveStatus(tx, { label: "Call back", stage: "lead", checklist: "" }),
    );
    if (!hoa.ok || !call.ok) throw new Error("save failed");
    await db.withTenant(a.tenantId, (tx) => moveStatus(tx, call.id, "up"));
    expect((await db.withTenant(a.tenantId, (tx) => listStatuses(tx))).map((s) => s.label)).toEqual([
      "Call back",
      "Waiting on HOA",
    ]);

    expect(
      await db.withTenant(a.tenantId, (tx) => setChecklistItem(tx, { jobId, item: "HOA form sent", done: true })),
    ).toBe("Pick a status first.");
    expect(await db.withTenant(a.tenantId, (tx) => setJobStatus(tx, { jobId, statusId: hoa.id }))).toBeNull();
    expect(await db.withTenant(a.tenantId, (tx) => setChecklistItem(tx, { jobId, item: "Made up", done: true }))).toBe(
      "That item isn't on this checklist.",
    );
    await db.withTenant(a.tenantId, (tx) => setChecklistItem(tx, { jobId, item: "HOA form sent", done: true }));

    const view = await db.withTenant(a.tenantId, (tx) => jobStatus(tx, jobId));
    expect(view?.status?.checklist).toEqual(["HOA form sent", "HOA approved"]);
    expect(view?.done.map((d) => d.item)).toEqual(["HOA form sent"]);
    const card = (await db.withTenant(a.tenantId, (tx) => listPipeline(tx)))[0];
    expect(card).toMatchObject({ statusLabel: "Waiting on HOA", checklistDone: 1, checklistTotal: 2 });

    // Other companies can't see or use it.
    expect(await db.withTenant(b.tenantId, (tx) => listStatuses(tx))).toEqual([]);
    expect(await db.withTenant(b.tenantId, (tx) => setJobStatus(tx, { jobId, statusId: hoa.id }))).toBe(
      "That job wasn't found.",
    );
  });

  it("is cleared when the job changes stage, and a status from another stage is refused", async () => {
    const other = await db.withTenant(a.tenantId, (tx) =>
      saveStatus(tx, { label: "Waiting on report", stage: "needs_measurement", checklist: "" }),
    );
    if (!other.ok) throw new Error("save failed");
    expect(await db.withTenant(a.tenantId, (tx) => setJobStatus(tx, { jobId, statusId: other.id }))).toBe(
      "That status isn't one for this job's stage.",
    );
    await db.withTenant(a.tenantId, (tx) => recordStageChange(tx, { jobId, from: "lead", to: "needs_measurement" }));
    const view = await db.withTenant(a.tenantId, (tx) => jobStatus(tx, jobId));
    expect(view?.status).toBeNull();
    expect(view?.choices.map((c) => c.label)).toEqual(["Waiting on report"]);
  });
});
