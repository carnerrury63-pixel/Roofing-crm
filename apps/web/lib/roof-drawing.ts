import type { EdgeKind, RoofResult, XY } from "@reroof/roof";

/** One color per kind of line, the same on screen and on paper. */
export const EDGE_STYLE: Record<EdgeKind, { label: string; color: string; dash?: number[] }> = {
  ridge: { label: "Ridge", color: "#dc2626" },
  hip: { label: "Hip", color: "#d97706" },
  valley: { label: "Valley", color: "#2563eb", dash: [5, 3] },
  eave: { label: "Eave", color: "#16a34a" },
  rake: { label: "Rake", color: "#9333ea" },
  transition: { label: "Pitch change", color: "#0891b2", dash: [2, 2] },
  step: { label: "Roof to wall / step", color: "#64748b", dash: [3, 3] },
};

/** Fits a roof into a box, north up, y growing downward (as SVG draws). */
export function fitRoof(roof: Pick<RoofResult, "outline">, width: number, height: number, pad: number) {
  const xs = roof.outline.map((p) => p[0]);
  const ys = roof.outline.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const k = Math.min((width - 2 * pad) / (x1 - x0 || 1), (height - 2 * pad) / (y1 - y0 || 1));
  const ox = (width - (x1 - x0) * k) / 2;
  const oy = (height - (y1 - y0) * k) / 2;
  return ([x, y]: XY): XY => [ox + (x - x0) * k, oy + (y1 - y) * k];
}

export const pathOf = (points: readonly XY[]) =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("") + "Z";

/** 41.6 becomes 41' 7". */
export function feetInches(ft: number): string {
  const inches = Math.round(ft * 12);
  return inches % 12 ? `${Math.floor(inches / 12)}' ${inches % 12}"` : `${inches / 12}'`;
}

export const wholeNumber = (n: number) => Math.round(n).toLocaleString("en-US");
