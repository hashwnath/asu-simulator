import { stadiumCarve } from './landmarks/stadium';
import * as THREE from 'three';
import { A_MOUNTAIN, GOLD_A, PALM_WALK_LINE, type LandmarkId } from '../config/landmarks';
import { CollisionWorld } from '../player/collision';
import { buildBuildings, resolveLandmarkCentroids, type BuildingRecord, type ResolvedLandmark } from './buildings';
import type { CarriagewayRoad, TrackLike } from './carriageway';
import { fetchDataJson } from './dataFetch';
import { closestOnSegment, type Poly } from './geom';
import { buildLandmarks, type LandmarkBuild } from './landmarks';
import { buildPaths, type AreaRecord, type PathRecord } from './paths';
import { toLocal } from './projection';
import { Terrain, type TerrainData } from './terrain';
import { decodeDetail, gradeToPlane, type ButteJson } from './terrainDetail';
import { buildVegetation, type TreeRecord } from './vegetation';
import { buildSigns, type SignBuild } from './signs';

export interface CampusMeta {
  sources: { osm?: string; terrain?: string };
  notes: string[];
  stats?: Record<string, unknown>;
  osmAttribution?: string;
}

export interface CampusData {
  buildings: BuildingRecord[];
  paths: PathRecord[];
  areas: AreaRecord[];
  trees: TreeRecord[];
  terrain: TerrainData;
  meta: CampusMeta;
  /** drivable roads (with lane counts) and rail centrelines from life.json, when it loaded; plants keep off them */
  roads?: CarriagewayRoad[];
  rail?: TrackLike[];
}

export interface TravelTarget { id: LandmarkId | 'aMountain'; name: string; x: number; z: number; facing: number }

export async function loadCampusData(base = import.meta.env.BASE_URL): Promise<CampusData> {
  const get = <T>(f: string): Promise<T> => fetchDataJson<T>(f, base);
  const [b, p, v, t, m, life] = await Promise.all([
    get<{ buildings: BuildingRecord[] }>('buildings.json'),
    get<{ paths: PathRecord[]; areas: AreaRecord[] }>('paths.json'),
    get<{ trees: TreeRecord[] }>('vegetation.json'),
    get<TerrainData>('terrain.json'),
    get<CampusMeta>('meta.json'),
    // optional: road carriageways and tracks for plant clearance. life-roads.json is just those two
    // layers of life.json, so the full city-life file stays off the path to the first frame.
    get<{ roads?: CarriagewayRoad[]; rail?: TrackLike[] }>('life-roads.json')
      .catch(() => get<{ roads?: CarriagewayRoad[]; rail?: TrackLike[] }>('life.json'))
      .catch(() => null),
  ]);
  // optional fine elevation patch for Tempe Butte (scripts/fetch-butte-data.mjs)
  const butte = await get<ButteJson>('butte.json').catch(() => null);
  if (butte) t.detail = decodeDetail(butte, t.originElevation);
  if (t.detail) { const a = toLocal(GOLD_A.lat, GOLD_A.lon); gradeToPlane(t.detail, a.x, a.z, 13, 7); }
  return { buildings: b.buildings, paths: p.paths, areas: p.areas, trees: v.trees, terrain: t, meta: m, roads: life?.roads, rail: life?.rail };
}

/** Height (m above Old Main) above which a footway is on the butte's slopes. */
const BUTTE_TRAIL_MIN_H = 12;

export class Campus {
  readonly root = new THREE.Group();
  readonly terrain: Terrain;
  readonly collisions = new CollisionWorld(32);
  readonly landmarks: ResolvedLandmark[];
  readonly landmarkBuilds: LandmarkBuild[];
  /** generic building footprints kept on campus (for the minimap) */
  readonly footprints: Poly[] = [];
  readonly landmarkFootprints: Poly[] = [];
  readonly targets: TravelTarget[];
  /** building-name signs and lit rooftop letters; `signs.labels` feeds the proximity label and minimap */
  readonly signs: SignBuild;
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private palmA = toLocal(PALM_WALK_LINE.north.lat, PALM_WALK_LINE.north.lon);
  private palmB = toLocal(PALM_WALK_LINE.south.lat, PALM_WALK_LINE.south.lon);

  constructor(readonly data: CampusData) {
    this.root.name = 'campus';
    this.landmarks = resolveLandmarkCentroids(data.buildings);
    // Dig the stadium bowl into the saddle so the field sits at its real elevation, not on a hump.
    const st = this.landmarks.find((l) => l.id === 'stadium');
    this.terrain = new Terrain(data.terrain, st ? [{ ...stadiumCarve(st.x, st.z), blend: 28 }] : []);
    const h = this.terrain.getTerrainHeight;
    this.bounds = { minX: data.terrain.minX, maxX: data.terrain.maxX, minZ: data.terrain.minZ, maxZ: data.terrain.maxZ };

    this.root.add(this.terrain.mesh);
    // Trails up the butte are drawn by the hike (life/hike.ts) as dirt, steps and railings on the
    // fine terrain; leave them out of the campus path mesh so no flat paving floats over the slope.
    const butteTrail = (p: PathRecord) => !!data.terrain.detail && /^(footway|path|steps|track)$/.test(p.kind)
      && p.pts.every(([x, z]) => h(x, z) > BUTTE_TRAIL_MIN_H);
    this.root.add(buildPaths(data.paths.filter((p) => !butteTrail(p)), data.areas, h));
    const { group, kept } = buildBuildings(data.buildings, this.landmarks, h, this.collisions);
    this.root.add(group);
    for (const b of kept) this.footprints.push(b.poly);

    this.landmarkBuilds = buildLandmarks(this.landmarks, h);
    for (const lb of this.landmarkBuilds) {
      this.root.add(lb.group);
      for (const f of lb.footprints) { this.collisions.add(f); this.landmarkFootprints.push(f); }
    }
    this.signs = buildSigns({ buildings: data.buildings, landmarks: this.landmarks, paths: data.paths, heightAt: h, collisions: this.collisions });
    this.root.add(this.signs.group);
    // Plants: skip any that would sit inside a footprint or on a landmark
    // palms a landmark asks for inside its own clear zone (e.g. the Memorial Union's west patio)
    const landmarkPalms = this.landmarkBuilds.flatMap((lb) => lb.palms ?? []);
    const isLandmarkPalm = (x: number, z: number) => landmarkPalms.some((p) => Math.abs(p.x - x) < 0.05 && Math.abs(p.z - z) < 0.05);
    const blocked = (x: number, z: number) => this.collisions.blocked(x, z, 1.2)
      || (!isLandmarkPalm(x, z) && this.landmarks.some((l) => l.clearRadius > 0 && Math.hypot(x - l.x, z - l.z) < l.clearRadius * 0.9))
      || this.distanceToPalmWalk(x, z) < 9;
    const trees: TreeRecord[] = [...data.trees, ...landmarkPalms.map((p) => ({ x: p.x, z: p.z, species: 'palm' as const }))];
    this.root.add(buildVegetation(trees, h, blocked, { paths: data.paths, roads: data.roads, rail: data.rail, footprintBlocked: (x, z) => this.collisions.blocked(x, z, 0.6) }));

    this.targets = this.landmarks.map((l) => {
      const sx = l.x + l.spawn.dx, sz = l.z + l.spawn.dz;
      return { id: l.id, name: l.name, x: sx, z: sz, facing: Math.atan2(l.x - sx, l.z - sz) };
    });
    const pw = this.targets.find((t) => t.id === 'palmWalk');
    if (pw) { pw.x = this.palmA.x; pw.z = this.palmA.z + 6; pw.facing = Math.atan2(this.palmB.x - this.palmA.x, this.palmB.z - this.palmA.z); }
    const am = toLocal(A_MOUNTAIN.lat, A_MOUNTAIN.lon);
    // summit = highest terrain sample near the nominal point
    let best = { x: am.x, z: am.z, y: -Infinity };
    for (let dx = -80; dx <= 80; dx += 8) for (let dz = -80; dz <= 80; dz += 8) {
      const y = h(am.x + dx, am.z + dz);
      if (y > best.y) best = { x: am.x + dx, z: am.z + dz, y };
    }
    const oldMain = this.landmarks.find((l) => l.id === 'oldMain')!;
    this.targets.push({ id: 'aMountain', name: A_MOUNTAIN.name, x: best.x, z: best.z, facing: Math.atan2(oldMain.x - best.x, oldMain.z - best.z) });
    // Make sure no spawn point sits inside a footprint
    for (const t of this.targets) { const r = this.collisions.move(t.x, t.z, 0, 0, 0.45); t.x = r.x; t.z = r.z; }
    // Frame each building landmark: if a wall stands between the spawn and the landmark, or right behind the
    // spawn where the chase camera sits, pick the nearest clear spot on rings around it (inside its zone).
    for (const t of this.targets) {
      const l = this.landmarks.find((m) => m.id === t.id);
      if (!l || l.clearRadius <= 0 || l.id === 'stadium') continue;
      const better = this.clearSpawn(l, t);
      if (better) { t.x = better.x; t.z = better.z; t.facing = Math.atan2(l.x - better.x, l.z - better.z); }
    }
  }

  distanceToPalmWalk(x: number, z: number): number {
    const [cx, cz] = closestOnSegment(x, z, this.palmA.x, this.palmA.z, this.palmB.x, this.palmB.z);
    return Math.hypot(x - cx, z - cz);
  }

  /** Name of the zone the player is in (landmarks first, then the butte). */
  zoneAt(x: number, z: number): string {
    // Standing on Palm Walk itself wins over the big landmark zones around it
    if (this.distanceToPalmWalk(x, z) < 12 && !this.landmarks.some((l) => l.clearRadius > 0 && Math.hypot(x - l.x, z - l.z) < l.clearRadius)) return 'Palm Walk';
    let best: { name: string; d: number } | null = null;
    for (const l of this.landmarks) {
      if (l.id === 'palmWalk') continue;
      const d = Math.hypot(x - l.x, z - l.z);
      if (d < l.zoneRadius && (!best || d / l.zoneRadius < best.d)) best = { name: l.name, d: d / l.zoneRadius };
    }
    if (best) return best.name;
    if (this.terrain.getTerrainHeight(x, z) > 12) return '"A" Mountain (Tempe Butte)';
    return 'Tempe Campus';
  }

  update(dt: number, t: number): void {
    for (const lb of this.landmarkBuilds) lb.update?.(dt, t);
  }

  /** A spawn with a clear view of landmark `l` and room behind for the camera, or null if `t` already has one. */
  private clearSpawn(l: ResolvedLandmark, t: { x: number; z: number }): { x: number; z: number } | null {
    const stopAt = l.clearRadius * 0.8;
    const sightClear = (x: number, z: number) => {
      const d = Math.hypot(l.x - x, l.z - z);
      const steps = Math.ceil((d - stopAt) / 2);
      for (let k = 0; k <= steps; k++) {
        const f = (k * 2) / d;
        if (this.collisions.blocked(x + (l.x - x) * f, z + (l.z - z) * f, 0.8)) return false;
      }
      // the chase camera sits up to ~12 m behind the player
      const bx = (x - l.x) / d, bz = (z - l.z) / d;
      for (const b of [3, 6, 9, 12]) if (this.collisions.blocked(x + bx * b, z + bz * b, 0.8)) return false;
      return !this.collisions.blocked(x, z, 1.2);
    };
    // walls hugging the line of sight make a corridor shot, not a landmark shot
    const crowdAt = (x: number, z: number) => {
      const r = Math.hypot(l.x - x, l.z - z) || 1;
      const ux = (l.x - x) / r, uz = (l.z - z) / r;
      let crowd = 0;
      for (const f of [0.15, 0.35, 0.55]) for (const side of [-1, 1]) for (const w of [5, 9]) {
        if (this.collisions.blocked(x + ux * r * f - uz * side * w, z + uz * r * f + ux * side * w, 0.8)) crowd++;
      }
      return crowd;
    };
    if (sightClear(t.x, t.z) && crowdAt(t.x, t.z) <= 1) return null;
    const a0 = Math.atan2(t.x - l.x, t.z - l.z);
    const rMin = Math.max(l.clearRadius + 10, 30), rMax = Math.max(rMin + 10, l.zoneRadius - 6);
    let best: { x: number; z: number; cost: number } | null = null;
    for (let r = rMin; r <= rMax; r += 6) {
      for (let k = 0; k < 36; k++) {
        const a = (k / 36) * Math.PI * 2;
        const x = l.x + Math.sin(a) * r, z = l.z + Math.cos(a) * r;
        if (!sightClear(x, z)) continue;
        const da = Math.abs(Math.atan2(Math.sin(a - a0), Math.cos(a - a0)));
        // prefer an open view: walls hugging the line of sight make a corridor shot, not a landmark shot
        const cost = da * 25 + crowdAt(x, z) * 12 + Math.abs(r - rMin) * 0.6;
        if (!best || cost < best.cost) best = { x, z, cost };
      }
    }
    return best;
  }
}
