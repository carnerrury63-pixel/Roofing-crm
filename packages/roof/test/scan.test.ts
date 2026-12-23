import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ADDRESS_LISTS,
  findRoofs,
  flightDate,
  forgetSurveys,
  heightUnit,
  locateProperty,
  measurePinned,
  mercatorScale,
  nearbyHouses,
  sameHouse,
  toMercator,
  scanProperty,
  SOURCES,
  surveyYear,
  type Fetch,
} from "../src/index.js";
import { gable, scan } from "./shapes.js";

const EPT = path.join(import.meta.dirname, "fixtures/ept");
const [LON, LAT] = [-86.7844, 36.1659];
const BASE = `${SOURCES.scans}TN_Test_2018/`;

type Options = {
  houses?: { n: number; street: string; x: number; y: number }[] | "down" | "login";
  elevation?: number;
  match?: boolean;
  covered?: boolean;
  photo?: "ok" | "down";
  fail?: number;
};

/** Stands in for the government services, serving the made-up property in test/fixtures. */
function services(o: Options = {}): { fetcher: Fetch; asked: string[] } {
  const asked: string[] = [];
  let failures = o.fail ?? 0;
  const json = (v: unknown) => new Response(JSON.stringify(v));
  const box = (w: number) => [
    [LON - w, LAT - w],
    [LON + w, LAT - w],
    [LON + w, LAT + w],
    [LON - w, LAT + w],
    [LON - w, LAT - w],
  ];
  const fetcher: Fetch = async (url) => {
    asked.push(url);
    if (url.startsWith(SOURCES.geocoder)) {
      const coordinates = { x: LON, y: LAT };
      return json({
        result: {
          addressMatches: o.match === false ? [] : [{ matchedAddress: "1 TEST ST, NASHVILLE, TN", coordinates }],
        },
      });
    }
    if (url.startsWith(ADDRESS_LISTS[0]!.url)) {
      if (o.houses === "down") return new Response("no", { status: 500 });
      if (o.houses === "login") return json({ error: { code: 499, message: "Token Required" } });
      const q = new URL(url).searchParams;
      const [x0, y0, x1, y1] = q.get("geometry")!.split(",").map(Number) as [number, number, number, number];
      const only = /Add_Number=(\d+)/.exec(q.get("where")!)?.[1];
      const [ox, oy] = toMercator({ lon: LON, lat: LAT });
      const k = mercatorScale(LAT);
      const features = (o.houses ?? [])
        .map((h) => ({ ...h, gx: ox + h.x / k.east, gy: oy + h.y / k.north }))
        .filter((h) => h.gx > x0 && h.gx < x1 && h.gy > y0 && h.gy < y1 && (!only || h.n === Number(only)))
        .map((h) => ({ attributes: { Add_Number: h.n, StNam_Full: h.street }, geometry: { x: h.gx, y: h.gy } }));
      return json({ features });
    }
    if (url.startsWith(SOURCES.elevation)) return json({ value: String(o.elevation ?? 150) });
    if (url === SOURCES.surveys) {
      const at = o.covered === false ? { type: "Polygon", coordinates: [box(0.1).map(([x, y]) => [x! + 5, y])] } : null;
      return json({
        features: [
          {
            properties: { name: "TN_Test_2018", url: `${BASE}ept.json` },
            geometry: at ?? { type: "MultiPolygon", coordinates: [[box(0.1)]] },
          },
        ],
      });
    }
    if (url.startsWith(SOURCES.photo)) {
      return o.photo === "down"
        ? new Response("no", { status: 404 })
        : new Response(new Uint8Array([0xff, 0xd8, 1, 2]));
    }
    if (url.startsWith(BASE)) {
      if (failures-- > 0) return new Response("busy", { status: 503 });
      const file = path.join(EPT, url.slice(BASE.length));
      return existsSync(file) ? new Response(readFileSync(file)) : new Response("", { status: 404 });
    }
    throw new Error(`Unexpected address: ${url}`);
  };
  return { fetcher, asked };
}

beforeEach(() => forgetSurveys());

describe("from an address to measured roofs", () => {
  it("measures the house from a scan with no building marks, heights in feet, beside trees", async () => {
    const { fetcher } = services();
    const { report, photo } = await scanProperty("1 Test St, Nashville, TN", { fetcher });
    expect(report.heightsWere).toBe("feet");
    expect(report.flownOn).toBe("2018-01-14");
    expect(report.buildings).toHaveLength(2);
    const roof = report.buildings[0]!.roof;
    const truth = gable(18, 11, 6).truth;
    expect(Math.abs(roof.areaSqFt / truth.area - 1)).toBeLessThan(0.02);
    expect(roof.facets).toHaveLength(2);
    expect(roof.mainPitch).toBe(6);
    expect(Math.abs(roof.lengthsFt.ridge / truth.ridge - 1)).toBeLessThan(0.03);
    // The slopes face the way the house was turned: 17 degrees, so 163 and 343.
    expect(roof.facets.map((f) => f.facing).sort((a, b) => a - b)).toEqual([
      expect.closeTo(163, -0.7),
      expect.closeTo(343, -0.7),
    ]);
    expect(roof.grade).toBe("review");
    expect(roof.flags.join(" ")).toContain("2018");
    expect(photo).not.toBeNull();
  });

  it("measures only the house under the pin, even when the address landed on another", async () => {
    const { fetcher } = services();
    const spot = await locateProperty("1 Test St", { fetcher });
    expect(spot.photo).not.toBeNull();
    expect(spot.mapPhoto).not.toBeNull();
    // The second roof is 32 m west and 20 m north of where the address landed.
    const { report } = await measurePinned(spot, { x: -32, y: 20 }, { fetcher });
    expect(report.buildings).toHaveLength(1);
    expect(report.buildings[0]!.roof.facets).toHaveLength(4);
    expect(Math.abs(report.buildings[0]!.roof.areaSqFt / 735 - 1)).toBeLessThan(0.04);
    await expect(measurePinned(spot, { x: 30, y: -30 }, { fetcher })).rejects.toThrow("where the pin is");
  });

  const street = "BURLAND CRESCENT";
  const houses = [
    { n: 1854, street, x: -32, y: 20 },
    { n: 1850, street, x: 6, y: -4 },
    { n: 1854, street: "OTHER ROAD", x: 8, y: 4 },
  ];
  it("starts the pin on the house itself when the address is listed, not where the street lookup guessed", async () => {
    const { fetcher } = services({ houses });
    const address = "1854 Burland Cres, Nashville, TN 37201";
    const spot = await locateProperty(address, { fetcher });
    expect(spot.exact).toBe(true);
    const { report } = await measurePinned(spot, { x: 0, y: 0 }, { fetcher, address });
    expect(report.closestAddress).toBe("1854 BURLAND CRESCENT");
    expect(report.buildings[0]!.roof.facets).toHaveLength(4);
    expect(report.buildings[0]!.roof.flags.join(" ")).not.toContain("Check the house");
  });
  it("speaks up when the pin is on a neighbor", async () => {
    const { fetcher } = services({ houses });
    const address = "1854 Burland Cres, Nashville, TN 37201";
    const spot = await locateProperty(address, { fetcher });
    const { report } = await measurePinned(spot, { x: 38, y: -24 }, { fetcher, address });
    expect(report.buildings[0]!.roof.flags[0]).toContain("1850 BURLAND CRESCENT, not the one on this job");
  });
  it("still works when the address list is down or doesn't have the house", async () => {
    for (const h of ["down", "login", []] as const) {
      const { fetcher } = services({ houses: typeof h === "string" ? h : [...h] });
      const spot = await locateProperty("1854 Burland Cres", { fetcher });
      expect(spot.exact).toBe(false);
      const { report } = await measurePinned(spot, { x: 6, y: -4 }, { fetcher, address: "1854 Burland Cres" });
      expect(report.closestAddress).toBeNull();
    }
  }, 20_000);
  it("says why house numbers are missing instead of showing none", async () => {
    const at = { lon: LON, lat: LAT };
    expect(await nearbyHouses(at, services({ houses }))).toHaveLength(3);
    expect(await nearbyHouses(at, services({ houses: [] }))).toEqual([]);
    await expect(nearbyHouses(at, services({ houses: "login" }))).rejects.toThrow("refused the request (499)");
    await expect(nearbyHouses(at, services({ houses: "down" }))).rejects.toThrow("didn't answer");
    await expect(nearbyHouses({ lon: -97.7, lat: 30.3 }, services({ houses }))).rejects.toThrow("for this state yet");
  });
  it("matches a house however its street is written", () => {
    const h = { number: "1854", street: "BURLAND CRESCENT" };
    expect(sameHouse("1854 burland cres, Brentwood", h)).toBe(true);
    expect(sameHouse("1854 Burland Crescent", h)).toBe(true);
    expect(sameHouse("1850 Burland Cres", h)).toBe(false);
    expect(sameHouse("1854 Burland Crescent, Brentwood, TN", { number: "1854", street: "BURLAND CRES" })).toBe(true);
    expect(sameHouse("1854 Main St", h)).toBe(false);
    expect(sameHouse("107 Pine Rd", { number: "107", street: "PINE HILL RD" })).toBe(false);
  });

  it("rides out a busy moment, and works without a photo", async () => {
    const { fetcher } = services({ fail: 2, photo: "down" });
    const { report, photo } = await scanProperty("1 Test St", { fetcher });
    expect(report.buildings.length).toBeGreaterThan(0);
    expect(photo).toBeNull();
  }, 20_000);

  it("says why in plain words instead of guessing", async () => {
    const run = (o: Options) => {
      forgetSurveys();
      return scanProperty("1 Test St", { fetcher: services(o).fetcher });
    };
    await expect(run({ match: false })).rejects.toThrow("address wasn't found");
    await expect(run({ covered: false })).rejects.toThrow("No free government laser scan");
    await expect(run({ elevation: 300 })).rejects.toThrow("can't be trusted");
    await expect(run({ elevation: -1_000_000 })).rejects.toThrow("no ground height");
  });
});

describe("details that would quietly ruin every measurement", () => {
  it("knows how much the map grid stretches", () => {
    // Checked against the length of a degree at 36 N: 90,164 m east, 110,959 m north.
    const s = mercatorScale(36);
    expect(s.east * 111_319.49).toBeCloseTo(90_163.8, -1);
    expect((s.north * 111_319.49) / Math.cos((36 * Math.PI) / 180)).toBeCloseTo(110_959, -2);
  });
  it("tells feet from meters, and stops when it can't", () => {
    expect(heightUnit(151, 150)).toBe("meters");
    expect(heightUnit(493, 150)).toBe("feet");
    expect(heightUnit(3, 1)).toBeNull();
    expect(heightUnit(220, 150)).toBeNull();
  });
  it("reads survey years and flight dates", () => {
    expect(surveyYear("USGS_LPC_TN_27County_blk2_2015_LAS_2017")).toBe(2015);
    expect(surveyYear("TN_Middle_B1_2018")).toBe(2018);
    expect(surveyYear("IN_Statewide_D20")).toBe(2020);
    expect(surveyYear("Unknown")).toBeNull();
    expect(flightDate([2e8, 2e8])?.toISOString().slice(0, 10)).toBe("2018-01-14");
    expect(flightDate([300_000])).toBeNull();
  });
  it("finds nothing in a bare yard", () => {
    const yard = scan({ ...gable(10, 10, 6), z: () => null }, { density: 6, deg: 0, seed: 3 });
    expect(findRoofs(yard)).toEqual([]);
  });
});
