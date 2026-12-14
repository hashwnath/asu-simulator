// Shared flat local tangent-plane projection (kept in sync with src/world/projection.ts;
// tests/unit/projection.test.ts asserts both agree).
export const ORIGIN = { lat: 33.4212, lon: -111.9332 }; // Old Main / Palm Walk
export const BBOX = { south: 33.4125, west: -111.941, north: 33.4315, east: -111.922 };
export const M_PER_DEG_LAT = 111320;
export const M_PER_DEG_LON = 111320 * Math.cos((ORIGIN.lat * Math.PI) / 180);

/** lat/lon -> local meters. +X = East, -Z = North. */
export function toLocal(lat, lon) {
  return { x: (lon - ORIGIN.lon) * M_PER_DEG_LON, z: -(lat - ORIGIN.lat) * M_PER_DEG_LAT };
}
export function toLatLon(x, z) {
  return { lat: ORIGIN.lat - z / M_PER_DEG_LAT, lon: ORIGIN.lon + x / M_PER_DEG_LON };
}
export function bboxLocal() {
  const sw = toLocal(BBOX.south, BBOX.west);
  const ne = toLocal(BBOX.north, BBOX.east);
  return { minX: sw.x, maxX: ne.x, minZ: ne.z, maxZ: sw.z };
}
