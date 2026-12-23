import type { RoofFacet, RoofResult, XY } from "@reroof/roof";

type Face = {
  points: XY[];
  /** 0 (in shade) to 1 (facing the light). */
  light: number;
  /** Lines of equal height, one per foot of rise. */
  contours: [XY, XY][];
};

export type Roof3d = { faces: Face[]; shadow: XY[] };

const FOOT = 0.3048;
const heightAt = (f: RoofFacet, [x, y]: XY) => f.plane.a * x + f.plane.b * y + f.plane.c;

/** Where a level line crosses an outline, as pairs of points inside it. */
function levelLines(f: RoofFacet, level: number): [XY, XY][] {
  const cuts: XY[] = [];
  f.outline.forEach((p, i) => {
    const q = f.outline[(i + 1) % f.outline.length] ?? p;
    const [hp, hq] = [heightAt(f, p) - level, heightAt(f, q) - level];
    if (hp > 0 === hq > 0) return;
    const t = hp / (hp - hq);
    cuts.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  });
  // Along the line itself, cuts alternate in and out.
  const [dx, dy] = [-f.plane.b, f.plane.a];
  cuts.sort((p, q) => p[0] * dx + p[1] * dy - (q[0] * dx + q[1] * dy));
  const out: [XY, XY][] = [];
  for (let i = 0; i + 1 < cuts.length; i += 2) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    if (a && b) out.push([a, b]);
  }
  return out;
}

/**
 * The measured roof seen from above at an angle, true to scale in every direction. Only what was
 * measured is drawn: no walls, because the scan doesn't show them.
 */
export function roofIn3d(roof: RoofResult, width: number, height: number): Roof3d {
  const tilt = (38 * Math.PI) / 180;
  const heights = roof.facets.flatMap((f) => f.outline.map((p) => heightAt(f, p)));
  const base = Math.min(...heights);
  const biggest = [...roof.facets].sort(
    (p, q) => q.areaSqFt * (q.pitch > 1 ? 1 : 0) - p.areaSqFt * (p.pitch > 1 ? 1 : 0),
  )[0];
  const square = ((biggest?.facing ?? 0) * Math.PI) / 180;

  const view = (turn: number) => {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return {
      deep: ([x, y]: XY) => -x * s + y * c,
      see: ([x, y]: XY, z: number): XY => [
        x * c + y * s,
        (-x * s + y * c) * Math.sin(tilt) + (z - base) * Math.cos(tilt),
      ],
    };
  };
  const areaOf = (p: XY[]) =>
    p.reduce((sum, a, i) => {
      const b = p[(i + 1) % p.length] ?? a;
      return sum + a[0] * b[1] - b[0] * a[1];
    }, 0) / 2;
  // Of the four corner views, the one that shows the most roof.
  let turn = 0;
  let most = -Infinity;
  for (let k = 0; k < 4; k++) {
    const t = -square + (k * Math.PI) / 2 + (32 * Math.PI) / 180;
    const v = view(t);
    const shown = roof.facets.map((f) => areaOf(f.outline.map((p) => v.see(p, heightAt(f, p)))));
    const score = shown.reduce((sum, a) => sum + Math.sqrt(Math.max(0, a)), 0);
    if (score > most) {
      most = score;
      turn = t;
    }
  }
  const v = view(turn);

  const drop = base - 2.4;
  const raw = [
    ...roof.facets.flatMap((f) => f.outline.map((p) => v.see(p, heightAt(f, p)))),
    ...roof.outline.map((p) => v.see(p, drop)),
  ];
  const [xs, ys] = [raw.map((p) => p[0]), raw.map((p) => p[1])];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.min(width / (x1 - x0 || 1), height / (y1 - y0 || 1));
  // Paper coordinates: down is positive.
  const fit = ([x, y]: XY): XY => [
    (width - (x1 - x0) * k) / 2 + (x - x0) * k,
    (height - (y1 - y0) * k) / 2 + (y1 - y) * k,
  ];
  const put = (f: RoofFacet, p: XY): XY => fit(v.see(p, heightAt(f, p)));

  // Light from the upper left of the picture.
  const sun = [
    -0.55 * Math.cos(turn) - 0.35 * -Math.sin(turn),
    -0.55 * Math.sin(turn) - 0.35 * Math.cos(turn),
    0.76,
  ] as const;
  const far = (f: RoofFacet) => f.outline.reduce((sum, p) => sum + v.deep(p), 0) / f.outline.length;
  const faces = [...roof.facets]
    // Farther surfaces first, and lower before higher, so nearer ones cover them.
    .sort((p, q) => far(q) - far(p) || heightAt(p, p.label) - heightAt(q, q.label))
    .map((f): Face => {
      const n = Math.hypot(f.plane.a, f.plane.b, 1);
      const dot = (-f.plane.a * sun[0] - f.plane.b * sun[1] + sun[2]) / n;
      const own = f.outline.map((p) => heightAt(f, p));
      const contours: [XY, XY][] = [];
      if (f.pitch >= 0.5) {
        for (let n = Math.ceil((Math.min(...own) - base) / FOOT); base + n * FOOT < Math.max(...own); n++) {
          for (const [a, b] of levelLines(f, base + n * FOOT + 0.001)) contours.push([put(f, a), put(f, b)]);
        }
      }
      return { points: f.outline.map((p) => put(f, p)), light: Math.max(0, Math.min(1, dot)), contours };
    });
  return { faces, shadow: roof.outline.map((p) => fit(v.see(p, drop))) };
}
