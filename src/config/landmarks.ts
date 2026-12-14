/**
 * The 8 hero landmarks. Lat/lon here are hand-placed approximations used when
 * the baked OSM data has no matching building. When `npm run data:build` runs
 * against live OpenStreetMap, buildings.json carries a `landmark` id on the
 * matching footprint and its real centroid overrides these defaults
 * (see resolveLandmarkCentroids in world/buildings.ts).
 */
export type LandmarkId =
  | 'oldMain' | 'palmWalk' | 'hayden' | 'memorialUnion'
  | 'gammage' | 'stadium' | 'fulton' | 'biodesign';

export interface LandmarkDef {
  id: LandmarkId;
  name: string;
  lat: number;
  lon: number;
  /** rotation about +Y in degrees */
  yaw: number;
  /** generic OSM buildings whose centroid lies within this radius (m) are replaced */
  clearRadius: number;
  /** zone label radius (m) */
  zoneRadius: number;
  /** regex matched against OSM `name` tags by the data baker */
  osmName: string;
  /** spawn offset from centroid for fast travel (local meters) */
  spawn: { dx: number; dz: number };
}

export const LANDMARKS: LandmarkDef[] = [
  { id: 'oldMain', name: 'Old Main', lat: 33.42156, lon: -111.93282, yaw: 0, clearRadius: 28, zoneRadius: 85,
    osmName: '^Old Main$', spawn: { dx: 0, dz: 64 } },
  { id: 'palmWalk', name: 'Palm Walk', lat: 33.41868, lon: -111.93339, yaw: 0, clearRadius: 0, zoneRadius: 30,
    osmName: '^Palm Walk$', spawn: { dx: 0, dz: -300 } },
  { id: 'hayden', name: 'Hayden Library', lat: 33.41940, lon: -111.93245, yaw: 0, clearRadius: 40, zoneRadius: 70,
    osmName: 'Hayden Library', spawn: { dx: 0, dz: -60 } },
  { id: 'memorialUnion', name: 'Memorial Union', lat: 33.41779, lon: -111.93245, yaw: 0, clearRadius: 45, zoneRadius: 70,
    osmName: '^Memorial Union', spawn: { dx: 0, dz: 55 } },
  { id: 'gammage', name: 'ASU Gammage', lat: 33.41581, lon: -111.93923, yaw: 0, clearRadius: 50, zoneRadius: 100,
    osmName: 'Gammage', spawn: { dx: 0, dz: 85 } },
  { id: 'stadium', name: 'Sun Devil Stadium & "A" Mountain', lat: 33.4264, lon: -111.9326, yaw: 0, clearRadius: 185,
    zoneRadius: 260, osmName: 'Sun Devil Stadium|Mountain America Stadium', spawn: { dx: 50, dz: 160 } },
  { id: 'fulton', name: 'Fulton Engineering', lat: 33.42066, lon: -111.93826, yaw: 0, clearRadius: 55, zoneRadius: 115,
    osmName: 'Engineering Center|Brickyard|Tooker House|Engineering Research Center', spawn: { dx: 10, dz: 92 } },
  { id: 'biodesign', name: 'Biodesign Institute', lat: 33.42012, lon: -111.92717, yaw: 0, clearRadius: 50, zoneRadius: 95,
    osmName: 'Biodesign', spawn: { dx: -75, dz: 20 } },
];

/** Tempe Butte ("A" Mountain) summit, a fast-travel target. */
export const A_MOUNTAIN = { name: '"A" Mountain Summit', lat: 33.4285, lon: -111.9358 };
/** Position of the Gold "A" on the south slope of the butte. */
export const GOLD_A = { lat: 33.42775, lon: -111.93555 };

/** Palm Walk runs north-south from University Dr to the south mall. */
export const PALM_WALK_LINE = { north: { lat: 33.42192, lon: -111.93339 }, south: { lat: 33.41545, lon: -111.93339 } };
