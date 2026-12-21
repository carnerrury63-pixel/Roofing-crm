import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import {
  addDays,
  addMeasurement,
  addRep,
  afterSold,
  blockDay,
  buildQuote,
  checkMeasurement,
  createLead,
  latestOffer,
  listOutbox,
  loadSampleCatalog,
  openDates,
  parseMeasurementForm,
  pickInstallDate,
  queueInstallDates,
  recordStageChange,
  saveCalendar,
  saveSelection,
  viewOffer,
  weekday,
  type Database,
} from "../src/index.js";

const CSV = readFileSync(path.join(import.meta.dirname, "../../../data/sample-price-list.csv"), "utf8");
// A Monday.
const TODAY = "2027-01-04";
const APP = "https://app.example";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };

async function soldJob(name: string, opts: { email?: boolean } = {}) {
  return db.withTenant(a.tenantId, async (tx) => {
    const { jobId } = await createLead(tx, {
      customer: {
        name,
        ...(opts.email === false ? {} : { email: `${name.split(" ")[0]!.toLowerCase()}@example.com` }),
      },
      property: { street: "12 Oak St", city: "Nashville", state: "TN", zip: "37201" },
      track: "retail",
    });
    const parsed = parseMeasurementForm({ squares: "28.5", pitch: "7", eave: "150", ridge: "45", valley: "24" });
    if (!parsed.ok) throw new Error("fixture");
    const id = await addMeasurement(tx, { jobId, measurement: parsed.measurement });
    await checkMeasurement(tx, { jobId, measurementId: id, actorUserId: a.ownerId });
    const q = await buildQuote(tx, { jobId, today: TODAY });
    if (!q.ok) throw new Error(q.problems.join(" "));
    await saveSelection(tx, {
      jobId,
      today: TODAY,
      selection: { optionKey: "highlander", colors: { field: "02MLHLXAWW" }, signedOn: TODAY },
    });
    let from = "lead";
    for (const to of ["needs_measurement", "measured", "presented", "sold"]) {
      await recordStageChange(tx, { jobId, from, to });
      from = to;
    }
    await afterSold(tx, { jobId, today: TODAY, appUrl: APP });
    return jobId;
  });
}

const tokenOf = (link: string | null) => link?.split("/pick/")[1] ?? "";

beforeAll(async () => {
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  await db.withTenant(a.tenantId, (tx) => loadSampleCatalog(tx, { csv: CSV, today: TODAY }));
});
afterAll(async () => drop());

describe("install calendar", () => {
  it("before it's set up, a sale waits in the outbox and says why", async () => {
    const jobId = await soldJob("Early Person");
    const msgs = await db.withTenant(a.tenantId, (tx) => listOutbox(tx, { jobId }));
    const dates = msgs.find((m) => m.kind === "homeowner_install_dates");
    expect(dates).toMatchObject({ status: "needs_setup" });
    expect(dates?.reason).toContain("install calendar");
    expect(await db.withTenant(a.tenantId, (tx) => latestOffer(tx, jobId))).toBeNull();
  });

  it("refuses settings that make no sense", async () => {
    const problems = await db.withTenant(a.tenantId, (tx) =>
      saveCalendar(tx, { workDays: [], jobsPerDay: 0, leadDays: -1 }),
    );
    expect(problems).toHaveLength(3);
  });

  it("offers the next three open work days after the lead time, skipping blocked and full days", async () => {
    await db.withTenant(a.tenantId, async (tx) => {
      expect(await saveCalendar(tx, { workDays: [1, 2, 3, 4, 5], jobsPerDay: 1, leadDays: 3 })).toEqual([]);
      // Thu Jan 7 is the first day after 3 days of lead time; block Friday.
      await blockDay(tx, "2027-01-08", "Holiday");
    });
    const dates = await db.withTenant(a.tenantId, (tx) => openDates(tx, { today: TODAY }));
    expect(dates).toEqual(["2027-01-07", "2027-01-11", "2027-01-12"]);
    expect(dates.every((d) => ![0, 6].includes(weekday(d)))).toBe(true);
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("a sale sends dates with a private link; the homeowner picks one and it lands on the job", async () => {
    const jobId = await soldJob("Pat Rivera");
    const msg = (await db.withTenant(a.tenantId, (tx) => listOutbox(tx, { jobId }))).find(
      (m) => m.kind === "homeowner_install_dates",
    );
    expect(msg).toMatchObject({ status: "ready", toAddress: "pat@example.com", channel: "email" });
    expect(msg?.body).toContain("Thu, Jan 7");
    const offer = await db.withTenant(a.tenantId, (tx) => latestOffer(tx, jobId));
    expect(msg?.body).toContain(`${APP}/pick/${offer?.token}`);
    expect(offer?.dates).toEqual(["2027-01-07", "2027-01-11", "2027-01-12"]);

    const token = offer!.token;
    const view = await db.withTenant(a.tenantId, (tx) => viewOffer(tx, token));
    expect(view).toMatchObject({ customerFirstName: "Pat", companyName: "Acme Roofing", state: "open" });
    expect(view?.dates.map((d) => d.available)).toEqual([true, true, true]);

    expect(await db.withTenant(a.tenantId, (tx) => pickInstallDate(tx, { token, day: "2027-01-09" }))).toEqual({
      ok: false,
      problem: "Pick one of the dates shown.",
    });
    expect(await db.withTenant(a.tenantId, (tx) => pickInstallDate(tx, { token, day: "2027-01-07" }))).toEqual({
      ok: true,
      day: "2027-01-07",
    });
    const job = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ d: string }>("SELECT to_char(install_date, 'YYYY-MM-DD') AS d FROM jobs WHERE id = $1", [jobId]),
    );
    expect(job?.d).toBe("2027-01-07");
    expect((await db.withTenant(a.tenantId, (tx) => pickInstallDate(tx, { token, day: "2027-01-11" }))).ok).toBe(false);
    // Another company can't see or use the link.
    expect(await db.withTenant(b.tenantId, (tx) => viewOffer(tx, token))).toBeNull();
  });

  it("a full day drops out: the next homeowner is offered later days, and can't take a day that just filled", async () => {
    const one = await soldJob("Lee Chen");
    const two = await soldJob("Dana Brooks");
    const first = await db.withTenant(a.tenantId, (tx) => latestOffer(tx, one));
    const second = await db.withTenant(a.tenantId, (tx) => latestOffer(tx, two));
    // Jan 7 is taken by Pat, so both get Jan 11 first.
    expect(first?.dates[0]).toBe("2027-01-11");
    expect(second?.dates[0]).toBe("2027-01-11");
    expect(
      (await db.withTenant(a.tenantId, (tx) => pickInstallDate(tx, { token: first!.token, day: "2027-01-11" }))).ok,
    ).toBe(true);
    expect(
      await db.withTenant(a.tenantId, (tx) => pickInstallDate(tx, { token: second!.token, day: "2027-01-11" })),
    ).toEqual({
      ok: false,
      problem: "That day just filled up. Please pick another.",
    });
    const view = await db.withTenant(a.tenantId, (tx) => viewOffer(tx, second!.token));
    expect(view?.dates.find((d) => d.day === "2027-01-11")?.available).toBe(false);
  });

  it("new dates replace the old link and the old unsent message", async () => {
    const jobId = await soldJob("Sam Ortiz", { email: false });
    const old = await db.withTenant(a.tenantId, (tx) => latestOffer(tx, jobId));
    const again = await db.withTenant(a.tenantId, (tx) => queueInstallDates(tx, { jobId, today: TODAY, appUrl: APP }));
    expect(again.ok).toBe(true);
    expect(
      await db.withTenant(a.tenantId, (tx) => pickInstallDate(tx, { token: old!.token, day: old!.dates[0]! })),
    ).toEqual({
      ok: false,
      problem: "These dates were replaced. Use the newest link we sent you.",
    });
    const msgs = (await db.withTenant(a.tenantId, (tx) => listOutbox(tx, { jobId }))).filter(
      (m) => m.kind === "homeowner_install_dates",
    );
    expect(msgs.map((m) => m.status).sort()).toEqual(["cancelled", "needs_setup"]);
    expect(msgs.find((m) => m.status === "needs_setup")?.reason).toContain("email or mobile");
    expect(tokenOf(again.link)).toBe((await db.withTenant(a.tenantId, (tx) => latestOffer(tx, jobId)))?.token);
  });

  it("expired links can't be used", async () => {
    const jobId = await soldJob("Kim Lee");
    const offer = await db.withTenant(a.tenantId, (tx) => latestOffer(tx, jobId));
    const later = new Date(Date.now() + 15 * 86_400_000);
    expect(
      await db.withTenant(a.tenantId, (tx) =>
        pickInstallDate(tx, { token: offer!.token, day: offer!.dates[0]!, now: later }),
      ),
    ).toEqual({
      ok: false,
      problem: "These dates have expired. Ask us for new ones.",
    });
  });
});

describe("supplier reps", () => {
  it("adding a rep fills in waiting PO emails; texts keep waiting for texting approval", async () => {
    const jobId = await soldJob("Rep Test");
    const supplier = await db.withTenant(a.tenantId, (tx) =>
      tx.one<{ id: string }>("SELECT id FROM suppliers LIMIT 1"),
    );
    const bad = await db.withTenant(a.tenantId, (tx) =>
      addRep(tx, { supplierId: supplier!.id, name: "", branch: "", email: "nope", phone: "12" }),
    );
    expect(bad.ok).toBe(false);
    const good = await db.withTenant(a.tenantId, (tx) =>
      addRep(tx, {
        supplierId: supplier!.id,
        name: "Jordan Rep",
        branch: "Nashville",
        email: "Jordan@Supply.example",
        phone: "615-555-0199",
      }),
    );
    expect(good.ok).toBe(true);
    const msgs = await db.withTenant(a.tenantId, (tx) => listOutbox(tx, { jobId }));
    expect(msgs.find((m) => m.kind === "supplier_po")).toMatchObject({
      status: "ready",
      toName: "Jordan Rep",
      toAddress: "jordan@supply.example",
    });
    expect(msgs.find((m) => m.kind === "supplier_rep_notice")).toMatchObject({
      status: "needs_setup",
      toAddress: "+16155550199",
      reason: "Texting isn't approved yet.",
    });
  });
});

describe("holidays", () => {
  it("knows the moving ones", async () => {
    const { usHolidays } = await import("../src/index.js");
    const h = usHolidays(2027);
    expect(h.get("2027-11-25")).toBe("Thanksgiving");
    expect(h.get("2027-05-31")).toBe("Memorial Day");
    expect(h.get("2027-09-06")).toBe("Labor Day");
  });
  it("are never offered, unless the contractor opens the day", async () => {
    const { calendarDays, OPEN_HOLIDAY } = await import("../src/index.js");
    const day = await db.withTenant(a.tenantId, (tx) => calendarDays(tx, "2027-12-24", 1));
    expect(day[0]).toMatchObject({ blocked: "Christmas Eve", open: false });
    await db.withTenant(a.tenantId, (tx) => blockDay(tx, "2027-12-24", OPEN_HOLIDAY));
    const opened = await db.withTenant(a.tenantId, (tx) => calendarDays(tx, "2027-12-24", 1));
    expect(opened[0]).toMatchObject({ blocked: null, open: true });
  });
});
