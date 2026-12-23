import {
  components,
  distanceSquared,
  insidePolygon,
  PointIndex,
  polygonArea,
  simplifyLoop,
  traceOutline,
} from "./grid.js";
import { findOutline, houseAngle } from "./outline.js";
import { findPlanes, slopeFactor, steepness, zAt } from "./planes.js";
import type { EdgeKind, Plane, PointCloud, RoofEdge, RoofFacet, RoofResult, XY } from "./types.js";

export const FT = 1 / 0.3048;
const SQFT = FT * FT;
/** Working cell, meters (about 4 inches). */
const CELL = 0.1;

const EDGE_KINDS: EdgeKind[] = ["ridge", "hip", "valley", "eave", "rake", "transition", "step"];

/** Runs of numbers with no gap bigger than `gap`. */
function runs(values: number[], gap: number): [number, number][] {
  const s = [...values].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const v of s) {
    const last = out[out.length - 1];
    if (last && v - last[1] <= gap) last[1] = v;
    else out.push([v, v]);
  }
  return out;
}

/**
 * Measures one roof from the laser points on it (`ids`). Returns null when there is nothing
 * roof-like to measure. Never fills in a surface or a line the points don't show.
 */
export function measureRoof(
  cloud: PointCloud,
  ids: readonly number[],
  spare: readonly number[] = [],
): RoofResult | null {
  if (ids.length < 40) return null;
  const roughXY = ids.map((i): XY => [cloud.x[i]!, cloud.y[i]!]);
  const rough = findOutline(roughXY);
  if (rough === null) return null;

  const found = findPlanes(cloud, ids, rough.density);
  if (found.planes.length === 0) return null;
  const counts = found.planes.map((_, k) => found.label.reduce((n, l) => n + (l === k ? 1 : 0), 0));
  const angle = houseAngle(found.planes, counts, roughXY);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const turn = (x: number, y: number): XY => [x * cos + y * sin, -x * sin + y * cos];
  const back = ([u, v]: XY): XY => [u * cos - v * sin, u * sin + v * cos];

  // From here on everything is in the squared-up frame.
  const planes: Plane[] = found.planes.map((p) => ({ a: p.a * cos + p.b * sin, b: -p.a * sin + p.b * cos, c: p.c }));
  const px: number[] = [];
  const py: number[] = [];
  const pl: number[] = [];
  const pz: number[] = [];
  const split: boolean[] = [];
  ids.forEach((i, n) => {
    if (found.label[n]! < 0) return;
    const [u, v] = turn(cloud.x[i]!, cloud.y[i]!);
    px.push(u);
    py.push(v);
    pl.push(found.label[n]!);
    pz.push(cloud.z[i]!);
    split.push(cloud.last[i] === 0);
  });
  const main = pl.length;
  if (spare.length > 0) {
    const near = new PointIndex(px.slice(), py.slice(), 1);
    for (const i of spare) {
      const [u, v] = turn(cloud.x[i]!, cloud.y[i]!);
      let best = 0.14;
      let on = -1;
      for (const k of new Set(near.within(u, v, Math.max(1.3, 3.2 / Math.sqrt(rough.density))).map((q) => pl[q]!))) {
        const p = planes[k]!;
        const off = Math.abs(cloud.z[i]! - zAt(p, u, v)) / slopeFactor(p);
        if (off < best) {
          best = off;
          on = k;
        }
      }
      if (on < 0) continue;
      px.push(u);
      py.push(v);
      pl.push(on);
      pz.push(cloud.z[i]!);
      split.push(cloud.last[i] === 0);
    }
  }
  const outline = findOutline(
    px.map((u, i): XY => [u, py[i]!]),
    split,
  );
  if (outline === null) return null;
  const poly = outline.polygon;
  const planM2 = polygonArea(poly);

  // Paint the inside of the outline with surface numbers.
  const us = poly.map((p) => p[0]);
  const vs = poly.map((p) => p[1]);
  const x0 = Math.min(...us) - 2 * CELL;
  const y0 = Math.min(...vs) - 2 * CELL;
  const w = Math.ceil((Math.max(...us) - x0) / CELL) + 2;
  const h = Math.ceil((Math.max(...vs) - y0) / CELL) + 2;
  if (w * h > 3_000_000) return null;
  const cx = (i: number) => x0 + ((i % w) + 0.5) * CELL;
  const cy = (i: number) => y0 + (Math.floor(i / w) + 0.5) * CELL;
  const index = new PointIndex(px, py, 0.7);
  const label = new Int16Array(w * h).fill(-1);
  const cells: number[] = [];
  /** The three laser points closest to each cell. */
  const closest = new Int32Array(w * h * 3).fill(-1);
  for (let i = 0; i < label.length; i++) {
    if (!insidePolygon(poly, cx(i), cy(i))) continue;
    cells.push(i);
    const near = index.nearest(cx(i), cy(i), 3, 60);
    near.forEach((k, n) => (closest[i * 3 + n] = k));
    const votes = near.map((k) => pl[k]!);
    label[i] =
      votes[0] === votes[1] || votes[0] === votes[2] ? votes[0]! : votes[1] === votes[2] ? votes[1]! : votes[0]!;
  }

  // Tidy specks: a patch under half a square meter joins what surrounds it.
  const tidy = () => {
    for (let k = 0; k < planes.length; k++) {
      const mine = new Uint8Array(w * h);
      for (const i of cells) mine[i] = label[i] === k ? 1 : 0;
      const { group, sizes } = components(mine, w, h);
      const small = new Set(sizes.flatMap((n, g) => (n * CELL * CELL < 0.5 ? [g] : [])));
      if (small.size === 0) continue;
      for (let round = 0; round < 40; round++) {
        let left = 0;
        const change: [number, number][] = [];
        for (const i of cells) {
          if (label[i] !== k || !small.has(group[i]!)) continue;
          const n = [i - 1, i + 1, i - w, i + w].map((j) => label[j]!).find((l) => l >= 0 && l !== k);
          if (n === undefined) left++;
          else change.push([i, n]);
        }
        for (const [i, n] of change) label[i] = n;
        if (left === 0 || change.length === 0) break;
      }
    }
  };
  tidy();

  /** Gives strips thinner than about a foot, left along a line two surfaces only seem to share, back to their neighbor. */
  const trim = () => {
    const thin: number[] = [];
    for (let k = 0; k < planes.length; k++) {
      const outside = new Uint8Array(w * h);
      // The yard doesn't count as outside, so a surface isn't worn down along the roof's edge.
      for (const c of cells) outside[c] = label[c] === k ? 0 : 1;
      const deep = distanceSquared(outside, w, h);
      const core = new Uint8Array(w * h);
      for (const c of cells) core[c] = label[c] === k && deep[c]! > 2.25 ? 1 : 0;
      const near = distanceSquared(core, w, h);
      for (const c of cells) if (label[c] === k && near[c]! > 9) thin.push(c);
    }
    for (const c of thin) label[c] = -2;
    for (let round = 0; round < 60; round++) {
      const change: [number, number][] = [];
      for (const c of thin) {
        if (label[c] !== -2) continue;
        const n = [c - 1, c + 1, c - w, c + w].map((j) => label[j]!).find((l) => l >= 0);
        if (n !== undefined) change.push([c, n]);
      }
      if (change.length === 0) break;
      for (const [c, n] of change) label[c] = n;
    }
    for (const c of thin) if (label[c] === -2) label[c] = 0;
  };

  type Pair = { i: number; j: number; border: number[] };
  const pairs = (): Pair[] => {
    const map = new Map<number, Pair>();
    for (const c of cells) {
      for (const d of [c + 1, c + w]) {
        const [p, q] = [label[c]!, label[d]!];
        if (q < 0 || p === q) continue;
        const [i, j] = p < q ? [p, q] : [q, p];
        const key = i * 1000 + j;
        const pair = map.get(key) ?? { i, j, border: [] };
        pair.border.push(c);
        map.set(key, pair);
      }
    }
    return [...map.values()];
  };
  /** Where two surfaces cross: distance of a spot from that line, and the line itself. */
  const crossing = (i: number, j: number, shift = 0) => {
    const [P, Q] = [planes[i]!, planes[j]!];
    const d = { a: P.a - Q.a, b: P.b - Q.b, c: P.c - Q.c };
    const g = Math.hypot(d.a, d.b);
    return g < 0.06
      ? null
      : {
          steep: g,
          signed: (x: number, y: number) => (d.a * x + d.b * y + d.c) / g - shift,
          n: [d.a / g, d.b / g] as XY,
        };
  };

  const spacing = 1 / Math.sqrt(outline.density);
  const sureOf = new Int16Array(pl.length).fill(-1);
  /** Laser points by surface, away from spots where two surfaces are too close in height to tell apart. */
  const sure = planes.map((_, k) => {
    const mine: number[] = [];
    pl.forEach((l, q) => {
      if (l !== k) return;
      const clear = planes.every((p, m) => {
        if (m === k || index.within(px[q]!, py[q]!, 2.2 * spacing).every((o) => pl[o] !== m)) return true;
        return Math.abs(zAt(p, px[q]!, py[q]!) - pz[q]!) > 0.12;
      });
      if (clear) {
        mine.push(q);
        sureOf[q] = k;
      }
    });
    return new PointIndex(px, py, 1, mine);
  });
  /** The surface of the closest unmistakable laser point, or -1. */
  const surest = (c: number) => {
    const [x, y] = [cx(c), cy(c)];
    let best = Infinity;
    let on = -1;
    for (const q of index.within(x, y, 2.2 * spacing)) {
      if (sureOf[q]! < 0) continue;
      const d = (px[q]! - x) ** 2 + (py[q]! - y) ** 2;
      if (d < best) {
        best = d;
        on = sureOf[q]!;
      }
    }
    return on;
  };
  /** Whether a surface was really seen this close to a cell. */
  const seenNear = (c: number, k: number) => sure[k]!.within(cx(c), cy(c), 0.35 + 2.6 * spacing).length > 0;
  /** Whether a laser point next to a cell could lie on surface k. */
  const fits = (c: number, k: number, steep: number, shift: number) => {
    for (let n = 0; n < 3; n++) {
      const q = closest[c * 3 + n]!;
      if (q >= 0 && Math.abs(pz[q]! - zAt(planes[k]!, px[q]!, py[q]!)) < 0.1 + steep * (0.6 * spacing + shift))
        return true;
    }
    return false;
  };

  // Surfaces that meet do so on an exact line. Move the painted border onto it.
  const flags = new Set<string>();
  const convex = new Map<number, boolean>();
  const pastRidge = (c: number, k: number, except: number) => {
    for (const [key, outward] of convex) {
      if (!outward) continue;
      const [i, j] = [Math.floor(key / 1000), key % 1000];
      const m = i === k ? j : j === k ? i : -1;
      if (m < 0 || m === except) continue;
      const [x, y] = [cx(c), cy(c)];
      if (zAt(planes[k]!, x, y) <= zAt(planes[m]!, x, y) + 0.02) continue;
      // Only a ridge right here says anything. Another wing's ridge can sit at a different height.
      if (surest(c) !== k && sure[m]!.within(x, y, 0.8 + 1.8 * spacing).length > 0) return true;
    }
    return false;
  };
  // Surfaces that share an edge follow their crossing line for most of it. A lower roof running into
  // a wall can cross it in one spot, which is not a valley.
  const apart = new Set<number>();
  /** How far a real border runs beside its crossing line, when one side of a ridge sits a few inches off. */
  const beside = new Map<number, number>();
  const snap = new Set<number>();
  /** Whether laser points between the crossing line and the border really belong to the surface painted there. */
  const between = (i: number, j: number, mid: number) => {
    const line = crossing(i, j);
    if (line === null) return true;
    let against = 0;
    let agree = 0;
    pl.forEach((l, q) => {
      if (l !== i && l !== j) return;
      const v = line.signed(px[q]!, py[q]!);
      if (mid > 0 ? v < 0.1 || v > mid : v > -0.1 || v < mid) return;
      // Far along the line the surfaces may belong to other neighbors; only what's near this border counts.
      if (!nearBorder(i, j, px[q]!, py[q]!)) return;
      const other = l === i ? j : i;
      if (Math.abs(pz[q]! - zAt(planes[other]!, px[q]!, py[q]!)) > 0.15) against++;
      else agree++;
    });
    const expected = outline.density * Math.abs(mid) * borderLength(i, j);
    return against > 0.35 * expected && against > agree;
  };
  const borders = new Map(
    pairs().map((p) => [p.i * 1000 + p.j, new PointIndex(p.border.map(cx), p.border.map(cy), 1)]),
  );
  const lengths = new Map(pairs().map((p) => [p.i * 1000 + p.j, p.border.length * CELL]));
  const nearBorder = (i: number, j: number, x: number, y: number) =>
    (borders.get(i * 1000 + j)?.within(x, y, 1.3).length ?? 0) > 0;
  const borderLength = (i: number, j: number) => lengths.get(i * 1000 + j) ?? 0;
  for (const { i, j, border } of pairs()) {
    const line = crossing(i, j);
    const close = 0.25 + 0.6 * spacing;
    const off = line === null ? [] : border.map((c) => line.signed(cx(c), cy(c)));
    if (line === null || off.filter((v) => Math.abs(v) < close).length >= 0.5 * off.length) {
      if (line === null) apart.add(i * 1000 + j);
      const mid = [...off].sort((p, q) => p - q)[Math.floor(off.length / 2)] ?? 0;
      if (Math.abs(mid) > 0.2) beside.set(i * 1000 + j, mid);
      continue;
    }
    const mid = [...off].sort((p, q) => p - q)[Math.floor(off.length / 2)] ?? 0;
    const steady = off.filter((v) => Math.abs(v - mid) < close).length >= 0.6 * off.length;
    // Points missing beside a ridge drag the border off it. With nothing in between to say otherwise,
    // the ridge is where the two surfaces meet.
    if (steady && Math.abs(mid) < 1.2 && !between(i, j, mid)) {
      snap.add(i * 1000 + j);
      continue;
    }
    // Running evenly beside the line with under half a meter between the two heights: still one ridge.
    if (steady && Math.abs(mid) * line.steep < 0.45) beside.set(i * 1000 + j, mid);
    else apart.add(i * 1000 + j);
  }
  for (let round = 0; round < 3; round++) {
    for (const { i, j, border } of pairs()) {
      const shift = beside.get(i * 1000 + j) ?? 0;
      const line = crossing(i, j, shift);
      if (line === null || border.length < 4 || apart.has(i * 1000 + j)) continue;
      const off = border.map((c) => Math.abs(line.signed(cx(c), cy(c)))).sort((p, q) => p - q);
      if (off[Math.floor(off.length / 2)]! > 0.9) continue;
      // Only where the border already runs near the line. Elsewhere one roof stands over the other,
      // and the line would cut a valley that isn't there.
      const marked = new Uint8Array(w * h);
      for (const c of border) if (Math.abs(line.signed(cx(c), cy(c))) < 0.9) marked[c] = 1;
      const away = distanceSquared(marked, w, h);
      let same = 0;
      let flip = 0;
      for (const c of cells) {
        const l = label[c]!;
        if ((l !== i && l !== j) || away[c]! > (3 / CELL) ** 2) continue;
        const s = line.signed(cx(c), cy(c)) * (l === i ? 1 : -1);
        if (s > 0.2) same++;
        else if (s < -0.2) flip++;
      }
      if (Math.max(same, flip) < 0.7 * (same + flip)) {
        if (same + flip > 400) flags.add("Two roof surfaces meet in a way the points don't settle.");
        continue;
      }
      // The lower of two crossing planes wins at a ridge or hip, the higher at a valley.
      const outward = flip > same;
      convex.set(i * 1000 + j, outward);
      const reach = (1.3 / CELL) ** 2;
      for (const c of cells) {
        const l = label[c]!;
        if ((l !== i && l !== j) || away[c]! > reach) continue;
        let to = line.signed(cx(c), cy(c)) > 0 !== outward ? i : j;
        // A wing stops at its own ridge: past it, the other side of the wing is lower and this side is gone.
        const other = to === i ? j : i;
        if (pastRidge(c, to, other) && !pastRidge(c, other, to)) to = other;
        // Past the end of the line the two surfaces no longer meet; the points there say so.
        if (to !== l && !snap.has(i * 1000 + j) && !(fits(c, to, line.steep, Math.abs(shift)) && seenNear(c, to)))
          continue;
        label[c] = to;
      }
    }
    trim();
    tidy();
  }

  // Three surfaces that all meet share one exact spot: the peak of a hip, the top of a wing's gable.
  // Right around it there are too few points to vote, but the planes themselves say which is which.
  const bends = (i: number, j: number) => {
    const key = Math.min(i, j) * 1000 + Math.max(i, j);
    return beside.has(key) || apart.has(key) ? undefined : convex.get(key);
  };
  for (let p = 0; p < planes.length; p++) {
    for (let q = p + 1; q < planes.length; q++) {
      for (let r = q + 1; r < planes.length; r++) {
        const turns = [bends(p, q), bends(p, r), bends(q, r)];
        if (turns.includes(undefined)) continue;
        const [P, Q, R] = [planes[p]!, planes[q]!, planes[r]!];
        const det = (P.a - Q.a) * (P.b - R.b) - (P.b - Q.b) * (P.a - R.a);
        if (Math.abs(det) < 0.02) continue;
        const x = ((Q.c - P.c) * (P.b - R.b) - (R.c - P.c) * (P.b - Q.b)) / det;
        const y = ((P.a - Q.a) * (R.c - P.c) - (P.a - R.a) * (Q.c - P.c)) / det;
        const near = 0.8 + 1.8 * spacing;
        const around = cells.filter((c) => (cx(c) - x) ** 2 + (cy(c) - y) ** 2 < near * near);
        const share = (k: number) => around.filter((c) => label[c] === k).length / (around.length || 1);
        if ([p, q, r].some((k) => share(k) < 0.04)) continue;
        // One joint can bend the other way from the other two; that pair is settled first.
        const up = turns.filter(Boolean).length;
        const odd = up === 1 || up === 2 ? turns.indexOf(up === 1) : 0;
        const [m, n, o] = odd === 0 ? [p, q, r] : odd === 1 ? [p, r, q] : [q, r, p];
        const height = (k: number, c: number) => zAt(planes[k]!, cx(c), cy(c));
        const pick = (outward: boolean, k: number, l: number, c: number) =>
          height(k, c) < height(l, c) === outward ? k : l;
        for (const c of around) {
          if (label[c] !== p && label[c] !== q && label[c] !== r) continue;
          const first = pick(turns[odd] === true, m, n, c);
          label[c] = pick(turns[odd === 0 ? 1 : 0] === true, first, o, c);
        }
      }
    }
  }
  tidy();

  // Where one roof stands over another, the upper one ends in a straight edge.
  for (const { i, j, border } of pairs()) {
    if (convex.has(i * 1000 + j) || border.length * CELL < 1.5) continue;
    const upDown = border.filter((c) => label[c + 1]! >= 0 && label[c + 1] !== label[c]).length;
    const vertical = upDown > border.length / 2;
    const across = (c: number) => (vertical ? cx(c) : cy(c)) + CELL / 2;
    const along = (c: number) => (vertical ? cy(c) : cx(c));
    const sorted = border.map(across).sort((p, q) => p - q);
    const at = sorted[Math.floor(sorted.length / 2)]!;
    const strays = sorted.filter((v) => Math.abs(v - at) > 0.35 + spacing).length;
    if (strays > 0.2 * sorted.length) continue;
    const ends = border.map(along);
    const [from, to] = [Math.min(...ends), Math.max(...ends)];
    let votes = 0;
    const strip: number[] = [];
    for (const c of cells) {
      const l = label[c]!;
      const off = (vertical ? cx(c) : cy(c)) - at;
      if ((l !== i && l !== j) || Math.abs(off) > 1 || along(c) < from || along(c) > to) continue;
      strip.push(c);
      votes += off > 0 === (l === i) ? 1 : -1;
    }
    for (const c of strip) label[c] = (vertical ? cx(c) : cy(c)) - at > 0 === votes > 0 ? i : j;
  }
  tidy();

  // Areas. Painted cells are scaled to the exact outline so cell size doesn't matter.
  const painted = new Float64Array(planes.length);
  for (const c of cells) painted[label[c]!]!++;
  const scale = planM2 / cells.length;
  const areaM2 = planes.map((p, k) => painted[k]! * scale * slopeFactor(p));

  const edges: RoofEdge[] = [];
  const addEdge = (kind: EdgeKind, a: XY, b: XY, slope: number, plan?: number) => {
    const flat = plan ?? Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (flat < 0.3) return;
    edges.push({ kind, lengthFt: flat * Math.sqrt(1 + slope * slope) * FT, from: back(a), to: back(b) });
  };

  for (const { i, j, border } of pairs()) {
    const line = crossing(i, j, beside.get(i * 1000 + j) ?? 0);
    const outward = convex.get(i * 1000 + j);
    const joined = new Set<number>();
    if (line !== null && outward !== undefined) {
      const dir: XY = [-line.n[1], line.n[0]];
      const on = border.filter((c) => Math.abs(line.signed(cx(c), cy(c))) < 0.35);
      on.forEach((c) => joined.add(c));
      const [P, Q] = [planes[i]!, planes[j]!];
      const slope = P.a * dir[0] + P.b * dir[1];
      const sameWay =
        steepness(P) > 0.04 &&
        steepness(Q) > 0.04 &&
        (P.a * Q.a + P.b * Q.b) / (steepness(P) * steepness(Q)) > Math.cos(Math.PI / 6);
      const kind: EdgeKind = sameWay ? "transition" : !outward ? "valley" : Math.abs(slope) < 0.06 ? "ridge" : "hip";
      const t = (c: number) => dir[0] * cx(c) + dir[1] * cy(c);
      // A spot on the line: move any border cell onto it.
      const c0 = on[0];
      if (c0 !== undefined) {
        const s0 = line.signed(cx(c0), cy(c0));
        const base: XY = [cx(c0) - line.n[0] * s0, cy(c0) - line.n[1] * s0];
        const tb = dir[0] * base[0] + dir[1] * base[1];
        for (const [r0, r1] of runs(on.map(t), 0.6)) {
          const at = (v: number): XY => [base[0] + dir[0] * (v - tb), base[1] + dir[1] * (v - tb)];
          addEdge(kind, at(r0 - CELL / 2), at(r1 + CELL / 2), slope);
        }
      }
    }
    // What's left is one roof standing over another: a step, usually with flashing.
    const rest = border.filter((c) => !joined.has(c));
    for (const axis of [0, 1] as const) {
      // Cells whose border runs along this axis, grouped by the line they sit on.
      const lanes = new Map<number, number[]>();
      for (const c of rest) {
        const n = axis === 0 ? c + w : c + 1;
        if (label[n]! < 0 || label[n] === label[c]) continue;
        const lane = Math.round((axis === 0 ? cy(c) : cx(c)) / 0.8);
        const list = lanes.get(lane) ?? [];
        list.push(c);
        lanes.set(lane, list);
      }
      for (const list of lanes.values()) {
        const along = (c: number) => (axis === 0 ? cx(c) : cy(c));
        const across = list.reduce((s, c) => s + (axis === 0 ? cy(c) : cx(c)), 0) / list.length + CELL / 2;
        for (const [r0, r1] of runs(list.map(along), 0.5)) {
          if (r1 - r0 < 0.8) continue;
          const a: XY = axis === 0 ? [r0 - CELL / 2, across] : [across, r0 - CELL / 2];
          const b: XY = axis === 0 ? [r1 + CELL / 2, across] : [across, r1 + CELL / 2];
          const mid: XY = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          const [zi, zj] = [zAt(planes[i]!, ...mid), zAt(planes[j]!, ...mid)];
          const [top, low] = zi > zj ? [planes[i]!, planes[j]!] : [planes[j]!, planes[i]!];
          const lowSlope = axis === 0 ? low.a : low.b;
          const topSlope = axis === 0 ? top.a : top.b;
          addEdge("step", a, b, lowSlope);
          // The upper roof still has an edge of its own there, with drip edge.
          if (Math.abs(zi - zj) > 0.3) {
            addEdge(
              Math.abs(topSlope) < 0.35 * steepness(top) || Math.abs(topSlope) < 0.05 ? "eave" : "rake",
              a,
              b,
              topSlope,
            );
          }
        }
      }
    }
  }

  // The outside edge: level sides are eaves, sloped sides are rakes.
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.05) return;
    const dir: XY = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const steps = Math.max(1, Math.round(len / CELL));
    const owner: number[] = [];
    for (let s = 0; s < steps; s++) {
      const t = ((s + 0.5) / steps) * len;
      let l = -1;
      for (let inset = 0.15; inset < 0.7 && l < 0; inset += 0.1) {
        const c = Math.floor((a[0] + dir[0] * t - dir[1] * inset - x0) / CELL);
        const r = Math.floor((a[1] + dir[1] * t + dir[0] * inset - y0) / CELL);
        l = label[r * w + c] ?? -1;
      }
      owner.push(l);
    }
    // Runs of one surface along this side. Slivers near corners belong to the longer neighbor.
    const parts: { l: number; from: number; to: number }[] = [];
    owner.forEach((l, s) => {
      const last = parts[parts.length - 1];
      if (last && (last.l === l || l === -1)) last.to = s + 1;
      else parts.push({ l, from: s, to: s + 1 });
    });
    for (;;) {
      if (parts.length < 2) break;
      let n = 0;
      parts.forEach((p, k) => {
        if (p.to - p.from < parts[n]!.to - parts[n]!.from) n = k;
      });
      const p = parts[n]!;
      if (p.to - p.from >= 8) break;
      const [prev, next] = [parts[n - 1], parts[n + 1]];
      const into = !prev ? next! : !next || prev.to - prev.from >= next.to - next.from ? prev : next;
      into.from = Math.min(into.from, p.from);
      into.to = Math.max(into.to, p.to);
      parts.splice(n, 1);
    }
    for (const part of parts) {
      const p = planes[part.l];
      if (!p) continue;
      const at = (n: number): XY => [a[0] + dir[0] * (n / steps) * len, a[1] + dir[1] * (n / steps) * len];
      const slope = p.a * dir[0] + p.b * dir[1];
      const level = Math.abs(slope) < 0.35 * steepness(p) || Math.abs(slope) < 0.05;
      addEdge(level ? "eave" : "rake", at(part.from), at(part.to), slope);
    }
  });

  const pitchOf = (p: Plane) => steepness(p) * 12;
  const order = planes.map((_, k) => k).filter((k) => painted[k]! > 0);
  order.sort((p, q) => areaM2[p]! - areaM2[q]!);
  const facets: RoofFacet[] = order.map((k, n) => {
    const mine = new Uint8Array(w * h);
    const other = new Uint8Array(w * h);
    for (let c = 0; c < label.length; c++) {
      if (label[c] === k) mine[c] = 1;
      else other[c] = 1;
    }
    const depth = distanceSquared(other, w, h);
    // The label goes well inside the surface, as close to its middle as that allows.
    let deepest = 0;
    let [mx, my, n0] = [0, 0, 0];
    for (let c = 0; c < depth.length; c++) {
      if (depth[c]! > deepest) deepest = depth[c]!;
      if (mine[c]) {
        mx += cx(c);
        my += cy(c);
        n0++;
      }
    }
    let deep = 0;
    let nearest = Infinity;
    for (let c = 0; c < depth.length; c++) {
      if (depth[c]! < deepest * 0.6 || depth[c] === 0) continue;
      const d = (cx(c) - mx / n0) ** 2 + (cy(c) - my / n0) ** 2;
      if (d < nearest) {
        nearest = d;
        deep = c;
      }
    }
    const p = planes[k]!;
    // Downhill is against the slope; turn it back to true compass bearings.
    const [dx, dy] = back([-p.a, -p.b]);
    return {
      id: n < 26 ? String.fromCharCode(65 + n) : `Z${n - 25}`,
      areaSqFt: areaM2[k]! * SQFT,
      pitch: Math.round(pitchOf(p) * 10) / 10,
      facing: Math.round(((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360) % 360,
      outline: simplifyLoop(traceOutline(mine, w, h), 1.6).map(([c, r]) => back([x0 + c * CELL, y0 + r * CELL])),
      label: back([cx(deep), cy(deep)]),
      plane: { a: p.a * cos - p.b * sin, b: p.a * sin + p.b * cos, c: p.c },
    };
  });

  const total = areaM2.reduce((s, a) => s + a, 0);
  const byPitch = new Map<number, number>();
  let low = 0;
  let steep = 0;
  planes.forEach((p, k) => {
    const r = Math.round(pitchOf(p));
    byPitch.set(r, (byPitch.get(r) ?? 0) + areaM2[k]!);
    if (pitchOf(p) < 3.5) low += areaM2[k]!;
    if (pitchOf(p) >= 7.5) steep += areaM2[k]!;
  });
  const lengthsFt = Object.fromEntries(EDGE_KINDS.map((k) => [k, 0])) as Record<EdgeKind, number>;
  for (const e of edges) lengthsFt[e.kind] += e.lengthFt;

  // Second opinion: rough outline times the average slope at the points themselves.
  const meanSlope = pl.reduce((s, k) => s + slopeFactor(planes[k]!), 0) / pl.length;
  const edgeGap = 0.5 / Math.sqrt(outline.density);
  let around = 0;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    around += Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  const cross = (outline.maskArea + around * edgeGap * 0.5) * meanSlope;

  const stray = 1 - main / ids.length;
  if (outline.density < 4) flags.add("The laser points are thin here, so edges could be off by several inches.");
  if (!outline.squared) flags.add("The roof edge didn't come out as clean straight lines.");
  if (stray > 0.12)
    flags.add("A lot of points don't fit any roof surface. Trees, vents or a complex shape can cause that.");
  if (Math.abs(cross - total) / total > 0.04) flags.add("Two ways of adding up the area disagree by more than 4%.");
  if (facets.length > 14) flags.add("This is a complex roof with many surfaces.");
  const patchy = coverageGaps(px, py, poly);
  if (patchy > 0.04) flags.add("Part of the roof has no laser points. A tree may be covering it.");

  return {
    grade: outline.density < 1.5 || patchy > 0.2 || stray > 0.4 ? "insufficient" : "review",
    flags: [...flags],
    areaSqFt: total * SQFT,
    planSqFt: planM2 * SQFT,
    crossCheckSqFt: cross * SQFT,
    mainPitch: [...byPitch.entries()].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0,
    lowSlopeSqFt: low * SQFT,
    steepSqFt: steep * SQFT,
    lengthsFt,
    facets,
    edges,
    outline: poly.map(back),
    pointsPerSqM: outline.density,
  };
}

/** The share of the roof more than a meter from any laser point. */
function coverageGaps(px: readonly number[], py: readonly number[], poly: readonly XY[]): number {
  const index = new PointIndex(px, py, 1);
  const us = poly.map((p) => p[0]);
  const vs = poly.map((p) => p[1]);
  let all = 0;
  let empty = 0;
  for (let u = Math.min(...us); u <= Math.max(...us); u += 0.4) {
    for (let v = Math.min(...vs); v <= Math.max(...vs); v += 0.4) {
      if (!insidePolygon(poly, u, v)) continue;
      all++;
      if (index.within(u, v, 1).length === 0) empty++;
    }
  }
  return all === 0 ? 1 : empty / all;
}
