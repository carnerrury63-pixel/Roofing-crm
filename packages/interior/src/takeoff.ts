import type { TakeoffFactors } from "./price-book.js";
import type { Opening, RoomInput, TakeoffLine, Trade } from "./types.js";

const area = (o: Opening[]) => o.reduce((s, x) => s + x.widthFt * x.heightFt, 0);
const width = (o: Opening[]) => o.reduce((s, x) => s + x.widthFt, 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const withWaste = (n: number, pct: number) => n * (1 + pct / 100);

export type RoomTakeoff = {
  lines: TakeoffLine[];
  warnings: string[];
  netWallSqFt: number;
  baseboardLf: number;
  backsplashSqFt: number;
};

/** Turns one room's measurements and chosen work into material quantities. */
export function takeoffRoom(room: RoomInput, f: TakeoffFactors): RoomTakeoff {
  const m = room.measurements;
  const s = room.scopes;
  const lines: TakeoffLine[] = [];
  const warnings: string[] = [];
  const add = (trade: Trade, sku: string, qty: number, basis: string) => {
    if (qty > 0) lines.push({ roomId: room.clientId, roomName: room.name, trade, sku, qty: r2(qty), basis });
  };

  const openingsSqFt = area(m.doors) + area(m.windows) + area(m.otherOpenings);
  const netWallSqFt = Math.max(0, m.wallGrossSqFt - openingsSqFt);
  const baseboardLf = Math.max(0, m.perimeterFt - width(m.doors) - width(m.otherOpenings));
  const backsplashSqFt = m.cabinetRunFt * (s.backsplashHeightFt > 0 ? s.backsplashHeightFt : 1.5);
  const doorCount = m.doors.length;
  const usesFloor = s.flooring !== "none" || s.tileFloor || s.paintCeiling || s.drywall === "wallsAndCeiling";

  if (m.floorAreaEstimated && usesFloor) {
    warnings.push(`${room.name}: floor area was estimated from the walls. Check it before sending the bid.`);
  }
  if (netWallSqFt === 0 && (s.paintWalls || s.drywall !== "none")) {
    warnings.push(`${room.name}: no wall area came through from the scan.`);
  }

  // Paint
  const coats = Math.min(3, Math.max(1, Math.round(s.paintCoats || 2)));
  if (s.paintWalls) {
    add(
      "paint",
      "PAINT-WALL",
      Math.ceil((netWallSqFt * coats) / f.paintCoverageSqFtPerGal),
      `${r2(netWallSqFt)} sq ft of wall × ${coats} coats ÷ ${f.paintCoverageSqFtPerGal} sq ft per gallon`,
    );
    add("paint", "PAINT-LABOR", netWallSqFt, `${r2(netWallSqFt)} sq ft of wall`);
  }
  if (s.paintCeiling) {
    add(
      "paint",
      "PAINT-CEIL",
      Math.ceil((m.floorSqFt * coats) / f.paintCoverageSqFtPerGal),
      `${r2(m.floorSqFt)} sq ft of ceiling × ${coats} coats ÷ ${f.paintCoverageSqFtPerGal} sq ft per gallon`,
    );
    add("paint", "PAINT-LABOR", m.floorSqFt, `${r2(m.floorSqFt)} sq ft of ceiling`);
  }
  if (s.paintTrim) {
    add(
      "paint",
      "PAINT-TRIM",
      baseboardLf + doorCount * f.doorCasingLfPerSide * 2,
      `${r2(baseboardLf)} lf of base + ${doorCount} door(s) × ${f.doorCasingLfPerSide * 2} lf of casing`,
    );
  }

  // Drywall
  if (s.drywall !== "none") {
    const sqft = netWallSqFt + (s.drywall === "wallsAndCeiling" ? m.floorSqFt : 0);
    const sheets = Math.ceil(withWaste(sqft, f.drywallWastePct) / f.drywallSheetSqFt);
    add(
      "drywall",
      "DW-SHEET",
      sheets,
      `${r2(sqft)} sq ft + ${f.drywallWastePct}% waste ÷ ${f.drywallSheetSqFt} sq ft per sheet`,
    );
    add("drywall", "DW-MUD", Math.ceil(sheets / f.sheetsPerMudBox), `${sheets} sheets ÷ ${f.sheetsPerMudBox} per box`);
  }

  // Flooring
  if (s.flooring !== "none") {
    const sku = { lvp: "FL-LVP", laminate: "FL-LAMINATE", carpet: "FL-CARPET", hardwood: "FL-HARDWOOD" }[s.flooring];
    add(
      "flooring",
      sku,
      Math.ceil(withWaste(m.floorSqFt, f.flooringWastePct)),
      `${r2(m.floorSqFt)} sq ft + ${f.flooringWastePct}% waste`,
    );
    if (s.flooring !== "carpet")
      add("flooring", "FL-UNDERLAY", Math.ceil(m.floorSqFt), `${r2(m.floorSqFt)} sq ft of floor`);
    add("flooring", "FL-TRANSITION", doorCount + m.otherOpenings.length, "one per doorway or opening");
  }

  // Baseboard
  if (s.baseboard) {
    const sticks = Math.ceil(withWaste(baseboardLf, f.trimWastePct) / f.trimStickLf);
    add(
      "trim",
      "TRIM-BASE",
      sticks * f.trimStickLf,
      `${r2(baseboardLf)} lf (walls minus doorways) + ${f.trimWastePct}% waste, as ${sticks} × ${f.trimStickLf} ft pieces`,
    );
  }

  // Tile
  let tileSqFt = 0;
  let backerSqFt = 0;
  if (s.tileFloor) {
    add(
      "tile",
      "TILE-FLOOR",
      Math.ceil(withWaste(m.floorSqFt, f.tileWastePct)),
      `${r2(m.floorSqFt)} sq ft + ${f.tileWastePct}% waste`,
    );
    tileSqFt += m.floorSqFt;
    backerSqFt += m.floorSqFt;
  }
  if (s.tileBacksplash) {
    if (backsplashSqFt === 0)
      warnings.push(`${room.name}: backsplash is on but no cabinets were found. Enter the cabinet run on the phone.`);
    add(
      "tile",
      "TILE-BACKSPLASH",
      Math.ceil(withWaste(backsplashSqFt, f.tileWastePct)),
      `${r2(m.cabinetRunFt)} ft of cabinets × ${s.backsplashHeightFt} ft high + ${f.tileWastePct}% waste`,
    );
    tileSqFt += backsplashSqFt;
  }
  if (s.tileShowerWallSqFt > 0) {
    add(
      "tile",
      "TILE-SHOWER",
      Math.ceil(withWaste(s.tileShowerWallSqFt, f.tileWastePct)),
      `${r2(s.tileShowerWallSqFt)} sq ft entered + ${f.tileWastePct}% waste`,
    );
    tileSqFt += s.tileShowerWallSqFt;
    backerSqFt += s.tileShowerWallSqFt;
  }
  if (tileSqFt > 0) {
    add(
      "tile",
      "TILE-THINSET",
      Math.ceil(tileSqFt / f.thinsetSqFtPerBag),
      `${r2(tileSqFt)} sq ft ÷ ${f.thinsetSqFtPerBag} per bag`,
    );
    add(
      "tile",
      "TILE-GROUT",
      Math.ceil(tileSqFt / f.groutSqFtPerBag),
      `${r2(tileSqFt)} sq ft ÷ ${f.groutSqFtPerBag} per bag`,
    );
  }
  if (backerSqFt > 0) {
    add(
      "tile",
      "TILE-BACKER",
      Math.ceil(withWaste(backerSqFt, 10) / f.backerSheetSqFt),
      `${r2(backerSqFt)} sq ft of floor/shower + 10% ÷ ${f.backerSheetSqFt} sq ft per sheet`,
    );
  }

  // Doors
  if (s.replaceDoors > 0) {
    if (s.replaceDoors > doorCount)
      warnings.push(`${room.name}: ${s.replaceDoors} doors to replace, but the scan found ${doorCount}.`);
    add("doors", "DOOR-PREHUNG", s.replaceDoors, "doors chosen for replacement");
    add("doors", "DOOR-HARDWARE", s.replaceDoors, "one set per door");
    add(
      "doors",
      "DOOR-CASING",
      s.replaceDoors * f.doorCasingLfPerSide * 2,
      `${s.replaceDoors} door(s) × ${f.doorCasingLfPerSide} lf × 2 sides`,
    );
  }

  return {
    lines,
    warnings,
    netWallSqFt: r2(netWallSqFt),
    baseboardLf: r2(baseboardLf),
    backsplashSqFt: r2(backsplashSqFt),
  };
}
