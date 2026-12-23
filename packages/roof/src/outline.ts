import { components, distanceSquared, polygonArea, simplifyLoop, traceOutline, type Raster } from "./grid.js";
import { steepness } from "./planes.js";
import type { Plane, XY } from "./types.js";

/** The direction the house is squared to, 0 to 90 degrees in radians. Roof slopes give it more exactly than edges do. */
export function houseAngle(planes: readonly Plane[], weights: readonly number[], pts: readonly XY[]): number {
  let c = 0;
  let s = 0;
  planes.forEach((p, k) => {
    const steep = steepness(p);
    if (steep < 0.08) return;
    const t = Math.atan2(p.b, p.a) * 4;
    c += weights[k]! * steep * Math.cos(t);
    s += weights[k]! * steep * Math.sin(t);
  });
  if (Math.hypot(c, s) > 0) return Math.atan2(s, c) / 4;
  // A flat roof: the turn that gives the smallest box around it.
  let best = 0;
  let bestArea = Infinity;
  for (let deg = 0; deg < 90; deg += 0.5) {
    const [cos, sin] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of pts) {
      const u = x * cos + y * sin;
      const v = -x * sin + y * cos;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    if ((u1 - u0) * (v1 - v0) < bestArea) {
      bestArea = (u1 - u0) * (v1 - v0);
      best = (deg * Math.PI) / 180;
    }
  }
  return best;
}

type Line = {
  /** Unit vector along the edge (house on the left) and out of the house. */
  dir: XY;
  out: XY;
  /** Distance of the line from the origin along `out`. */
  off: number;
  a: XY;
  b: XY;
  square: boolean;
};

const dot = (p: XY, q: XY) => p[0] * q[0] + p[1] * q[1];
const span = (l: Line) => Math.abs(dot(l.dir, l.b) - dot(l.dir, l.a));

function cross(p: Line, q: Line): XY | null {
  const d = p.out[0] * q.out[1] - p.out[1] * q.out[0];
  if (Math.abs(d) < 0.17) return null;
  return [(p.off * q.out[1] - q.off * p.out[1]) / d, (p.out[0] * q.off - q.out[0] * p.off) / d];
}

export type Outline = { polygon: XY[]; maskArea: number; density: number; squared: boolean };

/**
 * The roof's edge from laser points, in the squared-up frame.
 *
 * Laser points almost never land exactly on the edge, so an outline drawn through the outermost
 * points is always a little small. Each straight side is therefore placed by looking at the outermost
 * point in short stretches along it and adding the gap you'd expect at this point density.
 *
 * `split` marks beams that were part on the roof and part past it. Their middles fall evenly on both
 * sides of the true edge, so on balance each counts as half a point.
 */
export function findOutline(pts: readonly XY[], split?: readonly boolean[]): Outline | null {
  if (pts.length < 20) return null;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const size = 0.2;
  const pad = 2.5;
  const grid: Raster = {
    size,
    x0: x0 - pad,
    y0: y0 - pad,
    w: Math.ceil((x1 - x0 + 2 * pad) / size),
    h: Math.ceil((y1 - y0 + 2 * pad) / size),
  };
  if (grid.w * grid.h > 4_000_000) return null;
  const hit = new Uint8Array(grid.w * grid.h);
  for (const [x, y] of pts) {
    hit[Math.floor((y - grid.y0) / size) * grid.w + Math.floor((x - grid.x0) / size)] = 1;
  }

  // Close the gaps between points: grow, fill holes, shrink back.
  const close = (radius: number) => {
    const near = distanceSquared(hit, grid.w, grid.h);
    const r2 = (radius / size) ** 2;
    const outside = new Uint8Array(hit.length);
    for (let i = 0; i < hit.length; i++) outside[i] = near[i]! <= r2 ? 0 : 1;
    const { group } = components(outside, grid.w, grid.h);
    const open = new Uint8Array(hit.length);
    for (let i = 0; i < hit.length; i++) open[i] = outside[i] && group[i] === group[0] ? 1 : 0;
    const away = distanceSquared(open, grid.w, grid.h);
    const solid = new Uint8Array(hit.length);
    for (let i = 0; i < hit.length; i++) solid[i] = away[i]! > r2 ? 1 : 0;
    const parts = components(solid, grid.w, grid.h);
    let big = 0;
    parts.sizes.forEach((n, k) => {
      if (n > (parts.sizes[big] ?? 0)) big = k;
    });
    for (let i = 0; i < solid.length; i++) solid[i] = solid[i] && parts.group[i] === big ? 1 : 0;
    return { solid, area: (parts.sizes[big] ?? 0) * size * size };
  };
  const rough = close(1);
  if (rough.area < 8) return null;
  const spacing = Math.sqrt(rough.area / pts.length);
  const { solid, area } = close(Math.min(1.6, Math.max(0.5, 1.7 * spacing)));
  if (area < 8) return null;
  // Points per square meter, counted away from the edges so an edge cell cut in half doesn't skew it.
  const rim = new Uint8Array(solid.length);
  for (let i = 0; i < solid.length; i++) rim[i] = solid[i] ? 0 : 1;
  const depth = distanceSquared(rim, grid.w, grid.h);
  const cellOf = ([x, y]: XY) => Math.floor((y - grid.y0) / size) * grid.w + Math.floor((x - grid.x0) / size);
  const count = (deeper: number) => {
    let n = 0;
    let cells = 0;
    for (const p of pts) if (depth[cellOf(p)]! > deeper) n++;
    for (const d of depth) if (d > deeper) cells++;
    return { n, area: cells * size * size };
  };
  const inner = count((0.8 / size) ** 2);
  const all = inner.area > 12 ? inner : count(0);
  const density = all.n / all.area;

  const loop = traceOutline(solid, grid.w, grid.h).map(([c, r]): XY => [grid.x0 + c * size, grid.y0 + r * size]);
  const tol = 0.3 + 0.45 * spacing;
  const corners = simplifyLoop(loop, tol);
  if (corners.length < 3) return null;
  const plain: Outline = { polygon: corners, maskArea: area, density, squared: false };

  const lines: Line[] = [];
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) return;
    let dir: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const quarter = Math.round(Math.atan2(dir[1], dir[0]) / (Math.PI / 2));
    const off = Math.abs(Math.atan2(dir[1], dir[0]) - (quarter * Math.PI) / 2);
    // Short sides can look badly turned when points are thin, so they get more slack. Walls that
    // really run at an angle are nearly always at 45 degrees.
    const square = off < (len < Math.max(3, 7 * spacing) ? 0.6 : 0.3);
    if (!square && len < Math.max(3, 7 * spacing)) return;
    if (square) dir = [Math.round(Math.cos((quarter * Math.PI) / 2)), Math.round(Math.sin((quarter * Math.PI) / 2))];
    const out: XY = [dir[1], -dir[0]];
    lines.push({ dir, out, off: (dot(out, a) + dot(out, b)) / 2, a, b, square });
  });

  // A jog smaller than this can't be told apart from chance gaps between points.
  const jog = Math.max(0.45, 1.1 * spacing);
  const join = () => {
    for (let changed = true; changed && lines.length > 3;) {
      changed = false;
      for (let i = 0; i < lines.length && !changed; i++) {
        const at = (k: number) => (i + k) % lines.length;
        const p = lines[i]!;
        // Neighbors that nearly line up, or line up again after a tiny notch, are one side.
        for (const skip of [1, 2]) {
          const q = lines[at(skip)]!;
          if (p === q || dot(p.dir, q.dir) < 0.97 || Math.abs(p.off - q.off) > jog) continue;
          if (skip === 2 && Math.abs(dot(lines[at(1)]!.dir, p.dir)) > 0.3) continue;
          const [wp, wq] = [span(p), span(q)];
          p.off = (p.off * wp + q.off * wq) / (wp + wq || 1);
          p.b = q.b;
          const gone = new Set(skip === 2 ? [lines[at(1)]!, q] : [q]);
          lines.splice(0, lines.length, ...lines.filter((l) => !gone.has(l)));
          changed = true;
          break;
        }
      }
    }
  };
  /** Puts each side where the points say it is, given how thick the points are. */
  const place = (rho: number) => {
    for (const l of lines) {
      const [t0, t1] = [dot(l.dir, l.a), dot(l.dir, l.b)];
      // Between two wings, stay clear of the wings' own edge points.
      const inset = t1 - t0 < 3 ? Math.min(0.5, (t1 - t0) * 0.25) : 0.3;
      const len = t1 - t0 - 2 * inset;
      if (len < 0.6) continue;
      const step = Math.max(0.7, Math.min(3, 5 / rho));
      const bins = Math.max(1, Math.floor(len / step));
      const width = len / bins;
      const far = new Float64Array(bins).fill(-Infinity);
      for (const p of pts) {
        const t = dot(l.dir, p) - t0 - inset;
        if (t < 0 || t >= len) continue;
        const d = dot(l.out, p) - l.off;
        if (d > 0.9 || d < -1.8) continue;
        const k = Math.min(bins - 1, Math.floor(t / width));
        if (d > far[k]!) far[k] = d;
      }
      const seen = [...far].filter((d) => d > -Infinity).sort((p, q) => p - q);
      if (seen.length === 0 && rho * len > 1.5) {
        // Nothing for almost two meters in: the roof ends farther back, as between two wings.
        l.off -= 1.2;
        continue;
      }
      if (seen.length < Math.max(1, bins / 2)) continue;
      // Average, without the odd stretches (a gutter bird, a tree shadow).
      const cut = Math.floor(seen.length * 0.15);
      const kept = cut > 0 ? seen.slice(cut, seen.length - cut) : seen;
      const mid = kept.reduce((s, d) => s + d, 0) / kept.length;
      // The outermost of randomly scattered points sits this far inside the true edge, on average.
      const gap = (cut > 0 ? 0.88 : 1) / (rho * width);
      l.off += Math.max(-1.8, Math.min(1, mid + gap));
    }
  };
  /**
   * Checks the sides a second way: how many points fall in a strip along them. Sideways blur in the
   * laser pushes the outermost points out past the true edge, but it doesn't change that count.
   */
  const settle = () => {
    const strip = 0.6;
    let expected = 0;
    let seen = 0;
    let halves = 0;
    for (const l of lines) {
      const [t0, t1] = [dot(l.dir, l.a) + 0.6, dot(l.dir, l.b) - 0.6];
      if (t1 - t0 < 1.5) continue;
      expected += density * (t1 - t0);
      pts.forEach((p, i) => {
        const t = dot(l.dir, p);
        const d = dot(l.out, p) - l.off;
        if (t <= t0 || t >= t1 || d <= -strip || d >= 0.6) return;
        if (split?.[i]) halves++;
        else seen++;
      });
    }
    if (expected < 40) return;
    // With split beams in hand, the outermost points reach past the edge by a known amount.
    const beam = halves / 2 / expected;
    const shift = (seen + halves) / expected - strip;
    const doubt = 1.5 * Math.sqrt(strip / expected + strip ** 2 / all.n);
    // Believe it only as far as it stands clear of chance.
    const believed = shift * (shift ** 2 / (shift ** 2 + doubt ** 2));
    for (const l of lines) l.off += Math.max(-0.15, Math.min(0.15, believed)) - Math.min(0.25, beam);
  };
  /** Sides stretch or shrink to where they now meet. */
  const corner = () => {
    lines.forEach((l, i) => {
      const before = cross(lines[(i + lines.length - 1) % lines.length]!, l);
      const after = cross(l, lines[(i + 1) % lines.length]!);
      if (before) l.a = before;
      if (after) l.b = after;
    });
  };
  /** Walks the sides and meets them at corners. Parallel neighbors get a square jog between them. */
  const walk = (sides: readonly Line[]): XY[] => {
    const polygon: XY[] = [];
    sides.forEach((p, i) => {
      const q = sides[(i + 1) % sides.length]!;
      const meet = cross(p, q);
      if (meet) {
        polygon.push(meet);
        return;
      }
      const t = (dot(p.dir, p.b) + dot(p.dir, q.a)) / 2;
      for (const l of [p, q]) {
        const turn = dot(l.dir, p.dir) < 0 ? -t : t;
        polygon.push([l.out[0] * l.off + l.dir[0] * turn, l.out[1] * l.off + l.dir[1] * turn]);
      }
    });
    return polygon;
  };
  /**
   * Fills notches so small that random gaps between points explain them: fewer than eight points
   * were expected there. Bigger empty spots stay, because the roof really isn't there.
   */
  const fill = () => {
    for (;;) {
      const now = polygonArea(walk(lines));
      let best: { area: number; keep: Line[] } | null = null;
      for (let i = 0; i < lines.length; i++) {
        for (const count of [1, 2]) {
          if (lines.length - count < 4) continue;
          const gone = new Set(Array.from({ length: count }, (_, k) => lines[(i + k) % lines.length]!));
          const p = lines[(i + lines.length - 1) % lines.length]!;
          const q = lines[(i + count) % lines.length]!;
          if (cross(p, q) === null) continue;
          const keep = lines.filter((l) => !gone.has(l));
          const extra = polygonArea(walk(keep)) - now;
          // A slanted cut across a corner is far more often missing points than a real angled wall.
          const slack = count === 1 && !lines[i]!.square ? 16 : 8;
          if (extra <= 0 || extra * density > slack) continue;
          if (best === null || extra < best.area) best = { area: extra, keep };
        }
      }
      if (best === null) return;
      lines.splice(0, lines.length, ...best.keep);
      corner();
    }
  };
  join();
  corner();
  place(density);
  join();
  corner();
  place(density);
  corner();
  fill();
  join();
  corner();
  place(density);
  settle();
  join();

  const polygon = walk(lines);
  const got = polygonArea(polygon);
  // A squared outline that strays from the points is worse than a rough one.
  if (polygon.length < 3 || got < area * 0.94 || got > area * 1.2 + 10 / density) return plain;
  return { polygon, maskArea: area, density, squared: true };
}
