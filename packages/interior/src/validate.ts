import {
  DRYWALL_SCOPES,
  FLOORING_TYPES,
  ROOM_TYPES,
  type DrywallScope,
  type FlooringType,
  type Opening,
  type RoomInput,
  type RoomType,
} from "./types.js";

export const MAX_ROOMS_PER_UPLOAD = 40;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RoomsParse = { ok: true; rooms: RoomInput[] } | { ok: false; error: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** A number within sane limits for a house; anything else is refused with a plain reason. */
function num(v: unknown, max: number): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
}

function openings(v: unknown): Opening[] | null {
  if (!Array.isArray(v) || v.length > 40) return null;
  const out: Opening[] = [];
  for (const o of v) {
    if (!isObj(o)) return null;
    const w = num(o.widthFt, 40);
    const h = num(o.heightFt, 40);
    if (w === null || h === null) return null;
    out.push({ widthFt: w, heightFt: h });
  }
  return out;
}

function pick<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : null;
}

/** Checks what the phone sent. Every field is checked; nothing unchecked is stored. */
export function parseRooms(body: unknown): RoomsParse {
  if (!isObj(body) || !Array.isArray(body.rooms)) return { ok: false, error: "Send { rooms: [...] }." };
  if (body.rooms.length === 0) return { ok: false, error: "No rooms were sent." };
  if (body.rooms.length > MAX_ROOMS_PER_UPLOAD)
    return { ok: false, error: `Send at most ${MAX_ROOMS_PER_UPLOAD} rooms at a time.` };

  const rooms: RoomInput[] = [];
  for (const [i, r] of body.rooms.entries()) {
    const where = `Room ${i + 1}`;
    if (!isObj(r) || !isObj(r.measurements) || !isObj(r.scopes)) return { ok: false, error: `${where} is incomplete.` };
    const clientId = typeof r.id === "string" ? r.id : typeof r.clientId === "string" ? r.clientId : "";
    if (!UUID.test(clientId)) return { ok: false, error: `${where} has no id.` };
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 80) : "";
    if (name.length === 0) return { ok: false, error: `${where} needs a name.` };
    const type = pick<RoomType>(r.type, ROOM_TYPES);
    if (type === null) return { ok: false, error: `${name}: unknown room type.` };

    const m = r.measurements;
    const floorSqFt = num(m.floorSqFt, 5000);
    const perimeterFt = num(m.perimeterFt, 1000);
    const ceilingHeightFt = num(m.ceilingHeightFt, 40);
    const wallGrossSqFt = num(m.wallGrossSqFt, 20000);
    const cabinetRunFt = num(m.cabinetRunFt, 200);
    const doors = openings(m.doors);
    const windows = openings(m.windows);
    const otherOpenings = openings(m.otherOpenings);
    if (
      floorSqFt === null ||
      perimeterFt === null ||
      ceilingHeightFt === null ||
      wallGrossSqFt === null ||
      cabinetRunFt === null ||
      doors === null ||
      windows === null ||
      otherOpenings === null
    ) {
      return { ok: false, error: `${name}: a measurement is missing or out of range.` };
    }

    const s = r.scopes;
    const drywall = pick<DrywallScope>(s.drywall, DRYWALL_SCOPES);
    const flooring = pick<FlooringType>(s.flooring, FLOORING_TYPES);
    const paintCoats = num(s.paintCoats, 3);
    const backsplashHeightFt = num(s.backsplashHeightFt, 10);
    const tileShowerWallSqFt = num(s.tileShowerWallSqFt, 1000);
    const replaceDoors = num(s.replaceDoors, 40);
    const flags = ["paintWalls", "paintCeiling", "paintTrim", "baseboard", "tileFloor", "tileBacksplash"] as const;
    if (
      drywall === null ||
      flooring === null ||
      paintCoats === null ||
      backsplashHeightFt === null ||
      tileShowerWallSqFt === null ||
      replaceDoors === null ||
      !flags.every((k) => typeof s[k] === "boolean")
    ) {
      return { ok: false, error: `${name}: the work chosen for this room couldn't be read.` };
    }

    rooms.push({
      clientId: clientId.toLowerCase(),
      name,
      type,
      measurements: {
        floorSqFt,
        perimeterFt,
        ceilingHeightFt,
        wallGrossSqFt,
        doors,
        windows,
        otherOpenings,
        cabinetRunFt,
        floorAreaEstimated: m.floorAreaEstimated === true,
      },
      scopes: {
        paintWalls: s.paintWalls === true,
        paintCeiling: s.paintCeiling === true,
        paintTrim: s.paintTrim === true,
        paintCoats: Math.max(1, Math.round(paintCoats)),
        drywall,
        flooring,
        baseboard: s.baseboard === true,
        tileFloor: s.tileFloor === true,
        tileBacksplash: s.tileBacksplash === true,
        backsplashHeightFt,
        tileShowerWallSqFt,
        replaceDoors: Math.round(replaceDoors),
      },
    });
  }
  return { ok: true, rooms };
}
