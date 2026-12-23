import { components, distanceSquared, insidePolygon, PointIndex } from "./grid.js";
import { measureRoof } from "./measure.js";
import type { FoundBuilding, PointCloud, XY } from "./types.js";

/** Ground height under any spot, from the points the survey marked as ground. Null when it marked none. */
export function groundUnder(cloud: PointCloud): ((x: number, y: number) => number) | null {
  const ids: number[] = [];
  for (let i = 0; i < cloud.cls.length; i++) if (cloud.cls[i] === 2) ids.push(i);
  if (ids.length < 20) return null;
  const index = new PointIndex(cloud.x, cloud.y, 3, ids);
  const known = new Map<number, number>();
  return (x, y) => {
    const key = Math.floor(x / 2) * 100_003 + Math.floor(y / 2);
    const had = known.get(key);
    if (had !== undefined) return had;
    const near = index.nearest((Math.floor(x / 2) + 0.5) * 2, (Math.floor(y / 2) + 0.5) * 2, 8, 60);
    const z = near.map((i) => cloud.z[i]!).sort((a, b) => a - b);
    const mid = z.length > 0 ? z[Math.floor(z.length / 2)]! : NaN;
    known.set(key, mid);
    return mid;
  };
}

/** One flat surface through some points, and how badly they miss lying on it, meters. */
function flatFit(cloud: PointCloud, near: readonly number[]) {
  let [mx, my, mz] = [0, 0, 0];
  for (const i of near) {
    mx += cloud.x[i]! / near.length;
    my += cloud.y[i]! / near.length;
    mz += cloud.z[i]! / near.length;
  }
  let [xx, xy, yy, xz, yz, zz] = [0, 0, 0, 0, 0, 0];
  for (const i of near) {
    const [x, y, z] = [cloud.x[i]! - mx, cloud.y[i]! - my, cloud.z[i]! - mz];
    xx += x * x;
    xy += x * y;
    yy += y * y;
    xz += x * z;
    yz += y * z;
    zz += z * z;
  }
  const det = xx * yy - xy * xy;
  if (det < 1e-6) return null;
  const a = (xz * yy - yz * xy) / det;
  const b = (yz * xx - xz * xy) / det;
  if (Math.hypot(a, b) > 2) return null;
  const rough = Math.sqrt(Math.max(0, zz - a * xz - b * yz) / near.length / (1 + a * a + b * b));
  return { a, b, c: mz - a * mx - b * my, rough };
}

/** Leaves score high, roofs low. */
const roughness = (cloud: PointCloud, near: readonly number[]) => flatFit(cloud, near)?.rough ?? Infinity;

const CELL = 0.5;

/**
 * Finds the roofs around the address (which sits at 0, 0) and measures each. Uses the survey's own
 * building marks when it has them; many surveys don't, so otherwise it looks for smooth, raised surfaces.
 */
export function findRoofs(cloud: PointCloud, options: { within?: number; most?: number } = {}): FoundBuilding[] {
  const within = options.within ?? 60;
  const ground = groundUnder(cloud);
  if (ground === null) return [];

  const raised: number[] = [];
  const above: number[] = [];
  let marked = 0;
  for (let i = 0; i < cloud.cls.length; i++) {
    const c = cloud.cls[i]!;
    // 7 and 18 are noise, 9 water, 17 bridges, 3-5 plants.
    if (c !== 6 && c !== 1 && c !== 0) continue;
    const up = cloud.z[i]! - ground(cloud.x[i]!, cloud.y[i]!);
    if (!(up > 1.9 && up < 30)) continue;
    above.push(i);
    if (cloud.last[i] !== 1) continue;
    raised.push(i);
    if (c === 6) marked++;
  }
  const useMarks = marked > 150;
  const usable = useMarks ? raised.filter((i) => cloud.cls[i] === 6) : raised;
  if (usable.length < 40) return [];

  const smooth = useMarks
    ? usable
    : (() => {
        const index = new PointIndex(cloud.x, cloud.y, 1, usable);
        return usable.filter((i) => {
          const near = index.nearest(cloud.x[i]!, cloud.y[i]!, 10, 1.8);
          return near.length >= 7 && roughness(cloud, near) < 0.1;
        });
      })();
  if (smooth.length < 30) return [];

  const xs = smooth.map((i) => cloud.x[i]!);
  const ys = smooth.map((i) => cloud.y[i]!);
  const min = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity);
  const max = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
  const x0 = min(xs) - 2;
  const y0 = min(ys) - 2;
  const w = Math.ceil((max(xs) - x0) / CELL) + 5;
  const h = Math.ceil((max(ys) - y0) / CELL) + 5;
  const hit = new Uint8Array(w * h);
  const cellOf = (i: number) => {
    const c = Math.floor((cloud.x[i]! - x0) / CELL);
    const r = Math.floor((cloud.y[i]! - y0) / CELL);
    return c < 0 || r < 0 || c >= w || r >= h ? -1 : r * w + c;
  };
  for (const i of smooth) hit[cellOf(i)] = 1;
  // Close small gaps so one roof is one group, without bridging to the house next door.
  const away = distanceSquared(hit, w, h);
  const near = new Uint8Array(w * h);
  for (let i = 0; i < near.length; i++) near[i] = away[i]! <= 2 ? 1 : 0;
  const { group, sizes } = components(near, w, h);

  const byGroup = new Map<number, number[]>();
  for (const i of usable) {
    const c = cellOf(i);
    if (c < 0 || group[c] === -1) continue;
    const g = group[c]!;
    if (sizes[g]! * CELL * CELL < 15) continue;
    const list = byGroup.get(g);
    if (list) list.push(i);
    else byGroup.set(g, [i]);
  }

  // Roof points the sorting above leaves out: a beam half on the edge hits the roof first and the
  // yard last, so it isn't a "last hit", and surveys often leave edge points unmarked. Without them
  // every roof comes out a few inches small all the way around. measureRoof keeps only the ones that
  // lie right on a surface it found, which leaves out leaves and wires.
  const taken = new Set(usable);
  const spare = above.filter((i) => !taken.has(i));

  const found: Omit<FoundBuilding, "number">[] = [];
  for (const ids of byGroup.values()) {
    let best = Infinity;
    for (const i of ids) best = Math.min(best, Math.hypot(cloud.x[i]!, cloud.y[i]!));
    if (best > within) continue;
    const roof = measureRoof(cloud, ids, spare);
    // Smaller than a one-car garage's half is a shed, a truck or a hedge.
    if (roof === null || roof.areaSqFt < 100) continue;
    const plants = treeCover(cloud, roof.outline, ground);
    if (plants > 0.08) {
      roof.flags.push("Trees hang over part of this roof, so an edge or a small surface could be missed.");
      if (plants > 0.45) roof.grade = "insufficient";
    }
    found.push({ distanceM: insidePolygon(roof.outline, 0, 0) ? 0 : best, roof });
  }
  found.sort((a, b) => a.distanceM - b.distanceM || b.roof.areaSqFt - a.roof.areaSqFt);
  return found.slice(0, options.most ?? 8).map((f, n) => ({ number: n + 1, ...f }));
}

/** The share of the roof with branches above it: pulses that hit something before the roof. */
function treeCover(cloud: PointCloud, outline: readonly XY[], ground: (x: number, y: number) => number): number {
  let roof = 0;
  let above = 0;
  for (let i = 0; i < cloud.cls.length; i++) {
    const c = cloud.cls[i]!;
    if (c === 2 || c === 7 || c === 18) continue;
    if (!insidePolygon(outline, cloud.x[i]!, cloud.y[i]!)) continue;
    if (cloud.z[i]! - ground(cloud.x[i]!, cloud.y[i]!) < 1.9) continue;
    if (cloud.last[i] === 1 && c !== 3 && c !== 4 && c !== 5) roof++;
    else above++;
  }
  return roof + above === 0 ? 0 : above / (roof + above);
}
