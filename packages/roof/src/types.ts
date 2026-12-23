/** Points around a property: meters east (x) and north (y) of the address, meters up (z). */
export type PointCloud = {
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** LAS class: 2 ground, 3-5 vegetation, 6 building, 1 unclassified. */
  cls: Uint8Array;
  /** 1 when this was the last thing that laser pulse hit (a roof, not a branch above it). */
  last: Uint8Array;
};

export type XY = [number, number];

/** One roof surface: z = a*x + b*y + c, in meters. */
export type Plane = { a: number; b: number; c: number };

export type EdgeKind = "ridge" | "hip" | "valley" | "eave" | "rake" | "transition" | "step";

export type RoofEdge = {
  kind: EdgeKind;
  /** True (sloped) length. */
  lengthFt: number;
  /** Plan view, meters. */
  from: XY;
  to: XY;
};

export type RoofFacet = {
  id: string;
  areaSqFt: number;
  /** Rise per 12 of run, one decimal. */
  pitch: number;
  /** Compass direction the water runs, degrees. */
  facing: number;
  outline: XY[];
  label: XY;
  /** The surface itself, for 3D views: height = a*east + b*north + c, meters above the scan's zero. */
  plane: Plane;
};

/**
 * There is deliberately no "high confidence" level. It can only be added once the engine has
 * been checked against enough independently measured roofs (docs/roof-engine.md).
 */
export type ScanGrade = "review" | "insufficient";

export type RoofResult = {
  grade: ScanGrade;
  /** Plain-words reasons a person should look closer. */
  flags: string[];
  areaSqFt: number;
  /** Flat, overhead area. */
  planSqFt: number;
  /** A second, simpler estimate of the area, only to catch big mistakes. */
  crossCheckSqFt: number;
  /** The pitch covering the most area, whole number per 12. */
  mainPitch: number;
  lowSlopeSqFt: number;
  steepSqFt: number;
  lengthsFt: Record<EdgeKind, number>;
  facets: RoofFacet[];
  edges: RoofEdge[];
  outline: XY[];
  pointsPerSqM: number;
};

/** One roof found near the address. Number 1 is the closest. */
export type FoundBuilding = { number: number; distanceM: number; roof: RoofResult };
