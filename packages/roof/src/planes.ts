import { PointIndex } from "./grid.js";
import type { Plane, PointCloud } from "./types.js";

/** Running sums for a least-squares plane, centered to keep precision. */
class PlaneSums {
  n = 0;
  sx = 0;
  sy = 0;
  sz = 0;
  sxx = 0;
  sxy = 0;
  syy = 0;
  sxz = 0;
  syz = 0;
  szz = 0;
  constructor(
    readonly ox: number,
    readonly oy: number,
    readonly oz: number,
  ) {}
  add(px: number, py: number, pz: number, w = 1) {
    const x = px - this.ox;
    const y = py - this.oy;
    const z = pz - this.oz;
    this.n += w;
    this.sx += w * x;
    this.sy += w * y;
    this.sz += w * z;
    this.sxx += w * x * x;
    this.sxy += w * x * y;
    this.syy += w * y * y;
    this.sxz += w * x * z;
    this.syz += w * y * z;
    this.szz += w * z * z;
  }
  fit(): (Plane & { rms: number }) | null {
    const { n } = this;
    if (n < 3) return null;
    const xx = this.sxx - (this.sx * this.sx) / n;
    const xy = this.sxy - (this.sx * this.sy) / n;
    const yy = this.syy - (this.sy * this.sy) / n;
    const xz = this.sxz - (this.sx * this.sz) / n;
    const yz = this.syz - (this.sy * this.sz) / n;
    const zz = this.szz - (this.sz * this.sz) / n;
    const det = xx * yy - xy * xy;
    // Points in a line can't hold a plane.
    if (det <= 1e-3 * (xx + yy) ** 2 || det < 1e-9) return null;
    const a = (xz * yy - yz * xy) / det;
    const b = (yz * xx - xz * xy) / det;
    const c = (this.sz - a * this.sx - b * this.sy) / n + this.oz - a * this.ox - b * this.oy;
    const ss = Math.max(0, zz - a * xz - b * yz);
    return { a, b, c, rms: Math.sqrt(ss / n) / Math.sqrt(1 + a * a + b * b) };
  }
}

export const zAt = (p: Plane, x: number, y: number) => p.a * x + p.b * y + p.c;
export const steepness = (p: Plane) => Math.hypot(p.a, p.b);
export const slopeFactor = (p: Plane) => Math.sqrt(1 + p.a * p.a + p.b * p.b);
const offPlane = (p: Plane, x: number, y: number, z: number) => Math.abs(z - zAt(p, x, y)) / slopeFactor(p);

/** Refits a plane, giving points far from it less say (Tukey weights), so vents and noise don't tilt it. */
function robustFit(cloud: PointCloud, ids: readonly number[], start: Plane): Plane {
  let plane = start;
  const first = ids[0]!;
  for (let round = 0; round < 6; round++) {
    const off = ids.map((i) => offPlane(plane, cloud.x[i]!, cloud.y[i]!, cloud.z[i]!));
    const mad = [...off].sort((p, q) => p - q)[Math.floor(off.length / 2)]!;
    const reach = Math.max(0.03, 4.685 * 1.4826 * mad);
    const sums = new PlaneSums(cloud.x[first]!, cloud.y[first]!, cloud.z[first]!);
    ids.forEach((i, k) => {
      const u = off[k]! / reach;
      if (u < 1) sums.add(cloud.x[i]!, cloud.y[i]!, cloud.z[i]!, (1 - u * u) ** 2);
    });
    const next = sums.fit();
    if (next === null) return plane;
    plane = { a: next.a, b: next.b, c: next.c };
  }
  return plane;
}

/** A 24/12 pitch. Anything steeper is a wall, not a roof. */
const STEEPEST = 2;

export type Segments = {
  planes: Plane[];
  /** Surface number per point, or -1 (chimney, vent, stray). Same order as `ids`. */
  label: Int32Array;
};

/** Splits one building's points into flat roof surfaces: grow from the flattest spots, merge, refit. */
export function findPlanes(cloud: PointCloud, ids: readonly number[], density: number): Segments {
  const spacing = 1 / Math.sqrt(density);
  const reach = Math.max(0.9, 2.2 * spacing);
  const index = new PointIndex(cloud.x, cloud.y, Math.max(0.5, reach / 2), ids);
  const local = new Map<number, (Plane & { rms: number }) | null>();
  for (const i of ids) {
    const near = index.nearest(cloud.x[i]!, cloud.y[i]!, 14, reach);
    const sums = new PlaneSums(cloud.x[i]!, cloud.y[i]!, cloud.z[i]!);
    for (const j of near) sums.add(cloud.x[j]!, cloud.y[j]!, cloud.z[j]!);
    local.set(i, near.length >= 6 ? sums.fit() : null);
  }

  // How noisy this scan is, from how flat its flat spots look; steep roofs in blurry scans need more room.
  const spread = [...local.values()].flatMap((l) => (l ? [l.rms] : [])).sort((p, q) => p - q);
  const noise = Math.min(0.09, spread[Math.floor(spread.length * 0.4)] ?? 0.04);
  /** How far a point may sit off a roof surface and still belong to it, meters. */
  const thickness = Math.max(0.12, 3 * noise);

  const owner = new Map<number, number>();
  const regions: { ids: number[]; plane: Plane }[] = [];
  const seeds = ids
    .filter((i) => {
      const l = local.get(i);
      return l != null && l.rms < Math.max(0.07, 1.6 * noise) && steepness(l) < STEEPEST;
    })
    .sort((i, j) => local.get(i)!.rms - local.get(j)!.rms);
  const minPoints = Math.max(10, 2.5 * density);

  for (const seed of seeds) {
    if (owner.has(seed)) continue;
    const id = regions.length;
    const members: number[] = [];
    const seen = new Set<number>([seed]);
    const queue = [seed];
    const sums = new PlaneSums(cloud.x[seed]!, cloud.y[seed]!, cloud.z[seed]!);
    let plane: Plane = local.get(seed)!;
    let refitAt = 12;
    while (queue.length > 0) {
      const i = queue.shift()!;
      if (offPlane(plane, cloud.x[i]!, cloud.y[i]!, cloud.z[i]!) > thickness) continue;
      const l = local.get(i);
      if (l != null && l.rms < 0.05 && Math.hypot(l.a - plane.a, l.b - plane.b) > 0.22) continue;
      owner.set(i, id);
      members.push(i);
      sums.add(cloud.x[i]!, cloud.y[i]!, cloud.z[i]!);
      if (members.length >= refitAt) {
        plane = sums.fit() ?? plane;
        refitAt = Math.ceil(refitAt * 1.4);
      }
      for (const j of index.within(cloud.x[i]!, cloud.y[i]!, reach * 0.8)) {
        if (!seen.has(j) && !owner.has(j)) {
          seen.add(j);
          queue.push(j);
        }
      }
    }
    if (members.length < minPoints || steepness(plane) > STEEPEST) {
      for (const i of members) owner.delete(i);
      // Keep the slot so numbering stays simple; empty slots are dropped below.
      regions.push({ ids: [], plane });
    } else regions.push({ ids: members, plane: robustFit(cloud, members, plane) });
  }

  // Join pieces of the same surface that a vent, a shadow or noise split in two.
  let live = regions.filter((r) => r.ids.length > 0);
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let p = 0; p < live.length; p++) {
      for (let q = p + 1; q < live.length; q++) {
        const A = live[p]!;
        const B = live[q]!;
        const tilt = Math.hypot(A.plane.a - B.plane.a, A.plane.b - B.plane.b);
        const [big, small] = A.ids.length > B.ids.length ? [A, B] : [B, A];
        // A sliver's own tilt is mostly noise; what counts is whether its points lie on the bigger surface.
        const sliver =
          tilt < 0.2 &&
          small.ids.length < 0.25 * big.ids.length &&
          small.ids.reduce((s, i) => s + offPlane(big.plane, cloud.x[i]!, cloud.y[i]!, cloud.z[i]!), 0) /
            small.ids.length <
            Math.max(0.06, 1.3 * noise);
        if (tilt > Math.max(0.06, noise) && !sliver) continue;
        const mid = (r: { ids: number[] }) => {
          let x = 0;
          let y = 0;
          for (const i of r.ids) {
            x += cloud.x[i]!;
            y += cloud.y[i]!;
          }
          return [x / r.ids.length, y / r.ids.length] as const;
        };
        const gap = [mid(A), mid(B)].map(([x, y]) => Math.abs(zAt(A.plane, x, y) - zAt(B.plane, x, y)));
        if (Math.max(...gap) > Math.max(0.15, 2 * noise)) continue;
        const setB = new Set(B.ids);
        if (!A.ids.some((i) => index.within(cloud.x[i]!, cloud.y[i]!, reach * 1.5).some((j) => setB.has(j)))) continue;
        const ids = [...A.ids, ...B.ids];
        live = live.filter((r) => r !== A && r !== B);
        live.push({ ids, plane: robustFit(cloud, ids, A.ids.length > B.ids.length ? A.plane : B.plane) });
        changed = true;
        break outer;
      }
    }
  }
  live.sort((p, q) => q.ids.length - p.ids.length);

  // Final say: every point goes to the closest surface found around it.
  const byPoint = new Map<number, number>();
  live.forEach((r, k) => r.ids.forEach((i) => byPoint.set(i, k)));
  const label = new Int32Array(ids.length).fill(-1);
  ids.forEach((i, n) => {
    const around = new Set<number>();
    for (const j of index.within(cloud.x[i]!, cloud.y[i]!, reach)) {
      const k = byPoint.get(j);
      if (k !== undefined) around.add(k);
    }
    let best = Math.max(0.2, 4 * noise);
    for (const k of around) {
      const d = offPlane(live[k]!.plane, cloud.x[i]!, cloud.y[i]!, cloud.z[i]!);
      if (d < best) {
        best = d;
        label[n] = k;
      }
    }
  });
  return { planes: live.map((r) => r.plane), label };
}
