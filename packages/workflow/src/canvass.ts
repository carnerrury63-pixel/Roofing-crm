// PrimeCanvas door outcomes: one list used by the map, the rules and the reports.

export const DOOR_OUTCOMES = [
  "not_home",
  "return_later",
  "interested",
  "not_interested",
  "inspection_scheduled",
  "appointment_set",
  "do_not_knock",
  "renter_confirmed",
  "roof_recently_replaced",
  "customer_exists",
  "vacant",
  "inaccessible",
] as const;
/** What a rep can record at a door. */
export type DoorOutcome = (typeof DOOR_OUTCOMES)[number];

/** What the map shows. The extra ones only ever come from the job itself, never from a tap at the door. */
export type DoorStatus = DoorOutcome | "untouched" | "inspection_completed" | "estimate_delivered" | "contract_signed";

/** `mark` is drawn on the pin, so no status depends on color alone. */
export const DOOR_STATUS: Record<DoorStatus, { label: string; color: string; ink: string; mark: string }> = {
  untouched: { label: "Not visited", color: "#6b7280", ink: "#ffffff", mark: "" },
  not_home: { label: "Not home", color: "#facc15", ink: "#1f2937", mark: "–" },
  return_later: { label: "Return later", color: "#f97316", ink: "#1f2937", mark: "↻" },
  interested: { label: "Interested", color: "#22c55e", ink: "#052e16", mark: "★" },
  not_interested: { label: "Not interested", color: "#dc2626", ink: "#ffffff", mark: "✕" },
  inspection_scheduled: { label: "Inspection scheduled", color: "#22d3ee", ink: "#083344", mark: "I" },
  inspection_completed: { label: "Inspection done", color: "#2563eb", ink: "#ffffff", mark: "✓" },
  appointment_set: { label: "Appointment set", color: "#9333ea", ink: "#ffffff", mark: "A" },
  estimate_delivered: { label: "Estimate delivered", color: "#0d9488", ink: "#ffffff", mark: "$" },
  contract_signed: { label: "Contract signed", color: "#14532d", ink: "#ffffff", mark: "S" },
  do_not_knock: { label: "Do not knock", color: "#000000", ink: "#ffffff", mark: "⃠" },
  renter_confirmed: { label: "Renter", color: "#854d0e", ink: "#ffffff", mark: "R" },
  roof_recently_replaced: { label: "New roof already", color: "#f472b6", ink: "#1f2937", mark: "N" },
  customer_exists: { label: "Already a customer", color: "#1e3a8a", ink: "#ffffff", mark: "C" },
  vacant: { label: "Vacant", color: "#d1d5db", ink: "#1f2937", mark: "V" },
  inaccessible: { label: "Can't get to it", color: "#475569", ink: "#ffffff", mark: "!" },
};

/** Someone answered and talked. Used for the contact rate. */
export const CONVERSATIONS: readonly DoorOutcome[] = [
  "interested",
  "not_interested",
  "inspection_scheduled",
  "appointment_set",
  "renter_confirmed",
];
/** Real knocks. A vacant house, a locked gate, or a note that it's a customer isn't one. */
export const KNOCKS: readonly DoorOutcome[] = [
  ...CONVERSATIONS,
  "not_home",
  "return_later",
  "do_not_knock",
  "roof_recently_replaced",
];

export const LEFT_INFO = {
  door_hanger: "Left a door hanger",
  business_card: "Left a business card",
  company_info: "Left company information",
  nothing: "Didn't leave anything",
} as const;
export type LeftInfo = keyof typeof LEFT_INFO;

export function isDoorOutcome(v: unknown): v is DoorOutcome {
  return typeof v === "string" && (DOOR_OUTCOMES as readonly string[]).includes(v);
}
export function isLeftInfo(v: unknown): v is LeftInfo {
  return typeof v === "string" && Object.hasOwn(LEFT_INFO, v);
}

const SIGNED = [
  "sold",
  "claim_filed",
  "adjuster_meeting",
  "scope_received",
  "supplement",
  "ready",
  "scheduled",
  "in_progress",
];

/**
 * What a door with a job behind it shows. It follows the job, so "inspection done" or "contract signed"
 * can't be claimed by tapping the map. Null for a lost job: the door goes back to its own last outcome.
 */
export function jobDoorStatus(job: {
  stage: string;
  inspectionDone: boolean;
  inspectionBooked: boolean;
  visitBooked: boolean;
}): DoorStatus | null {
  if (job.stage === "lost") return null;
  if (["complete", "invoiced", "depreciation_release", "closed"].includes(job.stage)) return "customer_exists";
  if (SIGNED.includes(job.stage)) return "contract_signed";
  if (job.stage === "presented") return "estimate_delivered";
  if (job.inspectionDone) return "inspection_completed";
  if (job.inspectionBooked) return "inspection_scheduled";
  if (job.visitBooked) return "appointment_set";
  return "interested";
}

// prettier-ignore
const SHORT: Record<string, string> = {
  NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W", NORTHEAST: "NE", NORTHWEST: "NW", SOUTHEAST: "SE", SOUTHWEST: "SW",
  STREET: "ST", ROAD: "RD", AVENUE: "AVE", AV: "AVE", DRIVE: "DR", LANE: "LN", COURT: "CT", CIRCLE: "CIR",
  BOULEVARD: "BLVD", PLACE: "PL", TERRACE: "TER", TRAIL: "TRL", PARKWAY: "PKWY", PKY: "PKWY", HIGHWAY: "HWY",
  COVE: "CV", SQUARE: "SQ", POINT: "PT", CROSSING: "XING", RIDGE: "RDG", HOLLOW: "HOLW", CRESCENT: "CRES",
  CREEK: "CRK", APARTMENT: "UNIT", APT: "UNIT", SUITE: "UNIT", STE: "UNIT",
};

/** One spelling for a street address, so "123 Main Street" and "123 MAIN ST." are the same door. Units are kept. */
export function addressKey(street: string): string {
  return street
    .toUpperCase()
    .replace(/#/g, " UNIT ")
    .replace(/['’.]/g, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w) => SHORT[w] ?? w)
    .join(" ")
    .replace(/(UNIT )+/g, "UNIT ");
}

export type Ring = [number, number][];

/** Whether a spot (lon, lat) is inside a drawn area. */
export function insideRing(ring: Ring, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

type P = [number, number];
const turn = (a: P, b: P, c: P) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const crosses = (a: P, b: P, c: P, d: P) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
const sides = (r: Ring): [P, P][] => r.map((p, i) => [p, r[(i + 1) % r.length] as P]);

/** Whether an area's own lines cross each other, like a figure eight. */
export function ringCrossesItself(ring: Ring): boolean {
  const s = sides(ring);
  return s.some(([a, b], i) => s.some(([c, d], j) => j > i && crosses(a, b, c, d)));
}

/** Whether two areas share ground. Sharing only an edge or a corner doesn't count. */
export function ringsOverlap(a: Ring, b: Ring): boolean {
  if (sides(a).some(([p, q]) => sides(b).some(([r, s]) => crosses(p, q, r, s)))) return true;
  const middle = (r: Ring): P => [
    r.reduce((n, p) => n + p[0], 0) / r.length,
    r.reduce((n, p) => n + p[1], 0) / r.length,
  ];
  const [ma, mb] = [middle(a), middle(b)];
  const [ia, ib] = [insideRing(a, ...ma), insideRing(b, ...mb)];
  // One fully inside the other, or the same area drawn twice.
  return (ia && insideRing(b, ...ma)) || (ib && insideRing(a, ...mb));
}
