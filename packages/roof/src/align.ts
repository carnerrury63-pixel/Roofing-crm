import { insidePolygon } from "./grid.js";
import type { RoofResult, XY } from "./types.js";

/** A photo's brightness: rows from the north, `radius` meters from the middle to each side. */
export type GrayPhoto = { data: ArrayLike<number>; size: number; radius: number };

export type PhotoShift = {
  /** Add this to a measured spot (meters east, north) to land on the same spot in the photo. */
  x: number;
  y: number;
  /** How well the sunny and shaded sides match, 0 to 1. */
  fit: number;
};

/** Free aerial photos can sit several meters off; farther than this is more likely a false match. */
const REACH = 5;

/**
 * Slides the measured roof over the photo until its sunny and shaded sides line up. For any one sun,
 * how bright a surface looks depends only on its tilt, so a true match explains the brightness and a
 * wrong one doesn't. Only the picture moves: measurements never come from it. Null when nothing stands out.
 */
export function alignPhoto(roof: Pick<RoofResult, "facets">, photo: GrayPhoto): PhotoShift | null {
  const { size, radius } = photo;
  const spots: { p: XY; a: number; b: number }[] = [];
  const all = roof.facets.flatMap((f) => f.outline);
  if (all.length === 0) return null;
  const [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const step = Math.max(0.4, Math.sqrt(((x1 - x0) * (y1 - y0)) / 3000));
  for (let x = x0 + step / 2; x < x1; x += step) {
    for (let y = y0 + step / 2; y < y1; y += step) {
      const f = roof.facets.find((g) => insidePolygon(g.outline, x, y));
      if (!f) continue;
      const k = 1 / Math.hypot(f.plane.a, f.plane.b, 1);
      spots.push({ p: [x, y], a: f.plane.a * k, b: f.plane.b * k });
    }
  }
  if (spots.length < 60) return null;

  const at = (x: number, y: number) => {
    const c = Math.floor(((x + radius) / (2 * radius)) * size);
    const r = Math.floor(((radius - y) / (2 * radius)) * size);
    return c < 0 || r < 0 || c >= size || r >= size ? NaN : photo.data[r * size + c]!;
  };
  /** How much of the brightness the tilt explains (R squared of a two-variable fit). */
  const match = (dx: number, dy: number) => {
    let [n, sa, sb, sv, aa, bb, ab, av, bv, vv] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const { p, a, b } of spots) {
      const v = at(p[0] + dx, p[1] + dy);
      if (!(v >= 0)) continue;
      n++;
      sa += a;
      sb += b;
      sv += v;
      aa += a * a;
      bb += b * b;
      ab += a * b;
      av += a * v;
      bv += b * v;
      vv += v * v;
    }
    if (n < spots.length * 0.7) return 0;
    aa -= (sa * sa) / n;
    bb -= (sb * sb) / n;
    ab -= (sa * sb) / n;
    av -= (sa * sv) / n;
    bv -= (sb * sv) / n;
    vv -= (sv * sv) / n;
    const det = aa * bb - ab * ab;
    if (vv / n < 9) return 0;
    if (det > 1e-4 * (aa + bb) ** 2) return (av * (av * bb - bv * ab) + bv * (bv * aa - av * ab)) / det / vv;
    // A plain gable tilts only one way.
    const [ca, cb] = aa > bb ? [aa, ab] : [ab, bb];
    const len = Math.hypot(ca, cb) || 1;
    const [ua, ub] = [ca / len, cb / len];
    const uu = ua * ua * aa + 2 * ua * ub * ab + ub * ub * bb;
    return uu <= 0 ? 0 : (ua * av + ub * bv) ** 2 / uu / vv;
  };

  const grid: { dx: number; dy: number; fit: number }[] = [];
  for (let dx = -REACH; dx <= REACH; dx += 0.5) {
    for (let dy = -REACH; dy <= REACH; dy += 0.5) {
      // Between two equal matches, the smaller move wins.
      if (Math.hypot(dx, dy) <= REACH) grid.push({ dx, dy, fit: match(dx, dy) - 0.004 * Math.hypot(dx, dy) });
    }
  }
  let best = grid.reduce((p, q) => (q.fit > p.fit ? q : p));
  for (const s of [0.25, 0.125]) {
    const from = best;
    for (const i of [-1, 0, 1]) {
      for (const j of [-1, 0, 1]) {
        const [dx, dy] = [from.dx + i * s, from.dy + j * s];
        const fit = match(dx, dy) - 0.004 * Math.hypot(dx, dy);
        if (fit > best.fit) best = { dx, dy, fit };
      }
    }
  }
  const edge = Math.hypot(best.dx, best.dy) > REACH - 0.6;
  const rival = Math.max(0, ...grid.filter((g) => Math.hypot(g.dx - best.dx, g.dy - best.dy) > 2.5).map((g) => g.fit));
  if (best.fit < 0.35 || edge || best.fit - rival < 0.04) return null;
  return {
    x: Math.round(best.dx * 100) / 100,
    y: Math.round(best.dy * 100) / 100,
    fit: Math.round(best.fit * 100) / 100,
  };
}
