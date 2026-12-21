import type { Trade } from "./types.js";

// PLACEHOLDER PRICE BOOK
// Quantities from the scan are real. These prices are stand-ins (one dollar per unit) so the
// estimate can run end to end. Every estimate made with this book says so in its warnings.
// Replace with the company's own Restoration price book before quoting a homeowner.

export type PriceItem = {
  sku: string;
  trade: Trade;
  description: string;
  unit: string;
  materialCents: number;
  laborCents: number;
};

export type TakeoffFactors = {
  paintCoverageSqFtPerGal: number;
  drywallSheetSqFt: number;
  drywallWastePct: number;
  sheetsPerMudBox: number;
  flooringWastePct: number;
  trimWastePct: number;
  trimStickLf: number;
  tileWastePct: number;
  thinsetSqFtPerBag: number;
  groutSqFtPerBag: number;
  backerSheetSqFt: number;
  doorCasingLfPerSide: number;
};

export type PriceBook = {
  placeholder: boolean;
  markupPct: number;
  factors: TakeoffFactors;
  items: Record<string, PriceItem>;
};

const item = (
  sku: string,
  trade: Trade,
  description: string,
  unit: string,
  material: number,
  labor: number,
): PriceItem => ({
  sku,
  trade,
  description,
  unit,
  materialCents: material,
  laborCents: labor,
});

export const PLACEHOLDER_PRICE_BOOK: PriceBook = {
  placeholder: true,
  markupPct: 0,
  factors: {
    paintCoverageSqFtPerGal: 350,
    drywallSheetSqFt: 32,
    drywallWastePct: 10,
    sheetsPerMudBox: 8,
    flooringWastePct: 10,
    trimWastePct: 10,
    trimStickLf: 16,
    tileWastePct: 15,
    thinsetSqFtPerBag: 50,
    groutSqFtPerBag: 100,
    backerSheetSqFt: 15,
    doorCasingLfPerSide: 17,
  },
  items: Object.fromEntries(
    [
      item("PAINT-WALL", "paint", "Wall paint", "gal", 100, 100),
      item("PAINT-CEIL", "paint", "Ceiling paint", "gal", 100, 100),
      item("PAINT-TRIM", "paint", "Trim and door paint", "lf", 100, 100),
      item("PAINT-LABOR", "paint", "Paint labor, walls and ceilings", "sq ft", 0, 100),
      item("DW-SHEET", "drywall", "Drywall sheet 4x8", "sheet", 100, 100),
      item("DW-MUD", "drywall", "Joint compound and tape", "box", 100, 0),
      item("FL-LVP", "flooring", "LVP flooring", "sq ft", 100, 100),
      item("FL-LAMINATE", "flooring", "Laminate flooring", "sq ft", 100, 100),
      item("FL-CARPET", "flooring", "Carpet and pad", "sq ft", 100, 100),
      item("FL-HARDWOOD", "flooring", "Hardwood flooring", "sq ft", 100, 100),
      item("FL-UNDERLAY", "flooring", "Underlayment", "sq ft", 100, 0),
      item("FL-TRANSITION", "flooring", "Transition strip", "each", 100, 100),
      item("TRIM-BASE", "trim", "Baseboard", "lf", 100, 100),
      item("TILE-FLOOR", "tile", "Floor tile", "sq ft", 100, 100),
      item("TILE-BACKSPLASH", "tile", "Backsplash tile", "sq ft", 100, 100),
      item("TILE-SHOWER", "tile", "Shower wall tile", "sq ft", 100, 100),
      item("TILE-THINSET", "tile", "Thinset", "bag", 100, 0),
      item("TILE-GROUT", "tile", "Grout", "bag", 100, 0),
      item("TILE-BACKER", "tile", "Cement backer board", "sheet", 100, 100),
      item("DOOR-PREHUNG", "doors", "Interior prehung door", "each", 100, 100),
      item("DOOR-HARDWARE", "doors", "Door hardware set", "each", 100, 0),
      item("DOOR-CASING", "doors", "Door casing", "lf", 100, 0),
    ].map((i) => [i.sku, i]),
  ),
};
