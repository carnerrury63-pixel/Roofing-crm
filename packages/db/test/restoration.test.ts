import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase, twoTenants } from "../../../test-support/db.js";
import { estimateRooms, insuranceTotals, PLACEHOLDER_PRICE_BOOK } from "@reroof/interior";
import {
  addWorkDays,
  createLead,
  enableDivision,
  getAccess,
  getEstimateSettings,
  getMitigation,
  getRestorationPriceBook,
  listWorkDays,
  queueTomorrowTexts,
  saveAccess,
  saveMitigation,
  saveRestorationPrices,
  saveWorkAuthorization,
  setWorkDayStatus,
  workDaysBetween,
  type Database,
} from "../src/index.js";

let db: Database;
let drop: () => Promise<void>;
let a: { tenantId: string; ownerId: string };
let b: { tenantId: string; ownerId: string };
let job: string;
let roofJob: string;
const rest = { division: "restoration" as const };
const TODAY = "2026-12-21"; // a Monday
const inRest = <T>(
  fn: Parameters<Database["withTenant"]>[1] extends (tx: infer X) => Promise<unknown> ? (tx: X) => Promise<T> : never,
) => db.withTenant(a.tenantId, fn, rest);

beforeAll(async () => {
  process.env.RESTORATION_ENABLED = "on";
  ({ db, drop } = await freshDatabase());
  ({ a, b } = await twoTenants(db));
  await enableDivision(db, { tenantId: a.tenantId, division: "restoration" });
  job = (
    await inRest((tx) =>
      createLead(tx, {
        customer: { name: "Wendy Waters", phone: "+16155550199" },
        property: { street: "12 Creek Rd", city: "Franklin", state: "TN", zip: "37064" },
        track: "insurance",
      }),
    )
  ).jobId;
  roofJob = (
    await db.withTenant(a.tenantId, (tx) =>
      createLead(tx, {
        customer: { name: "Roof Only" },
        property: { street: "1 Roof Way", city: "Franklin", state: "TN", zip: "37064" },
        track: "insurance",
      }),
    )
  ).jobId;
});

afterAll(async () => {
  delete process.env.RESTORATION_ENABLED;
  await drop();
});

describe("mitigation", () => {
  it("saves who did the dry-out and checks the dates", async () => {
    expect(
      await inRest((tx) =>
        saveMitigation(tx, job, { company: "DryFast", startedOn: "2026-12-10", dryOn: "2026-12-08" }, { today: TODAY }),
      ),
    ).toEqual(["The dry date can't be before mitigation started."]);
    expect(
      await inRest((tx) => saveMitigation(tx, job, { company: "DryFast", email: "nope" }, { today: TODAY })),
    ).toEqual(["Check the mitigation company's email address."]);
    expect(
      await inRest((tx) =>
        saveMitigation(
          tx,
          job,
          {
            company: "DryFast Water",
            contactName: "Dan",
            email: "dan@dryfast.example",
            startedOn: "2026-12-10",
            dryOn: "2026-12-14",
          },
          { today: TODAY },
        ),
      ),
    ).toEqual([]);
    expect(await inRest((tx) => getMitigation(tx, job))).toMatchObject({
      company: "DryFast Water",
      dryOn: "2026-12-14",
    });
  });

  it("can't be saved from Roofing", async () => {
    await expect(
      db.withTenant(a.tenantId, (tx) => saveMitigation(tx, roofJob, { company: "X" }, { today: TODAY })),
    ).rejects.toThrow(/only for Restoration/);
  });
});

describe("access", () => {
  it("saves access notes and never logs the lockbox code", async () => {
    await inRest((tx) => saveAccess(tx, job, { occupied: "yes", lockbox: "4471", pets: "Dog in back yard" }, {}));
    expect(await inRest((tx) => getAccess(tx, job))).toMatchObject({ occupied: true, lockbox: "4471" });
    const logged = await db.platform((tx) =>
      tx.query<{ data: unknown }>("SELECT data FROM audit_log WHERE action = 'access.saved'"),
    );
    expect(JSON.stringify(logged)).not.toContain("4471");
  });
});

describe("work schedule", () => {
  it("adds several weekdays in a row for one trade, skipping the weekend and Christmas", async () => {
    // Thursday Dec 24 for 3 days → Thu 24, (Christmas and the weekend skipped) Mon 28, Tue 29
    const problems = await inRest((tx) =>
      addWorkDays(
        tx,
        job,
        { day: "2026-12-24", days: "3", trade: "drywall", arriveFrom: "08:00", arriveTo: "09:30" },
        { today: TODAY },
      ),
    );
    expect(problems).toEqual([]);
    const days = await inRest((tx) => listWorkDays(tx, job));
    expect(days.map((d) => d.day)).toEqual(["2026-12-24", "2026-12-28", "2026-12-29"]);
    expect(days[0]).toMatchObject({ trade: "drywall", arriveFrom: "08:00", arriveTo: "09:30" });
  });

  it("refuses past days, bad windows and unknown trades", async () => {
    const problems = await inRest((tx) =>
      addWorkDays(
        tx,
        job,
        { day: "2026-12-01", days: "1", trade: "roofing", arriveFrom: "10:00", arriveTo: "09:00" },
        { today: TODAY },
      ),
    );
    expect(problems).toEqual([
      "The first day can't be in the past.",
      "Pick the trade.",
      "The arrival window should be like 8:00 to 10:00.",
    ]);
  });

  it("shows on the calendar with the homeowner, and can be marked done or removed", async () => {
    const week = await inRest((tx) => workDaysBetween(tx, "2026-12-21", "2026-12-27"));
    expect(week.map((d) => d.customerName)).toEqual(["Wendy Waters"]);
    await inRest((tx) => setWorkDayStatus(tx, { jobId: job, workDayId: week[0]!.id, status: "cancelled" }));
    expect(await inRest((tx) => workDaysBetween(tx, "2026-12-21", "2026-12-27"))).toHaveLength(0);
  });
});

describe("night-before text", () => {
  it("writes one text per homeowner for tomorrow, waiting for the office's OK, and updates instead of repeating", async () => {
    await inRest((tx) =>
      addWorkDays(
        tx,
        job,
        { day: "2026-12-24", days: "1", trade: "paint", arriveFrom: "10:00", arriveTo: "12:00" },
        { today: TODAY },
      ),
    );
    expect(await inRest((tx) => queueTomorrowTexts(tx, { tomorrow: "2026-12-24" }))).toEqual({ queued: 1 });
    expect(await inRest((tx) => queueTomorrowTexts(tx, { tomorrow: "2026-12-24" }))).toEqual({ queued: 1 });
    const texts = await inRest((tx) =>
      tx.query<{ status: string; body: string; channel: string; to_address: string }>(
        "SELECT status, body, channel, to_address FROM outbox WHERE kind = 'homeowner_work_schedule' ORDER BY created_at",
      ),
    );
    expect(texts.map((t) => t.status)).toEqual(["cancelled", "waiting_approval"]);
    const text = texts[1]!;
    expect(text.channel).toBe("sms");
    expect(text.to_address).toBe("+16155550199");
    expect(text.body).toMatch(/Hi Wendy/);
    expect(text.body).toMatch(/Tomorrow, Thursday, December 24: paint\./);
    expect(text.body).toMatch(/between 10am and 12pm/);
  });
});

describe("estimate prices", () => {
  it("starts as sample prices, then uses the company's own prices, overhead, profit and tax", async () => {
    const before = await inRest((tx) => getRestorationPriceBook(tx));
    expect(before.placeholder).toBe(true);
    expect(await inRest((tx) => getEstimateSettings(tx))).toEqual({ overheadPct: 10, profitPct: 10, taxPct: 0 });

    const bad = await inRest((tx) =>
      saveRestorationPrices(
        tx,
        {
          prices: { "PAINT-WALL": { material: "abc", labor: "" } },
          overheadPct: "10",
          profitPct: "10",
          taxPct: "9.75",
        },
        {},
      ),
    );
    expect(bad).toEqual(["Wall paint: enter prices like 12.50."]);

    const prices = Object.fromEntries(
      Object.keys(PLACEHOLDER_PRICE_BOOK.items).map((sku) => [sku, { material: "2.00", labor: "3.50" }]),
    );
    expect(
      await inRest((tx) =>
        saveRestorationPrices(tx, { prices, overheadPct: "10", profitPct: "10", taxPct: "9.75" }, {}),
      ),
    ).toEqual([]);
    const book = await inRest((tx) => getRestorationPriceBook(tx));
    expect(book.placeholder).toBe(false);
    expect(book.items["DW-SHEET"]).toMatchObject({ materialCents: 200, laborCents: 350 });
    expect(await inRest((tx) => getEstimateSettings(tx))).toEqual({ overheadPct: 10, profitPct: 10, taxPct: 9.75 });

    // Another company's Restoration never sees these prices.
    await enableDivision(db, { tenantId: b.tenantId, division: "restoration" });
    const other = await db.withTenant(b.tenantId, (tx) => getRestorationPriceBook(tx), rest);
    expect(other.pricedCount).toBe(0);
  });

  it("O&P and tax add up to the cent", () => {
    const room = {
      clientId: "11111111-1111-4111-8111-111111111111",
      name: "Den",
      type: "living" as const,
      measurements: {
        floorSqFt: 200,
        perimeterFt: 58,
        ceilingHeightFt: 8,
        wallGrossSqFt: 464,
        doors: [],
        windows: [],
        otherOpenings: [],
        cabinetRunFt: 0,
        floorAreaEstimated: false,
      },
      scopes: {
        paintWalls: true,
        paintCeiling: false,
        paintTrim: false,
        paintCoats: 2,
        drywall: "walls" as const,
        flooring: "lvp" as const,
        baseboard: true,
        tileFloor: false,
        tileBacksplash: false,
        backsplashHeightFt: 1.5,
        tileShowerWallSqFt: 0,
        replaceDoors: 0,
      },
    };
    const e = estimateRooms([room], PLACEHOLDER_PRICE_BOOK);
    const t = insuranceTotals(e, { overheadPct: 10, profitPct: 10, taxPct: 9.75 });
    expect(t.lineTotalCents + t.taxCents + t.overheadCents + t.profitCents).toBe(t.totalCents);
    expect(t.taxCents).toBe(Math.round(e.materialCents * 0.0975));
    expect(t.overheadCents).toBe(Math.round((e.totalCents + t.taxCents) * 0.1));
  });
});

describe("work authorization", () => {
  it("records the signed date and contract price, and checks them", async () => {
    expect(
      await inRest((tx) => saveWorkAuthorization(tx, job, { signedOn: "2027-01-05", price: "abc" }, { today: TODAY })),
    ).toEqual(["The signed date can't be in the future.", "Enter the contract price like 18,450.00."]);
    expect(
      await inRest((tx) =>
        saveWorkAuthorization(tx, job, { signedOn: "2026-12-20", price: "18,450.00" }, { today: TODAY }),
      ),
    ).toEqual([]);
    const row = await inRest((tx) =>
      tx.one<{ signed: string; base: number; price: number }>(
        "SELECT contract_signed_on::text AS signed, base_price_cents AS base, price_cents AS price FROM jobs WHERE id = $1",
        [job],
      ),
    );
    expect(row).toEqual({ signed: "2026-12-20", base: 1845000, price: 1845000 });
  });
});
