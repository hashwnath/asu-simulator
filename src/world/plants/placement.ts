import { PALM_WALK_LINE } from '../../config/landmarks';
import { carriagewayHalfWidth, TRACK_HALF_WIDTH, type CarriagewayRoad, type TrackLike } from '../carriageway';
import { closestOnSegment, type Vec2 } from '../geom';
import { toLocal } from '../projection';

/**
 * Where plants go and which species they are. Pure functions (no three.js), so
 * the rules are unit-tested.
 *
 * Species rules, deterministic by location:
 *  - within 12 m of the Palm Walk centreline -> Medjool date palm (ASU replaced
 *    the 110 Mexican fan palms there with date palms in 2016-18:
 *    https://news.asu.edu/20160729-sun-devil-life-new-trees-installed-palm-walk );
 *    Palm Walk also gets its own two regular rows (about 110 palms).
 *  - near the edge of a main street (primary/secondary/tertiary) -> Mexican fan
 *    palm, mostly (street palms like University Dr and Apache Blvd);
 *  - OSM-tagged palms elsewhere -> fan or date palm (ASU's arboretum holds a
 *    large date palm collection: https://en.wikipedia.org/wiki/Arboretum_at_Arizona_State_University );
 *  - everything else -> palo verde / mesquite / olive, picked per 30 m block
 *    with some individual mixing, so plantings read as designed groups.
 */

export type PlantKind = 'datepalm' | 'fanpalm' | 'paloverde' | 'mesquite' | 'olive' | 'saguaro' | 'shrub' | 'agave' | 'bed';
export const TREE_KINDS: PlantKind[] = ['datepalm', 'fanpalm', 'paloverde', 'mesquite', 'olive', 'saguaro'];

export interface PathLike { kind: string; width: number; pts: Vec2[] }
export interface TreeLike { x: number; z: number; species: string }

export interface PlantInstance {
  kind: PlantKind;
  x: number;
  z: number;
  yaw: number;
  /** uniform scale, or [sx, sy, sz] for beds */
  scale: number | [number, number, number];
  variant: number;
  tint: [number, number, number];
  source: 'data' | 'palmwalk' | 'bed';
}

/** Deterministic hash of a position (and salt) to [0, 1). */
export function hash2(x: number, z: number, salt = 0): number {
  let h = Math.imul(Math.round(x * 10) | 0, 0x27d4eb2d) ^ Math.imul(Math.round(z * 10) | 0, 0x165667b1) ^ Math.imul(salt + 1, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const ROADS = new Set(['primary', 'secondary', 'tertiary']);
const ALL_ROADS = new Set(['primary', 'secondary', 'tertiary', 'residential', 'service']);

interface Seg { ax: number; az: number; bx: number; bz: number; hw: number; road: boolean; major: boolean; walk: boolean }

/** Uniform grid over path segments for fast clearance queries. */
export class SiteContext {
  readonly palmWalk: Vec2[];
  private cells = new Map<number, Seg[]>();
  private readonly cell = 24;

  /**
   * `paths` are the drawn surfaces (paths.json). `roads` (life.json) add each road's real carriageway, all
   * its lanes plus any median, and `rail` the light rail and streetcar trackbeds; both count as road.
   */
  constructor(paths: PathLike[] | undefined, roads?: CarriagewayRoad[], rail?: TrackLike[]) {
    this.palmWalk = palmWalkLine(paths);
    for (const p of paths ?? []) {
      const road = ALL_ROADS.has(p.kind), major = ROADS.has(p.kind), walk = p.kind === 'palmwalk';
      this.addLine(p.pts, p.width / 2, road, major, walk);
    }
    // carriageways and tracks only push plants back; species rules stay on the drawn street network
    for (const r of roads ?? []) this.addLine(r.pts, carriagewayHalfWidth(r), true, false, false);
    for (const r of rail ?? []) this.addLine(r.pts, TRACK_HALF_WIDTH, true, false, false);
  }

  private addLine(pts: Vec2[], hw: number, road: boolean, major: boolean, walk: boolean): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      const s: Seg = { ax: pts[i][0], az: pts[i][1], bx: pts[i + 1][0], bz: pts[i + 1][1], hw, road, major, walk };
      const pad = s.hw + 10;
      const x0 = Math.floor((Math.min(s.ax, s.bx) - pad) / this.cell), x1 = Math.floor((Math.max(s.ax, s.bx) + pad) / this.cell);
      const z0 = Math.floor((Math.min(s.az, s.bz) - pad) / this.cell), z1 = Math.floor((Math.max(s.az, s.bz) + pad) / this.cell);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = x * 100003 + z;
        let l = this.cells.get(k);
        if (!l) this.cells.set(k, (l = []));
        l.push(s);
      }
    }
  }

  /** Clearance from the edges of nearby paths (negative = on the path). Infinity when none within ~10 m. */
  clearance(x: number, z: number): { road: number; major: number; walk: number } {
    const l = this.cells.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    const out = { road: Infinity, major: Infinity, walk: Infinity };
    if (!l) return out;
    for (const s of l) {
      const [cx, cz] = closestOnSegment(x, z, s.ax, s.az, s.bx, s.bz);
      const d = Math.hypot(x - cx, z - cz) - s.hw;
      if (s.road) { if (d < out.road) out.road = d; if (s.major && d < out.major) out.major = d; } else if (d < out.walk) out.walk = d;
    }
    return out;
  }

  distanceToPalmWalk(x: number, z: number): number {
    let best = Infinity;
    const l = this.palmWalk;
    for (let i = 0; i + 1 < l.length; i++) {
      const [cx, cz] = closestOnSegment(x, z, l[i][0], l[i][1], l[i + 1][0], l[i + 1][1]);
      best = Math.min(best, Math.hypot(x - cx, z - cz));
    }
    return best;
  }
}

/**
 * Palm Walk centreline: the OSM 'palmwalk' ways chained north to south, or
 * PALM_WALK_LINE when no path data is given.
 */
export function palmWalkLine(paths: PathLike[] | undefined): Vec2[] {
  const pts: Vec2[] = [];
  for (const p of paths ?? []) if (p.kind === 'palmwalk') for (const q of p.pts) if (!pts.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < 0.5)) pts.push(q);
  if (pts.length >= 2) {
    // chain along the walk's main axis
    let minZ = Infinity, maxZ = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const [x, z] of pts) { minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
    const ns = maxZ - minZ >= maxX - minX;
    return pts.sort((a, b) => (ns ? a[1] - b[1] : a[0] - b[0]));
  }
  const n = toLocal(PALM_WALK_LINE.north.lat, PALM_WALK_LINE.north.lon), s = toLocal(PALM_WALK_LINE.south.lat, PALM_WALK_LINE.south.lon);
  return [[n.x, n.z], [s.x, s.z]];
}

/** Two rows of date palms along the walk, `perRow` each, `offset` m either side of the centreline (1.8 m off the 6.4 m concrete, in the gravel beds, behind the benches props.ts puts at 4.1 m). */
export function palmWalkSpots(line: Vec2[], perRow = 55, offset = 5.0): { x: number; z: number; side: number; t: number }[] {
  const seglen: number[] = [];
  let total = 0;
  for (let i = 0; i + 1 < line.length; i++) { const l = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]); seglen.push(l); total += l; }
  if (total <= 0) return [];
  const spacing = total / perRow;
  const out: { x: number; z: number; side: number; t: number }[] = [];
  for (let k = 0; k < perRow; k++) {
    let d = spacing * (k + 0.5), i = 0;
    while (i < seglen.length - 1 && d > seglen[i]) { d -= seglen[i]; i++; }
    const [ax, az] = line[i], [bx, bz] = line[i + 1];
    const l = seglen[i] || 1;
    const tx = (bx - ax) / l, tz = (bz - az) / l;
    const cx = ax + tx * d, cz = az + tz * d;
    for (const side of [1, -1]) out.push({ x: cx - tz * offset * side, z: cz + tx * offset * side, side, t: (spacing * (k + 0.5)) / total });
  }
  return out;
}

/** Species for a tree at (x, z), given its OSM/data species. Deterministic. */
export function assignSpecies(x: number, z: number, dataSpecies: string, ctx: SiteContext): PlantKind {
  if (dataSpecies === 'saguaro') return 'saguaro';
  if (ctx.distanceToPalmWalk(x, z) < 12) return 'datepalm';
  const c = ctx.clearance(x, z);
  const h = hash2(x, z, 1);
  if (c.major < 8) return h < 0.72 ? 'fanpalm' : dataSpecies === 'palm' ? 'datepalm' : 'paloverde';
  if (dataSpecies === 'palm') return h < 0.5 ? 'fanpalm' : 'datepalm';
  // block-level choice (designed plantings), 30% individually mixed
  const pick = hash2(x, z, 2) < 0.7 ? hash2(Math.floor(x / 30), Math.floor(z / 30), 3) : hash2(x, z, 4);
  if (pick < 0.4) return 'paloverde';
  if (pick < 0.68) return 'mesquite';
  if (pick < 0.9) return 'olive';
  if (pick < 0.95) return 'datepalm';
  return 'fanpalm';
}

const VARIANTS: Record<PlantKind, number> = { datepalm: 2, fanpalm: 2, paloverde: 3, mesquite: 2, olive: 2, saguaro: 1, shrub: 2, agave: 2, bed: 2 };
export function variantCount(k: PlantKind): number { return VARIANTS[k]; }

/**
 * Minimum clearance (m) of a trunk from a road or track edge / a path edge, and of a ground plant (bed,
 * shrub, agave) from a road or track edge.
 */
export const ROAD_CLEAR = 1.6, WALK_CLEAR = 0.5, GROUND_ROAD_CLEAR = 0.6;

export interface PlanOptions {
  paths?: PathLike[];
  /** building/landmark footprint test used for Palm Walk palms (which `blocked` may exclude wholesale) */
  footprintBlocked?: (x: number, z: number) => boolean;
  /** generate the Palm Walk rows (default true) */
  palmWalk?: boolean;
  /** drivable roads with lane counts (life.json); plants keep ROAD_CLEAR off their full carriageway */
  roads?: CarriagewayRoad[];
  /** rail centrelines (life.json); plants keep off the trackbed */
  rail?: TrackLike[];
}

function tintFor(x: number, z: number, amp: number): [number, number, number] {
  const a = (hash2(x, z, 9) - 0.5) * 2 * amp, w = (hash2(x, z, 10) - 0.5) * 2 * amp * 0.6;
  // brightness plus a slight warm/cool swing
  return [1 + a + w, 1 + a, 1 + a - w];
}

/**
 * The full plant list: Palm Walk rows, data trees (species assigned, kept off
 * buildings, roads and paths) and desert planting beds with shrubs and agave.
 */
export function planPlants(trees: TreeLike[], blocked?: (x: number, z: number) => boolean, opts: PlanOptions = {}): PlantInstance[] {
  const ctx = new SiteContext(opts.paths, opts.roads, opts.rail);
  const out: PlantInstance[] = [];
  const isBlocked = (x: number, z: number) => !!blocked?.(x, z);

  // Palm Walk rows
  if (opts.palmWalk !== false) {
    const spots = palmWalkSpots(ctx.palmWalk);
    let test = opts.footprintBlocked ?? blocked;
    // a generic `blocked` usually also excludes a corridor around Palm Walk itself; if it
    // rejects most spots it is that corridor, not buildings, so the rows go unchecked
    if (test && !opts.footprintBlocked && spots.filter((s) => test!(s.x, s.z)).length > spots.length * 0.4) test = undefined;
    for (const s of spots) {
      if (test?.(s.x, s.z)) continue;
      // the walk crosses streets (Lemon St by the MU, University Dr): no palm in a lane
      if (ctx.clearance(s.x, s.z).road < ROAD_CLEAR) continue;
      // crowns pressed against a wall are a little smaller
      let tight = 0;
      if (test) for (let k = 0; k < 8; k++) if (test(s.x + Math.cos(k * 0.785) * 3.2, s.z + Math.sin(k * 0.785) * 3.2)) tight++;
      out.push({ kind: 'datepalm', x: s.x, z: s.z, yaw: hash2(s.x, s.z, 5) * Math.PI * 2, scale: (tight >= 2 ? 0.86 : 1.0) + hash2(s.x, s.z, 6) * 0.06,
        variant: Math.floor(hash2(s.x, s.z, 7) * 2), tint: tintFor(s.x, s.z, 0.03), source: 'palmwalk' });
    }
  }

  // data trees
  const kept: PlantInstance[] = [];
  for (const t of trees) {
    if (isBlocked(t.x, t.z)) continue;
    if (opts.palmWalk !== false && ctx.distanceToPalmWalk(t.x, t.z) < 10) continue; // the rows own Palm Walk
    const c = ctx.clearance(t.x, t.z);
    if (c.road < ROAD_CLEAR || c.walk < WALK_CLEAR) continue; // never in a lane or on a path
    const kind = assignSpecies(t.x, t.z, t.species, ctx);
    const base = kind === 'fanpalm' ? 0.9 : kind === 'datepalm' ? 0.85 : 0.78;
    const range = kind === 'fanpalm' ? 0.25 : kind === 'datepalm' ? 0.3 : 0.45;
    const inst: PlantInstance = { kind, x: t.x, z: t.z, yaw: hash2(t.x, t.z, 5) * Math.PI * 2, scale: base + hash2(t.x, t.z, 6) * range,
      variant: Math.floor(hash2(t.x, t.z, 7) * VARIANTS[kind]), tint: tintFor(t.x, t.z, 0.08), source: 'data' };
    kept.push(inst);
    out.push(inst);
  }

  // desert planting beds next to about a third of the non-palm trees
  for (const t of kept) {
    if (t.kind === 'datepalm' || t.kind === 'fanpalm') continue;
    if (hash2(t.x, t.z, 20) > 0.34) continue;
    const a = hash2(t.x, t.z, 21) * Math.PI * 2, d = 2.8 + hash2(t.x, t.z, 22) * 1.4;
    const bx = t.x + Math.cos(a) * d, bz = t.z + Math.sin(a) * d;
    const rb = 1.5 + hash2(t.x, t.z, 23) * 0.9, sq = 0.72 + hash2(t.x, t.z, 24) * 0.28;
    let ok = !isBlocked(bx, bz);
    for (let k = 0; ok && k < 6; k++) ok = !isBlocked(bx + Math.cos(k * 1.047) * rb, bz + Math.sin(k * 1.047) * rb);
    if (!ok) continue;
    const c = ctx.clearance(bx, bz);
    if (Math.min(c.road - GROUND_ROAD_CLEAR, c.walk) < rb + 0.3) continue;
    const yaw = hash2(bx, bz, 25) * Math.PI;
    out.push({ kind: 'bed', x: bx, z: bz, yaw, scale: [rb, 1, rb * sq], variant: Math.floor(hash2(bx, bz, 26) * 2), tint: tintFor(bx, bz, 0.05), source: 'bed' });
    const nShrub = 2 + Math.floor(hash2(bx, bz, 27) * 3), nAgave = Math.floor(hash2(bx, bz, 28) * 3);
    for (let k = 0; k < nShrub + nAgave; k++) {
      const kind: PlantKind = k < nShrub ? 'shrub' : 'agave';
      const pa = hash2(bx, bz, 30 + k) * Math.PI * 2, pd = Math.sqrt(hash2(bx, bz, 40 + k)) * rb * 0.62;
      // the bed is an ellipse: squash the local offset, then rotate by the bed yaw
      const lx = Math.cos(pa) * pd, lz = Math.sin(pa) * pd * sq;
      const px = bx + lx * Math.cos(yaw) + lz * Math.sin(yaw), pz = bz - lx * Math.sin(yaw) + lz * Math.cos(yaw);
      if (isBlocked(px, pz) || ctx.clearance(px, pz).road < GROUND_ROAD_CLEAR) continue;
      const s = kind === 'shrub' ? 0.75 + hash2(px, pz, 6) * 0.55 : 0.8 + hash2(px, pz, 6) * 0.4;
      out.push({ kind, x: px, z: pz, yaw: hash2(px, pz, 5) * Math.PI * 2, scale: s, variant: Math.floor(hash2(px, pz, 7) * 2),
        tint: kind === 'shrub' ? shrubTint(px, pz) : tintFor(px, pz, 0.06), source: 'bed' });
    }
  }
  return out;
}

/** Shrubs vary more: silver Texas sage, green lantana, olive-toned brittlebush. */
function shrubTint(x: number, z: number): [number, number, number] {
  const h = hash2(x, z, 11);
  if (h < 0.35) return [1.12, 1.1, 1.12];
  if (h < 0.7) return [0.92, 1.02, 0.88];
  return [1.08, 1.02, 0.86];
}
