import { describe, expect, it } from "vitest";
import { measureRoof } from "../src/index.js";
import { crossGable, flat, gable, hip, houseAndGarage, mixedHouse, twoRidges, scan, type Shape } from "./shapes.js";

/** These check the arithmetic on invented roofs. They are not evidence of accuracy on real houses. */
const SHAPES: Shape[] = [
  gable(18, 11, 6),
  gable(14, 9, 12),
  hip(18, 12, 5),
  hip(16, 11, 9),
  crossGable(20, 12, 8, 5, 7),
  crossGable(22, 11, 7, 4, 4),
  houseAndGarage(6),
  flat(16, 10),
];
const measure = (shape: Shape, density: number, seed: number) => {
  const cloud = scan(shape, { density, deg: seed * 23, seed });
  return measureRoof(
    cloud,
    [...cloud.cls.keys()].filter((i) => cloud.cls[i] === 6),
  );
};

describe.each(SHAPES.map((s) => [s.name, s] as const))("%s", (_name, shape) => {
  it("gets the area, surfaces and every kind of edge right from a dense scan", () => {
    for (const seed of [1, 2, 3]) {
      const r = measure(shape, 20, seed)!;
      expect(Math.abs(r.areaSqFt / shape.truth.area - 1)).toBeLessThan(0.015);
      expect(r.facets).toHaveLength(shape.truth.facets);
      expect(r.facets.reduce((s, f) => s + f.areaSqFt, 0)).toBeCloseTo(r.areaSqFt, 3);
      for (const k of ["ridge", "hip", "valley", "eave", "rake"] as const) {
        expect(Math.abs(r.lengthsFt[k] - shape.truth[k]), `${k} seed ${seed}`).toBeLessThan(
          Math.max(3.3, shape.truth[k] * 0.04),
        );
      }
    }
  });
  it("stays close from a thinner scan, and never calls it verified", () => {
    for (const seed of [1, 2, 3]) {
      const r = measure(shape, 8, seed)!;
      expect(Math.abs(r.areaSqFt / shape.truth.area - 1)).toBeLessThan(0.025);
      expect(["review", "insufficient"]).toContain(r.grade);
    }
  });
});

it("keeps each surface's height right after turning the house back to true north", () => {
  const cloud = scan(gable(18, 11, 6), { density: 20, deg: 37, seed: 5 });
  const r = measureRoof(
    cloud,
    [...cloud.cls.keys()].filter((i) => cloud.cls[i] === 6),
  )!;
  // The ridge is where both surfaces are 5 m plus half the width at 6/12: 7.75 m.
  const ridge = r.edges.find((e) => e.kind === "ridge")!;
  for (const f of r.facets) {
    expect(f.plane.a * ridge.from[0] + f.plane.b * ridge.from[1] + f.plane.c).toBeCloseTo(7.75, 1);
  }
});

it("doesn't invent a valley where a lower garage meets the house", () => {
  for (const seed of [1, 2, 3]) {
    const shape = mixedHouse();
    const r = measure(shape, 14, seed)!;
    expect(Math.abs(r.areaSqFt / shape.truth.area - 1)).toBeLessThan(0.015);
    expect(r.facets).toHaveLength(8);
    // The garage's two surfaces are 7 m by 4.5 m each at 6/12.
    const garage = r.facets.filter((f) => Math.round(f.pitch) === 6);
    for (const f of garage) expect(Math.abs(f.areaSqFt / 379 - 1)).toBeLessThan(0.05);
    expect(Math.abs(r.lengthsFt.valley - shape.truth.valley)).toBeLessThan(6);
    expect(Math.abs(r.lengthsFt.hip - shape.truth.hip)).toBeLessThan(6);
  }
});

it("counts both ridges when they don't line up, instead of calling one an eave", () => {
  for (const apart of [0.8, 1.5, 2]) {
    for (const density of [5, 9]) {
      const shape = twoRidges(apart);
      const r = measure(shape, density, 2)!;
      expect(Math.abs(r.lengthsFt.ridge - shape.truth.ridge), `${apart} m at ${density}`).toBeLessThan(5);
      expect(Math.abs(r.lengthsFt.eave - shape.truth.eave)).toBeLessThan(9);
      expect(Math.abs(r.areaSqFt / shape.truth.area - 1)).toBeLessThan(0.03);
    }
  }
});

describe("when the data is poor", () => {
  it("warns about thin points", () => {
    const r = measure(gable(18, 11, 6), 3, 2)!;
    expect(r.flags.join(" ")).toContain("thin");
  });
  it("won't stand behind a roof half hidden from the laser", () => {
    const cloud = scan(gable(18, 11, 6), { density: 10, deg: 0, seed: 4 });
    // A tree hides a patch in the middle of the roof.
    const ids = [...cloud.cls.keys()].filter(
      (i) => cloud.cls[i] === 6 && Math.hypot(cloud.x[i]! - 1, cloud.y[i]!) > 3.6,
    );
    const r = measureRoof(cloud, ids)!;
    expect(r.flags.join(" ")).toContain("no laser points");
  });
  it("returns nothing for a handful of points", () => {
    const cloud = scan(gable(18, 11, 6), { density: 10, deg: 0, seed: 4 });
    expect(measureRoof(cloud, [1, 2, 3])).toBeNull();
  });
});
