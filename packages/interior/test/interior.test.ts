import { describe, expect, it } from "vitest";
import {
  estimateRooms,
  parseRooms,
  PLACEHOLDER_PRICE_BOOK,
  takeoffRoom,
  type RoomInput,
  type Scopes,
} from "../src/index.js";

const none: Scopes = {
  paintWalls: false,
  paintCeiling: false,
  paintTrim: false,
  paintCoats: 2,
  drywall: "none",
  flooring: "none",
  baseboard: false,
  tileFloor: false,
  tileBacksplash: false,
  backsplashHeightFt: 1.5,
  tileShowerWallSqFt: 0,
  replaceDoors: 0,
};

// 12 x 14 bedroom, 8 ft ceiling, one 3 x 6.67 door, two 3 x 5 windows
const bedroom: RoomInput = {
  clientId: "11111111-1111-4111-8111-111111111111",
  name: "Main bedroom",
  type: "bedroom",
  measurements: {
    floorSqFt: 168,
    perimeterFt: 52,
    ceilingHeightFt: 8,
    wallGrossSqFt: 416,
    doors: [{ widthFt: 3, heightFt: 6.67 }],
    windows: [
      { widthFt: 3, heightFt: 5 },
      { widthFt: 3, heightFt: 5 },
    ],
    otherOpenings: [],
    cabinetRunFt: 0,
    floorAreaEstimated: false,
  },
  scopes: {
    ...none,
    paintWalls: true,
    paintCeiling: true,
    paintTrim: true,
    drywall: "walls",
    flooring: "lvp",
    baseboard: true,
    replaceDoors: 1,
  },
};

const kitchen: RoomInput = {
  clientId: "22222222-2222-4222-8222-222222222222",
  name: "Kitchen",
  type: "kitchen",
  measurements: {
    floorSqFt: 120,
    perimeterFt: 44,
    ceilingHeightFt: 9,
    wallGrossSqFt: 396,
    doors: [],
    windows: [{ widthFt: 4, heightFt: 3 }],
    otherOpenings: [{ widthFt: 6, heightFt: 7 }],
    cabinetRunFt: 18,
    floorAreaEstimated: true,
  },
  scopes: { ...none, tileFloor: true, tileBacksplash: true },
};

const qty = (lines: { sku: string; qty: number }[], sku: string) =>
  lines.filter((l) => l.sku === sku).reduce((s, l) => s + l.qty, 0);

describe("takeoff", () => {
  it("works out a bedroom", () => {
    const t = takeoffRoom(bedroom, PLACEHOLDER_PRICE_BOOK.factors);
    expect(t.netWallSqFt).toBe(365.99); // 416 - 20.01 door - 30 windows
    expect(qty(t.lines, "PAINT-WALL")).toBe(3); // 365.99 × 2 ÷ 350
    expect(qty(t.lines, "PAINT-CEIL")).toBe(1);
    expect(qty(t.lines, "DW-SHEET")).toBe(13); // 365.99 × 1.1 ÷ 32
    expect(qty(t.lines, "DW-MUD")).toBe(2);
    expect(qty(t.lines, "FL-LVP")).toBe(185); // 168 × 1.1
    expect(qty(t.lines, "FL-TRANSITION")).toBe(1);
    expect(t.baseboardLf).toBe(49); // 52 - 3 ft door
    expect(qty(t.lines, "TRIM-BASE")).toBe(64); // 53.9 lf → 4 × 16 ft
    expect(qty(t.lines, "DOOR-PREHUNG")).toBe(1);
    expect(qty(t.lines, "DOOR-CASING")).toBe(34);
    expect(t.warnings).toEqual([]);
  });

  it("works out kitchen tile and flags an estimated floor", () => {
    const t = takeoffRoom(kitchen, PLACEHOLDER_PRICE_BOOK.factors);
    expect(t.backsplashSqFt).toBe(27);
    expect(qty(t.lines, "TILE-FLOOR")).toBe(138);
    expect(qty(t.lines, "TILE-BACKSPLASH")).toBe(32);
    expect(qty(t.lines, "TILE-THINSET")).toBe(3);
    expect(qty(t.lines, "TILE-GROUT")).toBe(2);
    expect(qty(t.lines, "TILE-BACKER")).toBe(9);
    expect(t.warnings).toHaveLength(1);
  });

  it("warns when more doors are replaced than the scan found", () => {
    const t = takeoffRoom({ ...kitchen, scopes: { ...none, replaceDoors: 2 } }, PLACEHOLDER_PRICE_BOOK.factors);
    expect(t.warnings[0]).toMatch(/2 doors to replace, but the scan found 0/);
  });
});

describe("estimate", () => {
  it("totals add up by line, trade and room, and says the prices are samples", () => {
    const e = estimateRooms([bedroom, kitchen], PLACEHOLDER_PRICE_BOOK);
    const lineSum = e.lines.reduce((s, l) => s + l.totalCents, 0);
    expect(e.totalCents).toBe(lineSum);
    expect(Object.values(e.byTrade).reduce((a, b) => a + b, 0)).toBe(e.totalCents);
    expect(e.byRoom.reduce((a, r) => a + r.totalCents, 0)).toBe(e.totalCents);
    expect(Number.isInteger(e.totalCents)).toBe(true);
    expect(e.placeholderPricing).toBe(true);
    expect(e.warnings[0]).toMatch(/Sample prices/);
  });

  it("keeps two rooms with the same name apart", () => {
    const twin = { ...bedroom, clientId: "33333333-3333-4333-8333-333333333333" };
    const e = estimateRooms([bedroom, twin], PLACEHOLDER_PRICE_BOOK);
    expect(e.byRoom).toHaveLength(2);
    expect(e.byRoom[0]?.totalCents).toBe(e.byRoom[1]?.totalCents);
  });
});

describe("what the phone sends", () => {
  const send = (rooms: unknown[]) => JSON.parse(JSON.stringify({ rooms }));
  const phoneRoom = { ...bedroom, id: bedroom.clientId.toUpperCase(), scannedAt: "2026-12-21T20:00:00Z" };

  it("accepts a room from the phone", () => {
    const r = parseRooms(send([phoneRoom]));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rooms[0]?.clientId).toBe(bedroom.clientId);
  });

  it("refuses bad or out-of-range input with a plain reason", () => {
    expect(parseRooms({})).toMatchObject({ ok: false });
    expect(parseRooms(send([]))).toMatchObject({ ok: false, error: "No rooms were sent." });
    const bad = send([phoneRoom]);
    bad.rooms[0].measurements.floorSqFt = 999999;
    expect(parseRooms(bad)).toMatchObject({ ok: false, error: expect.stringMatching(/out of range/) });
    const badType = send([phoneRoom]);
    badType.rooms[0].type = "garage";
    expect(parseRooms(badType)).toMatchObject({ ok: false, error: expect.stringMatching(/unknown room type/) });
    const badId = send([phoneRoom]);
    badId.rooms[0].id = "x";
    expect(parseRooms(badId)).toMatchObject({ ok: false, error: expect.stringMatching(/no id/) });
  });
});
