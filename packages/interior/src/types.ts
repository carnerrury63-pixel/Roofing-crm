// What the iPhone scanner sends for each room (mirrors ios/InteriorScan/Models.swift).

export const ROOM_TYPES = ["bedroom", "living", "kitchen", "bathroom", "hallway", "other"] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export const DRYWALL_SCOPES = ["none", "walls", "wallsAndCeiling"] as const;
export type DrywallScope = (typeof DRYWALL_SCOPES)[number];

export const FLOORING_TYPES = ["none", "lvp", "laminate", "carpet", "hardwood"] as const;
export type FlooringType = (typeof FLOORING_TYPES)[number];

export const ROOM_TYPE_LABELS: Record<RoomType, string> = {
  bedroom: "Bedroom",
  living: "Living room",
  kitchen: "Kitchen",
  bathroom: "Bathroom",
  hallway: "Hallway",
  other: "Other",
};

export type Opening = { widthFt: number; heightFt: number };

/** Measured by the scan, in feet and square feet. Every number can be corrected on the phone. */
export type RoomMeasurements = {
  floorSqFt: number;
  perimeterFt: number;
  ceilingHeightFt: number;
  wallGrossSqFt: number;
  doors: Opening[];
  windows: Opening[];
  otherOpenings: Opening[];
  cabinetRunFt: number;
  /** True when the floor shape came from the walls, not the scanner's floor outline. */
  floorAreaEstimated: boolean;
};

/** What the contractor wants priced in the room. */
export type Scopes = {
  paintWalls: boolean;
  paintCeiling: boolean;
  paintTrim: boolean;
  paintCoats: number;
  drywall: DrywallScope;
  flooring: FlooringType;
  baseboard: boolean;
  tileFloor: boolean;
  tileBacksplash: boolean;
  backsplashHeightFt: number;
  tileShowerWallSqFt: number;
  replaceDoors: number;
};

export type RoomInput = {
  /** The phone's id for the room, so sending it twice updates instead of duplicating. */
  clientId: string;
  name: string;
  type: RoomType;
  measurements: RoomMeasurements;
  scopes: Scopes;
};

export type Trade = "paint" | "drywall" | "flooring" | "trim" | "tile" | "doors";
export const TRADES: readonly Trade[] = ["paint", "drywall", "flooring", "trim", "tile", "doors"];
export const TRADE_LABELS: Record<Trade, string> = {
  paint: "Paint",
  drywall: "Drywall",
  flooring: "Flooring",
  trim: "Trim & baseboard",
  tile: "Tile",
  doors: "Doors",
};

/** A quantity of one price-book item for one room, with how it was worked out. */
export type TakeoffLine = {
  roomId: string;
  roomName: string;
  trade: Trade;
  sku: string;
  qty: number;
  basis: string;
};

export type EstimateLine = TakeoffLine & {
  description: string;
  unit: string;
  materialCents: number;
  laborCents: number;
  totalCents: number;
};

export type InteriorEstimate = {
  lines: EstimateLine[];
  materialCents: number;
  laborCents: number;
  markupCents: number;
  totalCents: number;
  byTrade: Record<Trade, number>;
  byRoom: { roomId: string; roomName: string; totalCents: number }[];
  warnings: string[];
  placeholderPricing: boolean;
};
