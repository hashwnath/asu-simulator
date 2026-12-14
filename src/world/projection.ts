/**
 * Flat local tangent-plane projection anchored at Old Main / Palm Walk.
 * +X = East, -Z = North, +Y = Up. Units: meters.
 */
export const ORIGIN = { lat: 33.4212, lon: -111.9332 } as const;
export const BBOX = { south: 33.4125, west: -111.941, north: 33.4315, east: -111.922 } as const;
export const M_PER_DEG_LAT = 111320;
export const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

export interface LocalPoint { x: number; z: number }
export interface LatLon { lat: number; lon: number }

export function toLocal(lat: number, lon: number): LocalPoint {
  return { x: (lon - ORIGIN.lon) * M_PER_DEG_LON, z: -(lat - ORIGIN.lat) * M_PER_DEG_LAT };
}

export function toLatLon(x: number, z: number): LatLon {
  return { lat: ORIGIN.lat - z / M_PER_DEG_LAT, lon: ORIGIN.lon + x / M_PER_DEG_LON };
}

export function bboxLocal(): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const sw = toLocal(BBOX.south, BBOX.west);
  const ne = toLocal(BBOX.north, BBOX.east);
  return { minX: sw.x, maxX: ne.x, minZ: ne.z, maxZ: sw.z };
}
