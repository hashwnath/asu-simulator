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
// Centre of the OSM outline of the letter (way 1084112478, tourism=artwork "A"): it sits on the
// butte's south slope about 37 m below the summit, apex pointing up the slope.
export const GOLD_A = { lat: 33.42793, lon: -111.93600 };

/** Palm Walk runs north-south from University Dr to the south mall. */
export const PALM_WALK_LINE = { north: { lat: 33.42192, lon: -111.93339 }, south: { lat: 33.41545, lon: -111.93339 } };

/**
 * Shape of the "A" on Tempe Butte: reinforced concrete, built 1955. Fronteras Desk
 * gives 55 ft tall by 60 ft across (https://fronterasdesk.org/node/39042);
 * Wikipedia rounds to 60 ft (https://en.wikipedia.org/wiki/Tempe_Butte). Painted
 * ASU gold, whitewashed by incoming freshmen each fall, so the paint is a flag.
 * It lies flat on the hillside and follows it, only a few tens of cm proud of the
 * rock. stroke = leg width, relief = height of the painted top above the ground,
 * bump = amplitude of the uneven painted rock surface, embed = how far the side
 * walls reach below the ground (so the edges never float), edgeStep / edgeJitter
 * = spacing and sideways wobble of the ragged painted outline, meshStep = longest
 * triangle edge of the draped top (finer than the terrain grid).
 */
export const GOLD_A_SPEC = {
  height: 16.8, width: 18.3, stroke: 4.4, relief: 0.3, bump: 0.07, embed: 0.6,
  edgeStep: 0.7, edgeJitter: 0.1, meshStep: 1.0,
  paint: 'gold' as 'gold' | 'white',
};

/**
 * Palm Walk's centreline as mapped in OpenStreetMap (the "Palm Walk" ways in
 * public/data/paths.json), local metres. The hand-placed PALM_WALK_LINE above
 * sits about 62 m west of it and crosses Life Sciences, Murdock Hall, the
 * Student Pavilion and McCord Hall, so the hardscape and palms follow this path.
 * Starts at the south foot of the University Drive bridge, ends at the Sun
 * Devil Fitness Complex (about 0.39 mi).
 */
export const PALM_WALK_PATH: readonly (readonly [number, number])[] = [[43.4, -52], [44.2, 78.3], [44.4, 110.5], [44.5, 193.5], [45.6, 302.9], [45.5, 322.3], [47.4, 427.1], [47.4, 572]];
/** Cross malls where the palm rows break (local z ranges): Tyler Mall, Orange Mall. */
export const PALM_WALK_BREAKS: readonly (readonly [number, number])[] = [[93, 107], [306, 336]];

/**
 * Landmark colours. Hex values are estimates from the reference notes in
 * research-out/benchmark-and-rubric.md section 4 (to be resampled from licensed
 * photos). The PBR sets are normalised to these albedos, so keep them plausible.
 */
export const LM_COLORS = {
  // Old Main: red brick on Tempe Butte granite, red sandstone trim (Wikipedia, SAH Archipedia)
  OLD_MAIN_BRICK: '#8E3B2A',
  OLD_MAIN_BRICK_DARK: '#7A3124',
  GRANITE: '#8F857C',
  RED_SANDSTONE: '#A65A40',
  ROOF_METAL: '#5E6366',
  PORCH_PAINT: '#E6DECB',
  PORCH_FLOOR: '#8A7058',
  DOOR_WOOD: '#5A3A28',
  // Gammage: marblecrete with rose quartz aggregate, copper-coated tube arches (SAH Archipedia)
  GAMMAGE_ROSE: '#D7A99B',
  GAMMAGE_ROSE_DEEP: '#C48E80',
  GAMMAGE_ROOF: '#C9B9A6',
  GAMMAGE_COPPER: '#8A5A3B',
  GAMMAGE_GOLD: '#C9A04A',
  AGGREGATE: '#BDB2A2',
  REFLECTING_POOL: '#3F6F78',
  // Hayden Library: mid-century precast shell, 2020 canopies, PV roof, gold stair
  HAYDEN_PRECAST: '#CDBDA4',
  HAYDEN_PRECAST_SHADE: '#B7A68C',
  HAYDEN_CANOPY: '#3A3D40',
  PV_PANEL: '#263142',
  // Memorial Union (estimate: red-brown brick with precast bands)
  MU_BRICK: '#94503B',
  MU_PRECAST: '#D3C4AC',
  SHADE_FABRIC: '#EDE6DA',
  // Stadium and butte
  STADIUM_CONCRETE: '#B9B0A3',
  SEAT_MAROON: '#6E1A34',
  SEAT_GOLD: '#E0A92A',
  BUTTE_ROCK: '#4E4038',
  BUTTE_ROCK_CUT: '#6A5848',
  FIELD_GRASS: '#4F7A3A',
  FIELD_STRIPE: '#5C8A44',
  VIDEO_BOARD: '#1B1D22',
  A_GOLD: '#FFC627',
  A_WHITE: '#ECE9E2',
  // Fulton Center / engineering (Architekton: brick echoing Old Main, reflective green glass)
  FULTON_BRICK: '#9A4A35',
  FULTON_GREEN_GLASS: '#4F6E63',
  ENG_BRICK: '#A8705A',
  ENG_PRECAST: '#C8BCA8',
  PANEL_METAL: '#9EA3A6',
  PANEL_DARK: '#4D5357',
  SUNSHADE: '#B8BCBE',
  TOOKER_BRICK: '#9C5B45',
  // Biodesign C: perforated copper screen, reddish new, weathering brown (ZGF / ArchDaily)
  COPPER_NEW: '#B8734A',
  COPPER_AGED: '#6E4B3A',
  BIO_PANEL: '#D9D4CB',
  BIO_FRAME: '#5B6066',
  // Shared hardscape
  CONCRETE_PAVING: '#C9C1B4',
  BRICK_PAVER: '#A2604A',
  DG_PATH: '#B79C7C',
  LAWN: '#5F8048',
  LAMP_POLE: '#3B3631',
} as const;

type XZ = readonly [number, number];
export interface ShapeBuilding { name: string; h: number; kind: string; poly: readonly XZ[] }

/**
 * Real footprints (OpenStreetMap, baked into public/data/buildings.json) relative
 * to each landmark's reference point: the vertex mean of its largest matched
 * footprint, which is where resolveLandmarkCentroids() puts the landmark when the
 * data comes from OSM. Builders add lm.x / lm.z, so the lab (which uses the
 * hand-placed lat/lon above) shows the same building.
 */
export const LANDMARK_SHAPES = {
  oldMain: {
    footprint: [[-3.9, 15.5], [-3.9, 9.9], [0.9, 9.9], [0.9, 4.3], [-18.3, 4], [-18.4, 1.3], [-21.4, 1.2], [-21.4, -18.4], [-18.5, -18.2], [-18.6, -20.7], [20.8, -20.4], [20.8, -6.5], [25.4, -6.5], [25.4, 4.3], [4.9, 4.3], [4.9, 9.9], [10.5, 9.9], [10.5, 15.5]] as readonly XZ[],
    /** Old Main fountain: centre of the four OSM lawn quadrants north of the building. */
    fountain: [-2.7, -50.7] as XZ,
  },
  hayden: {
    footprint: [[27.8, 49.8], [-27.6, 49.9], [-27.8, -49.7], [27.6, -49.9]] as readonly XZ[],
    /** The 1989 underground concourse below Hayden Lawn, west of the tower. */
    concourse: [[-52, 5.1], [-79.4, 4.9], [-79.4, 23.4], [-93.8, 23.1], [-93.7, -25.4], [-27.6, -25.7], [-27.6, 18.7], [-52.1, 18.6], [-52.1, 6.9], [-49.1, 6.8], [-41.6, 9.2], [-41.9, -3.5], [-52, -3.5]] as readonly XZ[],
  },
  memorialUnion: {
    footprint: [[48.4, 66.2], [7.5, 66.5], [7.5, 69], [-32.5, 69.3], [-32.8, 29.8], [-26.2, 29.7], [-26.3, 23.8], [-33.4, 23.9], [-33.6, -3.4], [-20.4, -3.5], [-20.6, -23.2], [-33.2, -23], [-33.6, -43.2], [-19.4, -43.5], [-19.2, -37.2], [0.9, -37.4], [0.8, -43.8], [20.4, -43.9], [20.6, -37.7], [47.8, -37.9], [47.8, -23.2], [40.2, -22.9], [40.6, 23.2], [48.1, 23.1]] as readonly XZ[],
  },
  gammage: {
    /** auditorium circle and stage-house circle fitted to the OSM outline */
    hall: { x: -9.5, z: 10.25, r: 36.35 },
    stage: { x: 13.5, z: -12.75, r: 23.75 },
    /** Dixie Gammage Hall shares the OSM landmark tag, so its generic extrusion is removed: redraw it here. */
    buildings: [
      { name: 'Dixie Gammage Hall', h: 7.6, kind: 'dixie', poly: [[176.8, -279.4], [147.7, -279.2], [147.5, -345.6], [157.9, -345.9], [157.8, -343.7], [183.8, -343.9], [183.9, -335.3], [157.9, -335.2], [158.2, -316.5], [167.8, -316.6], [167.9, -308.1], [157.9, -308], [158.2, -286.9], [176.9, -287.4]] },
    ] as readonly ShapeBuilding[],
  },
  stadium: {
    footprint: [[-72.7, -108], [-66.4, -106.8], [-67.1, -104.2], [-45.9, -98.9], [-41.6, -112], [-31.6, -123.6], [-17.8, -132.6], [-1.5, -133.2], [68.2, -116.2], [81.1, -107.9], [90, -90.2], [93.1, -77.8], [91, -63.7], [106.1, -59.9], [108.1, -66.9], [125.1, -62.6], [123.7, -56.5], [117.4, -58.1], [102.2, 6.6], [102.5, 10.6], [97.7, 30], [95.6, 29.8], [89.9, 50.5], [96.1, 51.9], [94.8, 57.7], [77.7, 53.7], [79.3, 46.7], [63.9, 42.5], [59.3, 57.2], [43.6, 71.2], [29.2, 76.7], [29.6, 78.3], [26.7, 78.6], [26.8, 80.2], [17.3, 81], [17.3, 79.5], [15, 79.7], [14.9, 76.2], [17.1, 75.9], [18.1, 70.9], [12.1, 64], [-37.8, 50.5], [-46.2, 54], [-48, 59.5], [-46.1, 60.6], [-47.7, 63.2], [-49.4, 62.2], [-50.6, 63.5], [-58.6, 58.6], [-57.7, 57.2], [-59.5, 55.8], [-58.8, 54.2], [-62.9, 50.5], [-72.4, 36.1], [-75.7, 22.3], [-73.5, 7.6], [-94.1, 2.3], [-94.9, 5.1], [-101.1, 3.5], [-101.9, 5.4], [-109.4, 3.3], [-100.6, -33.3], [-104.1, -34], [-93.4, -76.7], [-90.2, -75.9], [-80.4, -112.6], [-72.2, -110.6]] as readonly XZ[],
  },
  fulton: {
    buildings: [
      { name: 'Engineering Center G-Wing', h: 15.5, kind: 'ecg', poly: [[642.4, 365.3], [737.4, 365.1], [737.7, 387.2], [733.9, 387.4], [733.9, 406.2], [722.2, 406.4], [722.2, 387.4], [668.7, 387.9], [668.5, 403], [655.9, 402.9], [655.6, 387.6], [642.5, 388.1]] },
      { name: 'Engineering Research Center', h: 19, kind: 'erc', poly: [[772.9, 448.3], [746.9, 449.9], [747.6, 444.4], [732.2, 445.7], [732.4, 414.1], [748.6, 413.5], [748.4, 374.2], [754.6, 374.2], [754.7, 364.9], [771.8, 365]] },
      { name: 'Engineering Center A-Wing', h: 11.4, kind: 'wing', poly: [[719.5, 549.8], [715.9, 549.8], [715.8, 551.8], [650.4, 551.8], [649.8, 550.3], [646.6, 549.9], [646.7, 530.4], [697.5, 530.2], [697.2, 509.7], [719.4, 509.7]] },
      { name: 'Engineering Center B-Wing', h: 11, kind: 'wing', poly: [[719.4, 509.7], [639.5, 509.7], [639.7, 490.9], [646.5, 490.6], [719.5, 491]] },
      { name: 'Engineering Center C-Wing', h: 11, kind: 'wing', poly: [[646.8, 472.1], [719, 470.3], [719.5, 491], [646.5, 490.6]] },
      { name: 'Engineering Center D-Wing', h: 11, kind: 'wing', poly: [[719, 470.3], [646.8, 472.1], [639.6, 471.7], [639.5, 449.1], [720.1, 449.1]] },
      { name: 'Engineering Center E-Wing', h: 11, kind: 'wing', poly: [[720.1, 449.1], [647.5, 449.1], [647.5, 431.5], [720.1, 431.5]] },
      { name: 'Engineering Center F-Wing', h: 11, kind: 'wing', poly: [[639.5, 431.5], [639.5, 410.8], [720.1, 410.8], [720.1, 431.5]] },
      { name: 'Brickyard Engineering', h: 21, kind: 'brickyard', poly: [[17.7, -48], [18.1, -14.8], [31.8, -14.8], [31.5, 14.2], [30.5, 16.3], [27.7, 18.4], [-19.9, 18.7], [-24, 17.9], [-27, 16], [-28, 14.4], [-29, 9.5], [-29.2, -48.2]] },
      { name: 'Brickyard Artisan Courtyard', h: 11, kind: 'brickyardLow', poly: [[68.1, 13.3], [39.6, 13.2], [39.7, -14.1], [44.4, -18.9], [62.7, -19.1], [68.1, -13.9]] },
      { name: 'Tooker House A', h: 26.6, kind: 'tooker', poly: [[615, 0], [602.9, 18.4], [591.9, 18.7], [591.9, 21.5], [545.2, 20.9], [545.6, 12.3], [539.1, 12.3], [538.6, 1.1]] },
      { name: 'Tooker House B', h: 26.6, kind: 'tooker', poly: [[546.8, 44.9], [546.7, 42.8], [597.7, 42], [612.4, 26.7], [611.5, 25.6], [613.5, 23.1], [618.4, 18.6], [619.7, 19.1], [638.1, 0.8], [703, -0.4], [703.2, 10], [698.8, 10], [698.8, 19.7], [643.9, 20.4], [604.6, 60], [593.6, 60.2], [593.6, 61.9], [546.8, 62.6], [546.7, 53.4], [539.4, 53.2], [539.2, 45]] },
      { name: 'Tooker House C', h: 26.6, kind: 'tooker', poly: [[625.5, 60.6], [639, 41.5], [703.7, 40.7], [703.6, 51.2], [696.2, 51.5], [696, 60.5]] },
      { name: 'Tooker House Dining', h: 11, kind: 'tookerLow', poly: [[698.8, 19.7], [698.9, 17], [703.4, 16.9], [701, 40.7], [653.8, 41.3], [646.4, 20.4]] },
      /** Not tagged as a landmark in the OSM bake: drawn as a shell 0.35 m outside its generic 11 m extrusion. */
      { name: 'Fulton Center', h: 22, kind: 'fultonCenter', poly: [[433.4, 110.7], [506.2, 109.9], [506.7, 155.8], [433.8, 156.6]] },
    ] as readonly ShapeBuilding[],
  },
  biodesign: {
    buildings: [
      { name: 'Biodesign Institute Building A', h: 19, kind: 'bioAB', poly: [[26.9, -29.4], [33.6, -27], [34.9, 45.5], [-19.2, 46.5], [-19.1, 30.4], [-14, 30.2], [-15.4, -19.7], [-18.7, -19.5], [-18.8, -28.4], [9.3, -29]] },
      { name: 'Biodesign Institute Building B', h: 19, kind: 'bioAB', poly: [[9, -37.8], [-19.1, -37], [-19.2, -41.9], [-15.8, -42.1], [-16.8, -80.9], [-20.1, -80.7], [-20.6, -90.2], [-16.9, -90.2], [-16.9, -93.1], [-22.9, -92.9], [-23.4, -104.6], [33.9, -106.5], [34.1, -98.4], [32.4, -98.2], [33.3, -41.8], [30.4, -41.7], [30.4, -38.3], [26.9, -38.1], [26.9, -29.4], [9.3, -29], [9.3, -32.8]] },
      { name: 'Biodesign Institute Building C', h: 23, kind: 'bioC', poly: [[77.9, -108.1], [115.6, -117], [155, -117.9], [155.5, -103.4], [151.9, -101.4], [152.6, -89.5], [147.9, -89.3], [148.1, -87.8], [115, -86.8], [93.5, -79.3], [44.5, -79.1], [44.1, -91.3], [47.6, -91.4], [47.8, -94.4], [45.8, -95.7], [45.8, -107]] },
    ] as readonly ShapeBuilding[],
  },
} as const;
