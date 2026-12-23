// Appointments: each person's calendar and each job's list, kept apart between companies.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  createLead,
  listAppointments,
  saveAppointment,
  setAppointmentStatus,
  type AppointmentInput,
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
      customer: { name: "Dana Appointment", phone: "+16155550199" },
      property: { street: "9 Elm St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
      salesRepId: a.ownerId,
    }),
  ));
});
afterAll(async () => drop());

const base = (): AppointmentInput => ({
  jobId,
  userId: a.ownerId,
  kind: "inspection",
  date: "2027-04-06",
  start: "14:00",
  minutes: 60,
});
const save = (input: AppointmentInput, tenant = a.tenantId, actor = a.ownerId) =>
  db.withTenant(tenant, (tx) => saveAppointment(tx, input, actor));

describe("appointments", () => {
  it("books on the job, fills the address, and shows on the person's calendar in company time", async () => {
    const r = await save(base());
    expect(r.ok).toBe(true);
    const list = await db.withTenant(a.tenantId, (tx) =>
      listAppointments(tx, { from: "2027-04-06", to: "2027-04-06" }),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      date: "2027-04-06",
      start: "14:00",
      end: "15:00",
      minutes: 60,
      location: "9 Elm St, Nashville",
      customerName: "Dana Appointment",
      kind: "inspection",
      status: "scheduled",
    });
    const onJob = await db.withTenant(a.tenantId, (tx) => listAppointments(tx, { jobId }));
    expect(onJob).toHaveLength(1);
  });

  it("refuses a double booking unless told to book anyway, and checks the basics", async () => {
    const clash = await save({ ...base(), start: "14:30" });
    expect(clash.ok).toBe(false);
    expect(!clash.ok && clash.problems[0]).toMatch(/already has Dana Appointment from 2:00 pm to 3:00 pm/);
    expect((await save({ ...base(), start: "15:00" })).ok).toBe(true); // right after is fine
    expect((await save({ ...base(), start: "14:30", allowOverlap: true })).ok).toBe(true);
    const bad = await save({ ...base(), kind: "party", date: "tomorrow", start: "25:00", minutes: 5 });
    expect(!bad.ok && bad.problems).toHaveLength(4);
    const noName = await save({ ...base(), jobId: null, start: "08:00" });
    expect(!noName.ok && noName.problems[0]).toMatch(/give the appointment a name/);
    expect((await save({ ...base(), jobId: null, title: "Team meeting", start: "08:00" })).ok).toBe(true);
  });

  it("marks done, no-show or cancelled; cancelled ones leave the calendar and free the time", async () => {
    const list = await db.withTenant(a.tenantId, (tx) =>
      listAppointments(tx, { from: "2027-04-06", to: "2027-04-06" }),
    );
    const first = list.find((x) => x.start === "14:00");
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        setAppointmentStatus(tx, { id: first?.id ?? "", status: "cancelled" }, a.ownerId),
      ),
    ).toBeNull();
    const after = await db.withTenant(a.tenantId, (tx) =>
      listAppointments(tx, { from: "2027-04-06", to: "2027-04-06" }),
    );
    expect(after.some((x) => x.id === first?.id)).toBe(false);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        setAppointmentStatus(tx, { id: first?.id ?? "", status: "lunch" }, a.ownerId),
      ),
    ).toBe("Pick a status.");
  });

  it("keeps companies apart", async () => {
    expect(await db.withTenant(b.tenantId, (tx) => listAppointments(tx, {}))).toHaveLength(0);
    const cross = await save({ ...base(), userId: b.ownerId }, a.tenantId);
    expect(!cross.ok && cross.problems[0]).toMatch(/can't take appointments/);
    const otherJob = await save({ ...base(), userId: b.ownerId }, b.tenantId, b.ownerId);
    expect(!otherJob.ok && otherJob.problems[0]).toMatch(/job wasn't found/);
    const list = await db.withTenant(a.tenantId, (tx) => listAppointments(tx, {}));
    const id = list[0]?.id ?? "";
    expect(await db.withTenant(b.tenantId, (tx) => setAppointmentStatus(tx, { id, status: "done" }, b.ownerId))).toBe(
      "That appointment wasn't found.",
    );
  });
});
