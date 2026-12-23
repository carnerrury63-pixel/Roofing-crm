import type { Plane, PointCloud, XY } from "../src/index.js";

/**
 * Made-up roofs with exact, known sizes, sampled the way a plane-mounted laser would.
 * They test the arithmetic. They say nothing about accuracy on real houses.
 */
export type Shape = {
  name: string;
  /** Height of the roof at a spot, or null off the roof. */
  z: (x: number, y: number) => number | null;
  box: [number, number, number, number];
  /** Exact answers, feet and square feet. */
  truth: { area: number; ridge: number; hip: number; valley: number; eave: number; rake: number; facets: number };
};

const FT = 1 / 0.3048;
const f = (rise: number) => Math.sqrt(1 + (rise / 12) ** 2);

export function gable(L: number, W: number, rise: number): Shape {
  const m = rise / 12;
  return {
    name: `gable ${rise}/12`,
    box: [0, 0, L, W],
    z: (x, y) => (x < 0 || y < 0 || x > L || y > W ? null : 5 + m * Math.min(y, W - y)),
    truth: {
      area: L * W * f(rise) * FT * FT,
      ridge: L * FT,
      hip: 0,
      valley: 0,
      eave: 2 * L * FT,
      rake: 2 * W * f(rise) * FT,
      facets: 2,
    },
  };
}

export function hip(L: number, W: number, rise: number): Shape {
  const m = rise / 12;
  return {
    name: `hip ${rise}/12`,
    box: [0, 0, L, W],
    z: (x, y) => (x < 0 || y < 0 || x > L || y > W ? null : 5 + m * Math.min(y, W - y, x, L - x)),
    truth: {
      area: L * W * f(rise) * FT * FT,
      ridge: (L - W) * FT,
      hip: 4 * (W / 2) * Math.sqrt(2 + m * m) * FT,
      valley: 0,
      eave: 2 * (L + W) * FT,
      rake: 0,
      facets: 4,
    },
  };
}

/** A long gable with a narrower gable wing running out of its south side: two valleys. */
export function crossGable(L: number, W: number, wing: number, out: number, rise: number): Shape {
  const m = rise / 12;
  const x0 = L * 0.25;
  const x1 = x0 + wing;
  return {
    name: `cross gable ${rise}/12`,
    box: [0, -out, L, W],
    z: (x, y) => {
      const main = x >= 0 && x <= L && y >= 0 && y <= W ? 5 + m * Math.min(y, W - y) : -Infinity;
      const arm = x >= x0 && x <= x1 && y >= -out && y <= W / 2 ? 5 + m * Math.min(x - x0, x1 - x) : -Infinity;
      const z = Math.max(main, arm);
      return z === -Infinity ? null : z;
    },
    truth: {
      area: (L * W + wing * out) * f(rise) * FT * FT,
      ridge: (L + out + wing / 2) * FT,
      hip: 0,
      valley: 2 * (wing / 2) * Math.sqrt(2 + m * m) * FT,
      eave: (2 * L - wing + 2 * out) * FT,
      rake: (2 * W + wing) * f(rise) * FT,
      facets: 4,
    },
  };
}

/** A gable house with a lower gable garage on its east end, one roof stepping down to the other. */
export function houseAndGarage(rise: number): Shape {
  const m = rise / 12;
  const [L, W, G] = [14, 10, 7];
  return {
    name: `house with lower garage ${rise}/12`,
    box: [0, 0, L + G, W],
    z: (x, y) => {
      if (y < 0 || y > W || x < 0 || x > L + G) return null;
      return (x <= L ? 6 : 4.2) + m * Math.min(y, W - y);
    },
    truth: {
      area: (L + G) * W * f(rise) * FT * FT,
      ridge: (L + G) * FT,
      hip: 0,
      valley: 0,
      eave: 2 * (L + G) * FT,
      rake: 3 * W * f(rise) * FT,
      facets: 4,
    },
  };
}

/** A hip house with a front gable wing and a lower gable garage whose peak rises past the house's eave. */
export function mixedHouse(garage = 3.6): Shape {
  const m = 8 / 12;
  const g = 0.5;
  const w = 0.8;
  const slope = (v: number) => Math.sqrt(1 + v * v);
  return {
    name: "hip house, gable wing, lower garage",
    box: [0, -5, 27, 12],
    z: (x, y) => {
      const main = x >= 0 && x <= 20 && y >= 0 && y <= 12 ? 5 + m * Math.min(y, 12 - y, x, 20 - x) : -99;
      const wing = x >= 3 && x <= 10 && y >= -5 && y <= 6 ? 5 + w * Math.min(x - 3, 10 - x) : -99;
      const side = x > 20 && x <= 27 && y >= 1 && y <= 10 ? garage + g * Math.min(y - 1, 10 - y) : -99;
      const z = Math.max(main, wing, side);
      return z === -99 ? null : z;
    },
    truth: {
      // The wing covers a triangle of the main roof 7 m wide and 3.5 * w / m = 4.2 m deep.
      area: ((20 * 12 - (7 * 4.2) / 2) * slope(m) + (7 * 5 + (7 * 4.2) / 2) * slope(w) + 7 * 9 * slope(g)) * FT * FT,
      ridge: (8 + 5 + 4.2 + 7) * FT,
      hip: 4 * 6 * Math.sqrt(2 + m * m) * FT,
      valley: 2 * Math.hypot(3.5, 4.2, 3.5 * w) * FT,
      eave: (20 + 13 + 2 * 12 + 2 * 5 + 2 * 7) * FT,
      rake: (7 * slope(w) + 9 * slope(g)) * FT,
      facets: 8,
    },
  };
}

/** One long south slope with two north sections whose ridges sit `apart` meters out of line, as on many ranch houses. */
export function twoRidges(apart: number): Shape {
  const m = 5 / 12;
  return {
    name: "two ridges out of line",
    box: [0, -7, 22, 9],
    z: (x, y) => {
      if (x < 0 || x > 22 || y < -7) return null;
      const top = x < 9 ? 0 : apart;
      if (y <= top) return 6 + m * y;
      return y > top + (x < 9 ? 5 : 7) ? null : 6 + m * top - m * (y - top);
    },
    truth: {
      area: (9 * 12 + 13 * (14 + apart)) * f(5) * FT * FT,
      ridge: 22 * FT,
      hip: 0,
      valley: 0,
      eave: 44 * FT,
      rake: 0,
      facets: 3,
    },
  };
}

/** A long ranch house: ridges out of line and two gables facing front, like a lot of 1970s Tennessee homes. */
export function ranch(o: { apart: number; wings: [number, number][]; out: number; west: number; east: number }): Shape {
  const m = 5 / 12;
  const L = o.west + o.east;
  const slope = f(5);
  const covered = o.wings.reduce((s, [, w]) => s + w, 0);
  return {
    name: "ranch with two front gables",
    box: [0, -7 - o.out, L, o.apart + 7],
    z: (x, y) => {
      const top = x < o.west ? 0 : o.apart;
      const deep = x < o.west ? 5 : 7;
      let z = -99;
      if (x >= 0 && x <= L && y >= -7 && y <= top + deep) z = 6 - m * (y > top ? y - 2 * top : -y);
      for (const [at, w] of o.wings) {
        if (x >= at && x <= at + w && y >= -7 - o.out && y <= 0) {
          z = Math.max(z, 6 - 7 * m + m * Math.min(x - at, at + w - x));
        }
      }
      return z === -99 ? null : z;
    },
    truth: {
      area: (o.west * 12 + o.east * (14 + o.apart) + covered * o.out) * slope * FT * FT,
      ridge: (L + o.wings.reduce((s, [, w]) => s + o.out + w / 2, 0)) * FT,
      hip: 0,
      valley: o.wings.reduce((s, [, w]) => s + w * Math.sqrt(2 + m * m), 0) * FT,
      eave: (2 * L - covered + 4 * o.out) * FT,
      // Ends of the house, the wings' fronts, and the taller east roof's edge above the west one.
      rake: (12 + 14 + o.apart + covered + 7 + o.apart) * slope * FT,
      facets: 3 + 2 * o.wings.length,
    },
  };
}

export function flat(L: number, W: number): Shape {
  return {
    name: "low slope",
    box: [0, 0, L, W],
    z: (x, y) => (x < 0 || y < 0 || x > L || y > W ? null : 4 + 0.02 * y),
    truth: {
      area: L * W * Math.sqrt(1 + 0.0004) * FT * FT,
      ridge: 0,
      hip: 0,
      valley: 0,
      eave: 2 * (L + W) * FT,
      rake: 0,
      facets: 1,
    },
  };
}

export function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Laser points over a shape and the yard around it, turned by `deg` and moved. */
export function scan(
  shape: Shape,
  o: {
    density: number;
    deg: number;
    seed: number;
    noise?: number;
    blur?: number;
    at?: XY;
    yard?: number;
    beam?: number;
  },
): PointCloud {
  const rnd = random(o.seed);
  const normal = () => Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const [cos, sin] = [Math.cos((o.deg * Math.PI) / 180), Math.sin((o.deg * Math.PI) / 180)];
  const yard = o.yard ?? 8;
  const [bx0, by0, bx1, by1] = shape.box;
  const [x0, y0, x1, y1] = [bx0 - yard, by0 - yard, bx1 + yard, by1 + yard];
  const [mx, my] = [(bx0 + bx1) / 2, (by0 + by1) / 2];
  const [ax, ay] = o.at ?? [0, 0];
  const n = Math.round((x1 - x0) * (y1 - y0) * o.density);
  const out: PointCloud = {
    x: new Float64Array(n),
    y: new Float64Array(n),
    z: new Float64Array(n),
    cls: new Uint8Array(n),
    last: new Uint8Array(n).fill(1),
  };
  for (let i = 0; i < n; i++) {
    const x = x0 + rnd() * (x1 - x0);
    const y = y0 + rnd() * (y1 - y0);
    let z = shape.z(x, y);
    // A real beam is a spot a foot or so wide. Half on the roof, it hits the roof first and the yard last.
    let split = false;
    if (o.beam !== undefined) {
      let on = 0;
      let sum = 0;
      for (let k = 0; k < 12; k++) {
        const r = o.beam * Math.sqrt((k + 0.5) / 12);
        const h = shape.z(x + r * Math.cos(k * 2.4), y + r * Math.sin(k * 2.4));
        if (h !== null) {
          on++;
          sum += h;
        }
      }
      if (on < 2) z = null;
      else {
        z ??= sum / on;
        split = on < 11;
      }
    }
    if (split) out.last[i] = 0;
    const [u, v] = [x - mx + normal() * (o.blur ?? 0.03), y - my + normal() * (o.blur ?? 0.03)];
    out.x[i] = ax + u * cos - v * sin;
    out.y[i] = ay + u * sin + v * cos;
    out.z[i] = (z ?? 1) + normal() * (o.noise ?? 0.03);
    out.cls[i] = z === null ? 2 : 6;
  }
  return out;
}

export type { Plane };
