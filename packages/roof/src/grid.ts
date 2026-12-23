import type { XY } from "./types.js";

/** Finds points near a spot quickly. */
export class PointIndex {
  private readonly cells = new Map<number, number[]>();
  constructor(
    private readonly x: ArrayLike<number>,
    private readonly y: ArrayLike<number>,
    private readonly size: number,
    ids?: readonly number[],
  ) {
    const add = (i: number) => {
      const k = this.key(Math.floor(x[i]! / size), Math.floor(y[i]! / size));
      const cell = this.cells.get(k);
      if (cell) cell.push(i);
      else this.cells.set(k, [i]);
    };
    if (ids) for (const i of ids) add(i);
    else for (let i = 0; i < x.length; i++) add(i);
  }
  private key(cx: number, cy: number): number {
    return (cx + 32768) * 65536 + (cy + 32768);
  }
  within(px: number, py: number, r: number): number[] {
    const out: number[] = [];
    const s = this.size;
    for (let cx = Math.floor((px - r) / s); cx <= Math.floor((px + r) / s); cx++) {
      for (let cy = Math.floor((py - r) / s); cy <= Math.floor((py + r) / s); cy++) {
        for (const i of this.cells.get(this.key(cx, cy)) ?? []) {
          if ((this.x[i]! - px) ** 2 + (this.y[i]! - py) ** 2 <= r * r) out.push(i);
        }
      }
    }
    return out;
  }
  nearest(px: number, py: number, k: number, maxR: number): number[] {
    for (let r = this.size; ; r *= 2) {
      const reach = Math.min(r, maxR);
      const found = this.within(px, py, reach);
      if (found.length >= k || reach >= maxR) {
        const d = (i: number) => (this.x[i]! - px) ** 2 + (this.y[i]! - py) ** 2;
        return found.sort((i, j) => d(i) - d(j)).slice(0, k);
      }
    }
  }
}

/** A raster: w by h cells of `size` meters with its corner at (x0, y0). */
export type Raster = { w: number; h: number; size: number; x0: number; y0: number };

const FAR = 1e12;

/** Squared distance (in cells) from each cell to the nearest marked cell (Felzenszwalb and Huttenlocher). */
export function distanceSquared(marked: Uint8Array, w: number, h: number): Float64Array {
  const out = new Float64Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = marked[i] ? 0 : FAR;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const line = (start: number, step: number, len: number) => {
    for (let q = 0; q < len; q++) f[q] = out[start + q * step]!;
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s: number;
      do {
        const p = v[k]!;
        s = (f[q]! + q * q - (f[p]! + p * p)) / (2 * q - 2 * p);
      } while (s <= z[k]! && --k >= 0);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1]! < q) k++;
      out[start + q * step] = (q - v[k]!) ** 2 + f[v[k]!]!;
    }
  };
  for (let c = 0; c < w; c++) line(c, w, h);
  for (let r = 0; r < h; r++) line(r * w, 1, w);
  return out;
}

/** Connected groups of marked cells. Returns a group number per cell (-1 outside) and the group sizes. */
export function components(marked: Uint8Array, w: number, h: number, corners = false) {
  const group = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let s = 0; s < marked.length; s++) {
    if (!marked[s] || group[s] !== -1) continue;
    const id = sizes.length;
    let size = 0;
    group[s] = id;
    stack.push(s);
    while (stack.length > 0) {
      const i = stack.pop()!;
      size++;
      const c = i % w;
      const r = (i - c) / w;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if ((dr === 0 && dc === 0) || (!corners && dr !== 0 && dc !== 0)) continue;
          const cc = c + dc;
          const rr = r + dr;
          if (cc < 0 || rr < 0 || cc >= w || rr >= h) continue;
          const j = rr * w + cc;
          if (marked[j] && group[j] === -1) {
            group[j] = id;
            stack.push(j);
          }
        }
      }
    }
    sizes.push(size);
  }
  return { group, sizes };
}

/** The outer boundary of the marked cells, as cell corners, counter-clockwise. The biggest loop wins. */
export function traceOutline(marked: Uint8Array, w: number, h: number): XY[] {
  const at = (c: number, r: number) => c >= 0 && r >= 0 && c < w && r < h && marked[r * w + c] === 1;
  // Directed cell sides with the marked cell on the left.
  const next = new Map<number, number[]>();
  const id = (c: number, r: number) => r * (w + 1) + c;
  const side = (c1: number, r1: number, c2: number, r2: number) => {
    const k = id(c1, r1);
    const list = next.get(k);
    if (list) list.push(id(c2, r2));
    else next.set(k, [id(c2, r2)]);
  };
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      if (!at(c, r)) continue;
      if (!at(c, r - 1)) side(c, r, c + 1, r);
      if (!at(c + 1, r)) side(c + 1, r, c + 1, r + 1);
      if (!at(c, r + 1)) side(c + 1, r + 1, c, r + 1);
      if (!at(c - 1, r)) side(c, r + 1, c, r);
    }
  }
  let best: XY[] = [];
  let bestArea = 0;
  for (const start of [...next.keys()]) {
    if (!next.get(start)?.length) continue;
    const loop: XY[] = [];
    let k = start;
    do {
      loop.push([k % (w + 1), Math.floor(k / (w + 1))]);
      const options = next.get(k);
      const to = options?.pop();
      if (to === undefined) break;
      k = to;
    } while (k !== start);
    const area = polygonArea(loop);
    if (area > bestArea) {
      best = loop;
      bestArea = area;
    }
  }
  return best;
}

/** Signed area; positive when counter-clockwise. */
export function polygonArea(p: readonly XY[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i]!;
    const [x2, y2] = p[(i + 1) % p.length]!;
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

export function insidePolygon(p: readonly XY[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]!;
    const [xj, yj] = p[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function dpOpen(p: readonly XY[], tol: number): XY[] {
  if (p.length < 3) return [...p];
  const a = p[0]!;
  const b = p[p.length - 1]!;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  let far = 0;
  let at = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = Math.abs((b[0] - a[0]) * (p[i]![1] - a[1]) - (b[1] - a[1]) * (p[i]![0] - a[0])) / len;
    if (d > far) {
      far = d;
      at = i;
    }
  }
  if (far <= tol) return [a, b];
  return [...dpOpen(p.slice(0, at + 1), tol).slice(0, -1), ...dpOpen(p.slice(at), tol)];
}

/** Drops corners that don't matter from a closed outline (Douglas-Peucker). */
export function simplifyLoop(p: readonly XY[], tol: number): XY[] {
  if (p.length < 4) return [...p];
  // Start from two far-apart corners so the split points are real corners.
  let i0 = 0;
  p.forEach((q, i) => {
    if (q[0] + q[1] < p[i0]![0] + p[i0]![1]) i0 = i;
  });
  const r = [...p.slice(i0), ...p.slice(0, i0)];
  let i1 = 0;
  r.forEach((q, i) => {
    const d = (k: number) => Math.hypot(r[k]![0] - r[0]![0], r[k]![1] - r[0]![1]);
    if (d(i) > d(i1)) i1 = i;
    void q;
  });
  return [...dpOpen(r.slice(0, i1 + 1), tol).slice(0, -1), ...dpOpen([...r.slice(i1), r[0]!], tol).slice(0, -1)];
}
