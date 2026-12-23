/** WGS84. */
const A = 6378137;
const E2 = 0.00669437999014;
const RAD = Math.PI / 180;

export type LonLat = { lon: number; lat: number };

/** Web Mercator meters, the map grid the public laser scans are stored in. */
export function toMercator({ lon, lat }: LonLat): [number, number] {
  return [A * lon * RAD, A * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))];
}

export function fromMercator(x: number, y: number): LonLat {
  return { lon: x / A / RAD, lat: (2 * Math.atan(Math.exp(y / A)) - Math.PI / 2) / RAD };
}

/**
 * Real meters per Web Mercator meter, east and north. Web Mercator stretches everything away from
 * the equator: in Tennessee a roof measured straight off it would come out over 50% too big.
 */
export function mercatorScale(lat: number): { east: number; north: number } {
  const s = Math.sin(lat * RAD);
  const c = Math.cos(lat * RAD);
  const n = A / Math.sqrt(1 - E2 * s * s);
  const m = (A * (1 - E2)) / (1 - E2 * s * s) ** 1.5;
  return { east: (n * c) / A, north: (m * c) / A };
}

/** A spot some true meters east and north of another. */
export function moved(at: LonLat, east: number, north: number): LonLat {
  const [x, y] = toMercator(at);
  const scale = mercatorScale(at.lat);
  return fromMercator(x + east / scale.east, y + north / scale.north);
}
