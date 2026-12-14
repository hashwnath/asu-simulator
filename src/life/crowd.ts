import * as THREE from 'three';
import { EXTENDED } from '../config/styleGuide';
import { patch, timeUniform } from '../engine/materials';
import { rng } from '../world/geom';
import type { Vec2 } from '../world/geom';
import { Polyline } from './polyline';
import {
  PERSON_DIFFUSE, PERSON_FRAGMENT_DECL, PERSON_VERTEX_DECL, PERSON_VERTEX_PRE,
  createBlobGeometry, createPersonFarGeometry, createPersonGeometry, randomLook,
} from './personGeometry';
import type { AmenityRecord, LifeContext, LifeData, LifeFrame, LifeSystem } from './types';

/**
 * Pedestrian crowd for the ASU Tempe campus.
 *
 * - A walk graph is built from the campus footways (shared vertices and T-junctions joined within 1.5 m).
 * - A fixed pool of agents walks the graph (1.1 to 1.6 m/s, lateral offsets, keep-right bias, straight-ahead bias at
 *   junctions), stands in small groups or sits on benches. Counts follow a time-of-day table with class-change pulses.
 * - Agents live in a bubble of about 250 m around the focus; they spawn out of view or far away and scale in.
 * - Rendering: one InstancedMesh for near people (about 450 tris), one for far people (about 60 tris) and, on desktop,
 *   one transparent blob-shadow mesh sharing the near instance matrices. Walk / sit animation runs in the vertex shader.
 */

// ---------------------------------------------------------------------------------------------
// Walk graph

export const WALK_KINDS: ReadonlySet<string> = new Set(['footway', 'pedestrian', 'path', 'cycleway', 'palmwalk', 'sidewalk', 'steps', 'crossing']);

export interface WalkPathInput { kind: string; name: string | null; width: number; pts: Vec2[] }

export interface WalkEdge {
  a: number;
  b: number;
  line: Polyline;
  len: number;
  /** usable half width for lateral offsets (m) */
  hw: number;
  kind: string;
  palm: boolean;
  /** unit direction leaving node a into the edge, and leaving node b into the edge */
  outA: Vec2;
  outB: Vec2;
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** filled by CrowdSim: popularity weight, lunch-time extra weight, share inside building footprints, mostly inside */
  hot: number;
  lunch: number;
  inside: number;
  indoor: boolean;
}

export interface WalkGraph { nodes: Vec2[]; adj: number[][]; edges: WalkEdge[] }

const cellKey = (ix: number, iz: number): number => (ix + 32768) * 65536 + (iz + 32768);

/** Builds a walk graph: ways are split at endpoints and at vertices shared (within tol) by two or more ways. */
export function buildWalkGraph(paths: readonly WalkPathInput[], tol = 1.5): WalkGraph {
  const ways: { pts: Vec2[]; src: WalkPathInput }[] = [];
  for (const p of paths) {
    if (!WALK_KINDS.has(p.kind) || p.pts.length < 2) continue;
    const pts: Vec2[] = [];
    for (const q of p.pts) {
      const l = pts[pts.length - 1];
      if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.05) pts.push([q[0], q[1]]);
    }
    if (pts.length >= 2) ways.push({ pts, src: p });
  }

  // 1. T-junctions: an endpoint lying on the middle of another way's segment gets a vertex inserted there.
  const SC = 8;
  const segGrid = new Map<number, number[]>();
  ways.forEach((w, wi) => {
    for (let i = 0; i < w.pts.length - 1; i++) {
      const a = w.pts[i], b = w.pts[i + 1];
      const x0 = Math.floor((Math.min(a[0], b[0]) - tol) / SC), x1 = Math.floor((Math.max(a[0], b[0]) + tol) / SC);
      const z0 = Math.floor((Math.min(a[1], b[1]) - tol) / SC), z1 = Math.floor((Math.max(a[1], b[1]) + tol) / SC);
      for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
        const k = cellKey(ix, iz);
        let l = segGrid.get(k);
        if (!l) { l = []; segGrid.set(k, l); }
        l.push(wi, i);
      }
    }
  });
  const inserts: { w: number; seg: number; t: number; p: Vec2 }[] = [];
  ways.forEach((w, wi) => {
    for (const end of [w.pts[0], w.pts[w.pts.length - 1]]) {
      const l = segGrid.get(cellKey(Math.floor(end[0] / SC), Math.floor(end[1] / SC)));
      if (!l) continue;
      let best = tol, bw = -1, bs = -1, bt = 0;
      for (let k = 0; k < l.length; k += 2) {
        const ow = l[k], os = l[k + 1];
        if (ow === wi) continue;
        const a = ways[ow].pts[os], b = ways[ow].pts[os + 1];
        if (Math.hypot(end[0] - a[0], end[1] - a[1]) <= tol || Math.hypot(end[0] - b[0], end[1] - b[1]) <= tol) continue;
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-6) continue;
        const t = ((end[0] - a[0]) * dx + (end[1] - a[1]) * dz) / l2;
        if (t <= 0 || t >= 1) continue;
        const d = Math.hypot(a[0] + dx * t - end[0], a[1] + dz * t - end[1]);
        if (d < best) { best = d; bw = ow; bs = os; bt = t; }
      }
      if (bw >= 0) {
        const a = ways[bw].pts[bs], b = ways[bw].pts[bs + 1];
        inserts.push({ w: bw, seg: bs, t: bt, p: [a[0] + (b[0] - a[0]) * bt, a[1] + (b[1] - a[1]) * bt] });
      }
    }
  });
  inserts.sort((p, q) => p.w - q.w || q.seg - p.seg || q.t - p.t);
  for (const ins of inserts) ways[ins.w].pts.splice(ins.seg + 1, 0, ins.p);

  // 2. Cluster vertices within tol.
  const cGrid = new Map<number, number[]>();
  const cx: number[] = [], cz: number[] = [], cWays: number[] = [], cLast: number[] = [], cEnd: boolean[] = [];
  const cluster = (x: number, z: number): number => {
    const ix = Math.floor(x / tol), iz = Math.floor(z / tol);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const l = cGrid.get(cellKey(ix + dx, iz + dz));
      if (!l) continue;
      for (const c of l) if (Math.hypot(cx[c] - x, cz[c] - z) <= tol) return c;
    }
    const id = cx.length;
    cx.push(x); cz.push(z); cWays.push(0); cLast.push(-1); cEnd.push(false);
    const k = cellKey(ix, iz);
    let l = cGrid.get(k);
    if (!l) { l = []; cGrid.set(k, l); }
    l.push(id);
    return id;
  };
  const vc: number[][] = ways.map((w, wi) => {
    const ids = w.pts.map((p) => cluster(p[0], p[1]));
    ids.forEach((c, i) => {
      if (cLast[c] !== wi) { cLast[c] = wi; cWays[c]++; }
      if (i === 0 || i === ids.length - 1) cEnd[c] = true;
    });
    return ids;
  });

  // 3. Split ways at node clusters into edges.
  const nodes: Vec2[] = [];
  const adj: number[][] = [];
  const edges: WalkEdge[] = [];
  const nodeId = new Int32Array(cx.length).fill(-1);
  const getNode = (c: number): number => {
    if (nodeId[c] < 0) { nodeId[c] = nodes.length; nodes.push([cx[c], cz[c]]); adj.push([]); }
    return nodeId[c];
  };
  const addEdge = (a: number, b: number, pts: Vec2[], src: WalkPathInput): void => {
    if (pts.length < 2) return;
    const line = new Polyline(pts);
    if (line.length < 0.5 || (a === b && line.length < 4)) return;
    const dir = (p: Vec2, q: Vec2): Vec2 => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; };
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[1]); maxZ = Math.max(maxZ, p[1]); }
    const id = edges.length;
    edges.push({
      a, b, line, len: line.length,
      hw: Math.max(0.45, (src.width || 2.5) / 2 - 0.35),
      kind: src.kind,
      palm: src.kind === 'palmwalk' || /palm walk/i.test(src.name ?? ''),
      outA: dir(pts[0], pts[1]), outB: dir(pts[pts.length - 1], pts[pts.length - 2]),
      minX, maxX, minZ, maxZ, hot: 1, lunch: 0, inside: 0, indoor: false,
    });
    adj[a].push(id);
    if (b !== a) adj[b].push(id);
  };
  ways.forEach((w, wi) => {
    const ids = vc[wi];
    let start = getNode(ids[0]);
    let pts: Vec2[] = [[nodes[start][0], nodes[start][1]]];
    let prev = ids[0];
    for (let i = 1; i < ids.length; i++) {
      const c = ids[i];
      if (c === prev) continue;
      prev = c;
      if (cEnd[c] || cWays[c] >= 2) {
        const n = getNode(c);
        pts.push([nodes[n][0], nodes[n][1]]);
        addEdge(start, n, pts, w.src);
        start = n;
        pts = [[nodes[n][0], nodes[n][1]]];
      } else {
        pts.push([w.pts[i][0], w.pts[i][1]]);
      }
    }
  });
  return { nodes, adj, edges };
}

// ---------------------------------------------------------------------------------------------
// Time-of-day schedule (popcycle style)

/** Share of the pool on campus at each hour (semester weekday). */
const HOURLY = [0.05, 0.035, 0.025, 0.02, 0.02, 0.035, 0.08, 0.24, 0.56, 0.7, 0.74, 0.8, 0.82, 0.8, 0.74, 0.7, 0.64, 0.52, 0.4, 0.34, 0.3, 0.24, 0.16, 0.09];

const DAY = 86400;
const hourOf = (clock: number): number => (((clock % DAY) + DAY) % DAY) / 3600;
const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** 0..1 bump centred on the hour during class days (about :50 to :10), 0 otherwise. */
export function classChangePulse(clock: number): number {
  const h = hourOf(clock);
  if (h < 7.75 || h > 17.25) return 0;
  const m = (h * 60) % 60;
  const d = m >= 30 ? 60 - m : m;
  return d < 12 ? 0.5 + 0.5 * Math.cos((Math.PI * d) / 12) : 0;
}

/** Fraction of the crowd pool that should be active at this clock time (0..1). */
export function crowdDensity(clock: number): number {
  const h = hourOf(clock);
  const i = Math.floor(h), f = h - i;
  const base = HOURLY[i] * (1 - f) + HOURLY[(i + 1) % 24] * f;
  const day = h >= 7.75 && h <= 17.25;
  return Math.min(1, base * (day ? 0.88 + 0.36 * classChangePulse(clock) : 1));
}

/** Share of new agents that stand or sit instead of walking. */
export function idleFraction(clock: number): number {
  const h = hourOf(clock);
  if (h >= 7.75 && h <= 17.25) return 0.24 - 0.17 * classChangePulse(clock);
  if (h > 17.25 && h < 22) return 0.22;
  return 0.1;
}

/** Memorial Union lunch peak, 0..1 (11:00 to 13:30). */
export function lunchFactor(clock: number): number {
  const h = hourOf(clock);
  return smooth(10.6, 11.2, h) * (1 - smooth(13.3, 13.9, h));
}

// ---------------------------------------------------------------------------------------------
// Simulation core (no rendering; unit tested)

export interface Hotspot { x: number; z: number; r: number; w: number; lunch?: number }

/**
 * Default campus hotspots: centroids of the OSM footprints matched as landmarks in public/data/buildings.json
 * (memorialUnion, hayden). The rough numbers in the build brief disagreed with the data, so the data wins.
 */
export const DEFAULT_HOTSPOTS: Hotspot[] = [
  { x: -115, z: 377, r: 95, w: 2.2, lunch: 2.6 },
  { x: -128, z: 242, r: 85, w: 1.8 },
];
/** Used only when no path is tagged Palm Walk: the approximate line from the brief. */
const PALM_FALLBACK = { x: 0, z0: 0, z1: 720 };

const FOOD = new Set(['restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream', 'bar', 'pub']);

export const AGENT = { FREE: 0, WALK: 1, STAND: 2, SIT: 3 } as const;

export interface CrowdSimOptions {
  graph: WalkGraph;
  max: number;
  seed?: number;
  heightAt: (x: number, z: number) => number;
  blocked: (x: number, z: number, r: number) => boolean;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  amenities?: readonly AmenityRecord[];
  hotspots?: readonly Hotspot[];
  /** Game day: crowd stays dense into the night, more people stand around (tailgating), and most wear maroon or gold. */
  gameDay?: boolean;
}

/** Fan shirt colours for game day: ASU maroon, ASU gold, and the gold-on-black "blackout" look. */
const FAN_SHIRTS = [0x8C1D40, 0x8C1D40, 0xFFC627, 0xFFC627, 0x1F1F22];

export type VisibleFn = (x: number, y: number, z: number) => boolean;

const SPAWN_R = 240;
const RECYCLE_R = 250;
const FADE_START = 205;
const MIN_HIDDEN_SPAWN = 28;
const MIN_VISIBLE_SPAWN = 160;
const STRIDE = 1.45;
/** distance at which the spawn weight halves */
const NEAR_BIAS_R = 85;

function hash32(a: number): number {
  a = Math.imul(a ^ (a >>> 16), 0x7feb352d);
  a = Math.imul(a ^ (a >>> 15), 0x846ca68b);
  return (a ^ (a >>> 16)) >>> 0;
}

export class CrowdSim {
  readonly max: number;
  readonly graph: WalkGraph;
  // agent state (structure of arrays)
  readonly state: Uint8Array;
  readonly edge: Int32Array;
  readonly dir: Int8Array;
  readonly dist: Float64Array;
  readonly speed: Float32Array;
  readonly cur: Float32Array;
  readonly latFrac: Float32Array;
  readonly latCur: Float32Array;
  readonly x: Float64Array;
  readonly y: Float32Array;
  readonly z: Float64Array;
  readonly offX: Float32Array;
  readonly offZ: Float32Array;
  readonly yaw: Float32Array;
  readonly fade: Float32Array;
  readonly timer: Float32Array;
  readonly weave: Float32Array;
  readonly seed: Uint32Array;
  readonly jcount: Uint32Array;
  readonly grouped: Uint8Array;
  readonly acc: Float32Array;
  readonly dFocus: Float32Array;
  readonly vis: Uint8Array;
  readonly phaseBase: Float64Array;
  readonly freq: Float32Array;
  readonly amp: Float32Array;
  readonly sit: Float32Array;
  readonly bench: Int32Array;
  // look
  readonly shirt: Float32Array;
  readonly pants: Float32Array;
  readonly skin: Float32Array;
  readonly hair: Float32Array;
  readonly shoes: Float32Array;
  readonly pack: Float32Array;
  readonly flags: Float32Array;
  readonly height: Float32Array;
  readonly width: Float32Array;

  active = 0;
  desired = 0;

  private readonly o: CrowdSimOptions;
  private readonly rand: () => number;
  private readonly tmp = new Float64Array(4);
  private readonly pickW = new Float64Array(64);
  private readonly pickE = new Int32Array(64);
  private readonly candE: Int32Array;
  private readonly candCum: Float64Array;
  private candN = 0;
  private candTotal = 0;
  private candTimer = 0;
  private candX = Infinity;
  private candZ = Infinity;
  private readonly benchX: Float64Array;
  private readonly benchZ: Float64Array;
  private readonly benchYaw: Float32Array;
  private readonly benchOcc: Uint8Array;
  private readonly benchCand: Int32Array;
  private benchN = 0;
  private frame = 0;
  private lastClock = -1;
  private lastFx = NaN;
  private lastFz = NaN;
  private retirePtr = 0;
  private fx = 0;
  private fz = 0;
  private visible: VisibleFn = () => false;
  private now = 0;
  private clock = 0;

  constructor(o: CrowdSimOptions) {
    this.o = o;
    this.max = o.max;
    this.graph = o.graph;
    this.rand = rng(o.seed ?? 0xa5a1);
    const n = o.max;
    this.state = new Uint8Array(n); this.edge = new Int32Array(n).fill(-1); this.dir = new Int8Array(n);
    this.dist = new Float64Array(n); this.speed = new Float32Array(n); this.cur = new Float32Array(n);
    this.latFrac = new Float32Array(n); this.latCur = new Float32Array(n);
    this.x = new Float64Array(n); this.y = new Float32Array(n); this.z = new Float64Array(n);
    this.offX = new Float32Array(n); this.offZ = new Float32Array(n); this.yaw = new Float32Array(n);
    this.fade = new Float32Array(n); this.timer = new Float32Array(n); this.weave = new Float32Array(n);
    this.seed = new Uint32Array(n); this.jcount = new Uint32Array(n); this.grouped = new Uint8Array(n);
    this.acc = new Float32Array(n); this.dFocus = new Float32Array(n); this.vis = new Uint8Array(n);
    this.phaseBase = new Float64Array(n); this.freq = new Float32Array(n); this.amp = new Float32Array(n); this.sit = new Float32Array(n);
    this.bench = new Int32Array(n).fill(-1);
    this.shirt = new Float32Array(n); this.pants = new Float32Array(n); this.skin = new Float32Array(n); this.hair = new Float32Array(n);
    this.shoes = new Float32Array(n); this.pack = new Float32Array(n); this.flags = new Float32Array(n);
    this.height = new Float32Array(n); this.width = new Float32Array(n);

    const E = o.graph.edges.length;
    this.candE = new Int32Array(E);
    this.candCum = new Float64Array(E);
    this.scoreEdges();

    // benches from amenities: sit facing the nearest walkway
    const benches = (o.amenities ?? []).filter((a) => a.kind === 'bench' && !o.blocked(a.x, a.z, 0.2));
    this.benchX = new Float64Array(benches.length); this.benchZ = new Float64Array(benches.length);
    this.benchYaw = new Float32Array(benches.length); this.benchOcc = new Uint8Array(benches.length);
    this.benchCand = new Int32Array(benches.length);
    benches.forEach((b, i) => {
      this.benchX[i] = b.x; this.benchZ[i] = b.z;
      let best = 25, bx = 0, bz = 0, found = false;
      for (const e of o.graph.edges) {
        if (b.x < e.minX - best || b.x > e.maxX + best || b.z < e.minZ - best || b.z > e.maxZ + best) continue;
        const p = e.line.pts;
        for (let k = 0; k < p.length - 1; k++) {
          const dx = p[k + 1][0] - p[k][0], dz = p[k + 1][1] - p[k][1];
          const l2 = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((b.x - p[k][0]) * dx + (b.z - p[k][1]) * dz) / l2));
          const qx = p[k][0] + dx * t, qz = p[k][1] + dz * t;
          const d = Math.hypot(qx - b.x, qz - b.z);
          if (d < best && d > 0.2) { best = d; bx = qx; bz = qz; found = true; }
        }
      }
      this.benchYaw[i] = found ? Math.atan2(bx - b.x, bz - b.z) : this.rand() * Math.PI * 2;
    });
  }

  /** Popularity per edge from Palm Walk, landmark hotspots and nearby food; flags edges that run through buildings. */
  private scoreEdges(): void {
    const { graph, blocked } = this.o;
    const hotspots = this.o.hotspots ?? DEFAULT_HOTSPOTS;
    const amen = (this.o.amenities ?? []).filter((a) => FOOD.has(a.kind) || a.kind === 'library');
    const anyPalm = graph.edges.some((e) => e.palm);
    const mid = this.tmp;
    for (const e of graph.edges) {
      e.line.sample(e.len / 2, mid);
      const mx = mid[0], mz = mid[1];
      let hot = 1, lunch = 0;
      const palm = anyPalm ? e.palm : Math.abs(mx - PALM_FALLBACK.x) < 10 && mz > PALM_FALLBACK.z0 && mz < PALM_FALLBACK.z1;
      if (palm) hot += 3.2;
      for (const h of hotspots) {
        const g = Math.exp(-((mx - h.x) ** 2 + (mz - h.z) ** 2) / (h.r * h.r));
        hot += h.w * g;
        lunch += (h.lunch ?? 0) * g;
      }
      let food = 0;
      for (const a of amen) {
        if (Math.abs(a.x - mx) > 55 || Math.abs(a.z - mz) > 55) continue;
        if ((a.x - mx) ** 2 + (a.z - mz) ** 2 < 55 * 55) food += a.kind === 'library' ? 0.5 : 0.35;
      }
      hot += Math.min(2, food);
      if (e.kind === 'cycleway' || e.kind === 'path') hot *= 0.6;
      e.hot = hot;
      e.lunch = lunch;
      // indoor: more than half of the samples fall inside a building footprint
      const steps = Math.max(2, Math.ceil(e.len / 3));
      let b = 0;
      for (let k = 0; k < steps; k++) {
        e.line.sample(((k + 0.5) / steps) * e.len, mid);
        if (blocked(mid[0], mid[1], 0.05)) b++;
      }
      e.inside = b / steps;
      e.indoor = e.inside > 0.5;
    }
  }

  /** Advances the crowd. visible(x, y, z) says whether a point is in the camera view. timeNow is the shader uTime. */
  update(dt: number, clock: number, fx: number, fz: number, visible: VisibleFn, timeNow: number): void {
    this.frame++;
    this.fx = fx; this.fz = fz; this.visible = visible; this.now = timeNow; this.clock = clock;
    let refill = this.lastClock < 0;
    if (this.lastClock >= 0) {
      let dc = clock - this.lastClock;
      dc = ((dc % DAY) + DAY + DAY / 2) % DAY - DAY / 2;
      if (Math.abs(dc) > 900) refill = true;
    }
    if (Number.isFinite(this.lastFx) && Math.hypot(fx - this.lastFx, fz - this.lastFz) > 300) refill = true;
    this.lastClock = clock; this.lastFx = fx; this.lastFz = fz;

    this.desired = Math.round(this.max * (this.o.gameDay ? Math.max(0.82, crowdDensity(clock)) : crowdDensity(clock)));
    this.candTimer -= dt;
    if (refill || this.candTimer <= 0 || Math.hypot(fx - this.candX, fz - this.candZ) > 15) this.rebuildCandidates();

    if (refill) {
      for (let i = 0; i < this.max; i++) if (this.state[i] !== AGENT.FREE) this.free(i);
      let tries = this.desired * 3 + 20;
      while (this.active < this.desired && tries-- > 0) this.trySpawn(true);
    }

    for (let i = 0; i < this.max; i++) {
      if (this.state[i] === AGENT.FREE) continue;
      this.acc[i] += dt;
      const far = this.dFocus[i] > 100;
      if (!far || (i + this.frame) % 3 === 0) {
        const step = Math.min(this.acc[i], 0.5);
        this.acc[i] = 0;
        this.step(i, step);
        if (this.state[i] === AGENT.FREE) continue;
      }
      const d = Math.hypot(this.x[i] - fx, this.z[i] - fz);
      this.dFocus[i] = d;
      this.vis[i] = visible(this.x[i], this.y[i], this.z[i]) ? 1 : 0;
      const { bounds } = this.o;
      if (d > RECYCLE_R || this.x[i] < bounds.minX || this.x[i] > bounds.maxX || this.z[i] < bounds.minZ || this.z[i] > bounds.maxZ) { this.free(i); continue; }
      if (this.state[i] === AGENT.SIT && this.timer[i] <= 0 && !this.vis[i]) { this.free(i); continue; }
    }

    // grow toward the schedule (spawning out of view or far away), shrink only out of view
    if (this.active < this.desired) {
      const gap = this.desired - this.active;
      let k = Math.min(gap, Math.max(4, Math.ceil(gap / 8)));
      while (k-- > 0) this.trySpawn(false);
    } else if (this.active > this.desired + 4) {
      let k = 4;
      for (let n = 0; n < this.max && k > 0; n++) {
        const i = (this.retirePtr = (this.retirePtr + 1) % this.max);
        if (this.state[i] !== AGENT.FREE && !this.vis[i] && this.dFocus[i] > 35) { this.free(i); k--; }
      }
    }
  }

  private rebuildCandidates(): void {
    const { graph } = this.o;
    const fx = this.fx, fz = this.fz;
    this.candX = fx; this.candZ = fz; this.candTimer = 0.5;
    const lf = lunchFactor(this.clock);
    let total = 0, n = 0;
    const R = SPAWN_R;
    for (let i = 0; i < graph.edges.length; i++) {
      const e = graph.edges[i];
      if (e.indoor || e.maxX < fx - R || e.minX > fx + R || e.maxZ < fz - R || e.minZ > fz + R) continue;
      // favour edges near the focus, so the player's surroundings read as busy rather than spreading
      // the pool evenly over a 240 m disc (weight 1 at the player, 0.5 at 85 m, 0.11 at 240 m)
      const ex = (e.minX + e.maxX) / 2 - fx, ez = (e.minZ + e.maxZ) / 2 - fz;
      const near = 1 / (1 + (ex * ex + ez * ez) / (NEAR_BIAS_R * NEAR_BIAS_R));
      total += Math.min(e.len, 60) * (e.hot + e.lunch * lf) * (1 - e.inside) * near;
      this.candE[n] = i; this.candCum[n] = total; n++;
    }
    this.candN = n; this.candTotal = total;
    let b = 0;
    for (let i = 0; i < this.benchX.length; i++) {
      if (Math.hypot(this.benchX[i] - fx, this.benchZ[i] - fz) < R) this.benchCand[b++] = i;
    }
    this.benchN = b;
  }

  private free(i: number): void {
    if (this.state[i] === AGENT.FREE) return;
    if (this.bench[i] >= 0) { this.benchOcc[this.bench[i]]--; this.bench[i] = -1; }
    this.state[i] = AGENT.FREE;
    this.edge[i] = -1;
    this.active--;
  }

  private alloc(): number {
    for (let i = 0; i < this.max; i++) if (this.state[i] === AGENT.FREE) return i;
    return -1;
  }

  private setLook(i: number): void {
    const l = randomLook(this.rand);
    if (this.o.gameDay && this.rand() < 0.72) l.shirt = FAN_SHIRTS[Math.floor(this.rand() * FAN_SHIRTS.length)];
    this.shirt[i] = l.shirt; this.pants[i] = l.pants; this.skin[i] = l.skin; this.hair[i] = l.hair;
    this.shoes[i] = l.shoes; this.pack[i] = l.backpack; this.flags[i] = l.flags; this.height[i] = l.height; this.width[i] = l.width;
  }

  /** Writes the world position of (edge, dist, dir, lateral) into tmp[0], tmp[1]; tangent of travel into tmp[2], tmp[3]. */
  private pose(e: number, dist: number, dir: number, lat: number): void {
    const t = this.tmp;
    this.o.graph.edges[e].line.sample(dist, t);
    const tx = t[2] * dir, tz = t[3] * dir;
    // right of travel in the x-east / z-south frame is (-tz, tx)
    t[0] += -tz * lat; t[1] += tx * lat; t[2] = tx; t[3] = tz;
  }

  private place(i: number, initial: boolean): void {
    this.pose(this.edge[i], this.dist[i], this.dir[i], this.latCur[i]);
    this.x[i] = this.tmp[0]; this.z[i] = this.tmp[1];
    this.y[i] = this.o.heightAt(this.x[i], this.z[i]);
    this.offX[i] = 0; this.offZ[i] = 0;
    this.fade[i] = initial ? 1 : 0;
    this.acc[i] = 0;
    this.dFocus[i] = Math.hypot(this.x[i] - this.fx, this.z[i] - this.fz);
    this.vis[i] = this.visible(this.x[i], this.y[i], this.z[i]) ? 1 : 0;
  }

  private walkSpeed(): number {
    const r = (this.rand() + this.rand()) / 2;
    return Math.min(1.6, 1.1 + r * 0.5 + classChangePulse(this.clock) * 0.08);
  }

  /** Starts a walker on an edge (public for tests and scripted spawns). Returns the agent index or -1. */
  spawnWalker(edge: number, dist: number, dir: 1 | -1, speed: number, latFrac = 0, initial = true, seed?: number): number {
    const i = this.alloc();
    if (i < 0) return -1;
    this.state[i] = AGENT.WALK;
    this.active++;
    this.edge[i] = edge; this.dist[i] = dist; this.dir[i] = dir;
    this.speed[i] = speed; this.cur[i] = speed;
    this.latFrac[i] = latFrac;
    this.latCur[i] = latFrac * this.o.graph.edges[edge].hw;
    this.seed[i] = seed ?? (this.rand() * 0xffffffff) >>> 0;
    this.jcount[i] = 0;
    this.grouped[i] = seed === undefined ? 0 : 1;
    this.timer[i] = 0;
    this.weave[i] = 4 + this.rand() * 10;
    this.amp[i] = 1; this.sit[i] = 0;
    this.setLook(i);
    this.freq[i] = (Math.PI * 2 * speed) / (STRIDE * this.height[i]);
    this.phaseBase[i] = this.rand() * Math.PI * 2;
    this.place(i, initial);
    this.pose(edge, dist, dir, 0);
    this.yaw[i] = Math.atan2(this.tmp[2], this.tmp[3]);
    return i;
  }

  private spawnOk(x: number, z: number, initial: boolean): boolean {
    const d = Math.hypot(x - this.fx, z - this.fz);
    if (d > SPAWN_R) return false;
    const { bounds } = this.o;
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
    if (initial) return d > 3;
    if (d < MIN_HIDDEN_SPAWN) return false;
    if (d < MIN_VISIBLE_SPAWN && this.visible(x, this.o.heightAt(x, z), z)) return false;
    return true;
  }

  private trySpawn(initial: boolean): boolean {
    if (this.active >= this.max) return false;
    const idle = this.rand() < (this.o.gameDay ? Math.max(0.34, idleFraction(this.clock)) : idleFraction(this.clock));
    if (idle && this.benchN > 0 && this.rand() < 0.4 && this.trySpawnSitter(initial)) return true;
    if (this.candN === 0) return false;
    const { graph, blocked } = this.o;
    for (let attempt = 0; attempt < 10; attempt++) {
      const r = this.rand() * this.candTotal;
      let lo = 0, hi = this.candN - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.candCum[m] < r) lo = m + 1; else hi = m; }
      const e = this.candE[lo];
      const edge = graph.edges[e];
      const dist = this.rand() * edge.len;
      const dir: 1 | -1 = this.rand() < 0.5 ? 1 : -1;
      if (idle) { if (this.spawnGroup(e, dist, dir, initial)) return true; continue; }
      // keep right most of the time
      const latFrac = this.rand() < 0.8 ? 0.15 + this.rand() * 0.65 : -(0.1 + this.rand() * 0.7);
      this.pose(e, dist, dir, latFrac * edge.hw);
      const x = this.tmp[0], z = this.tmp[1];
      if (!this.spawnOk(x, z, initial) || blocked(x, z, 0.35)) continue;
      const speed = this.walkSpeed();
      const pair = this.rand() < 0.26 && this.active + 2 <= this.max;
      const seed = pair ? (this.rand() * 0xffffffff) >>> 0 : undefined;
      const a = this.spawnWalker(e, dist, dir, speed, latFrac, initial, seed);
      if (pair && a >= 0) {
        const step = Math.min(0.9, 0.75 / edge.hw);
        const f2 = latFrac > 0 ? latFrac - step : latFrac + step;
        const d2 = Math.max(0, Math.min(edge.len, dist + (this.rand() - 0.5) * 0.8));
        this.pose(e, d2, dir, f2 * edge.hw);
        if (!blocked(this.tmp[0], this.tmp[1], 0.35)) this.spawnWalker(e, d2, dir, speed, f2, initial, seed);
      }
      return true;
    }
    return false;
  }

  private spawnGroup(e: number, dist: number, dir: 1 | -1, initial: boolean): boolean {
    const { graph, blocked } = this.o;
    const edge = graph.edges[e];
    let side = this.rand() < 0.5 ? 1 : -1;
    let centerLat = 0;
    let ok = false;
    for (let k = 0; k < 3 && !ok; k++) {
      centerLat = k < 2 ? side * (edge.hw + 1.1 + this.rand() * 1.4) : side * edge.hw * 0.5;
      this.pose(e, dist, dir, centerLat);
      ok = this.spawnOk(this.tmp[0], this.tmp[1], initial) && !blocked(this.tmp[0], this.tmp[1], 0.9);
      if (!ok) side = -side;
    }
    if (!ok) return false;
    const cxw = this.tmp[0], czw = this.tmp[1];
    const size = 2 + Math.floor(this.rand() * 3);
    const radius = 0.5 + 0.1 * size;
    const base = this.rand() * Math.PI * 2;
    const timer = 25 + this.rand() * 80;
    const seed = (this.rand() * 0xffffffff) >>> 0;
    const speed = this.walkSpeed();
    let made = 0;
    for (let m = 0; m < size; m++) {
      const a = base + (m / size) * Math.PI * 2 + (this.rand() - 0.5) * 0.4;
      const md = Math.max(0, Math.min(edge.len, dist + Math.cos(a) * radius));
      const ml = centerLat + Math.sin(a) * radius;
      this.pose(e, md, dir, ml);
      const x = this.tmp[0], z = this.tmp[1];
      if (blocked(x, z, 0.25) || !this.spawnOk(x, z, initial)) continue;
      const i = this.spawnWalker(e, md, dir, speed, side * (0.25 + this.rand() * 0.5), initial, seed);
      if (i < 0) break;
      this.state[i] = AGENT.STAND;
      this.cur[i] = 0;
      this.latCur[i] = ml;
      this.timer[i] = timer + this.rand() * 6;
      this.amp[i] = 0;
      this.freq[i] = 0;
      this.place(i, initial);
      this.yaw[i] = Math.atan2(cxw - this.x[i], czw - this.z[i]);
      made++;
    }
    return made > 0;
  }

  private trySpawnSitter(initial: boolean): boolean {
    for (let attempt = 0; attempt < 4; attempt++) {
      const b = this.benchCand[Math.floor(this.rand() * this.benchN)];
      if (this.benchOcc[b] >= 2) continue;
      const yaw = this.benchYaw[b];
      // seat offset along the bench (perpendicular to the facing direction)
      const s = this.benchOcc[b] === 0 ? (this.rand() < 0.5 ? -0.32 : 0.32) : 0.32;
      const x = this.benchX[b] + Math.cos(yaw) * s, z = this.benchZ[b] - Math.sin(yaw) * s;
      if (!this.spawnOk(x, z, initial) || this.o.blocked(x, z, 0.2)) continue;
      const i = this.alloc();
      if (i < 0) return false;
      this.state[i] = AGENT.SIT;
      this.active++;
      this.benchOcc[b]++;
      this.bench[i] = b;
      this.edge[i] = -1;
      this.cur[i] = 0; this.speed[i] = 0; this.freq[i] = 0; this.amp[i] = 0; this.sit[i] = 1;
      this.timer[i] = 40 + this.rand() * 200;
      this.setLook(i);
      this.phaseBase[i] = 0;
      this.x[i] = x; this.z[i] = z; this.y[i] = this.o.heightAt(x, z);
      this.offX[i] = 0; this.offZ[i] = 0;
      this.yaw[i] = yaw;
      this.fade[i] = initial ? 1 : 0;
      this.acc[i] = 0;
      this.dFocus[i] = Math.hypot(x - this.fx, z - this.fz);
      this.vis[i] = this.visible(x, this.y[i], z) ? 1 : 0;
      return true;
    }
    return false;
  }

  private chooseNext(i: number, cur: number, node: number, adx: number, adz: number): number {
    const { graph } = this.o;
    const list = graph.adj[node];
    let n = 0, total = 0;
    for (let k = 0; k < list.length && n < 64; k++) {
      const c = list[k];
      if (c === cur) continue;
      const ce = graph.edges[c];
      const out = ce.a === node ? ce.outA : ce.outB;
      const dot = Math.max(0, adx * out[0] + adz * out[1]);
      let w = 0.12 + 2.6 * dot * dot * dot + 0.4 * dot;
      w *= ce.indoor ? 0.03 : Math.sqrt(ce.hot) * (1 - ce.inside) * (1 - ce.inside);
      this.pickW[n] = w; this.pickE[n] = c; n++; total += w;
    }
    if (n === 0) return -1;
    // hash of (agent group seed, node, junction count): agents walking together choose alike
    let r = (hash32(this.seed[i] ^ Math.imul(node + 1, 0x9e3779b1) ^ Math.imul(this.jcount[i] + 1, 0x85ebca6b)) / 4294967296) * total;
    for (let k = 0; k < n; k++) { r -= this.pickW[k]; if (r <= 0) return this.pickE[k]; }
    return this.pickE[n - 1];
  }

  private step(i: number, dt: number): void {
    const st = this.state[i];
    this.fade[i] = Math.min(1, this.fade[i] + dt / 1.2);
    const decay = Math.exp(-dt / 0.9);
    this.offX[i] *= decay; this.offZ[i] *= decay;
    if (st === AGENT.SIT) {
      this.timer[i] -= dt;
      return;
    }
    if (st === AGENT.STAND) {
      this.timer[i] -= dt;
      this.amp[i] += (0 - this.amp[i]) * Math.min(1, dt * 4);
      if (this.timer[i] > 0) return;
      this.state[i] = AGENT.WALK;
      this.cur[i] = 0;
    }
    // walking
    const { graph } = this.o;
    const target = this.speed[i];
    const a = 0.9 * dt;
    this.cur[i] += Math.max(-a, Math.min(a, target - this.cur[i]));
    this.dist[i] += this.cur[i] * dt * this.dir[i];
    for (let guard = 0; guard < 4; guard++) {
      const e = graph.edges[this.edge[i]];
      const d = this.dist[i];
      if (d >= 0 && d <= e.len) break;
      const atB = d > e.len;
      const node = atB ? e.b : e.a;
      const over = atB ? d - e.len : -d;
      const inA = atB ? e.outB : e.outA; // arrival direction is minus the direction leaving this node into e
      const next = this.chooseNext(i, this.edge[i], node, -inA[0], -inA[1]);
      if (next < 0) {
        // dead end (often a building entrance): go inside when nobody sees it, otherwise turn around
        if (!this.vis[i] && this.dFocus[i] > 30) { this.free(i); return; }
        this.dir[i] = -this.dir[i];
        this.dist[i] = atB ? Math.max(0, e.len - over) : Math.min(e.len, over);
        this.latCur[i] = -this.latCur[i];
        continue;
      }
      const ne = graph.edges[next];
      const fromA = ne.a === node;
      const out = fromA ? ne.outA : ne.outB;
      const nx = graph.nodes[node][0], nz = graph.nodes[node][1];
      // keep the walker where it is: express its last position in the new edge's along / lateral axes
      const relx = this.x[i] - this.offX[i] - nx, relz = this.z[i] - this.offZ[i] - nz;
      const along = relx * out[0] + relz * out[1];
      const lat = relx * -out[1] + relz * out[0];
      const lim = ne.hw + 1.2;
      this.latCur[i] = Math.max(-lim, Math.min(lim, lat));
      const s = Math.max(0, along + over);
      this.edge[i] = next;
      this.dir[i] = fromA ? 1 : -1;
      this.dist[i] = fromA ? s : ne.len - s;
      this.jcount[i]++;
    }
    const e = graph.edges[this.edge[i]];
    if (this.dist[i] < 0 || this.dist[i] > e.len) this.dist[i] = Math.max(0, Math.min(e.len, this.dist[i]));

    // lateral: drift toward the preferred lane, weave a little, stay out of buildings
    if (!this.grouped[i]) {
      this.weave[i] -= dt;
      if (this.weave[i] <= 0) {
        this.weave[i] = 6 + this.rand() * 10;
        this.latFrac[i] = Math.max(-0.9, Math.min(0.9, this.latFrac[i] + (this.rand() - 0.5) * 0.3));
      }
    }
    const lt = this.latFrac[i] * e.hw;
    const ls = 0.45 * dt;
    this.latCur[i] += Math.max(-ls, Math.min(ls, lt - this.latCur[i]));

    const px = this.x[i], pz = this.z[i];
    this.pose(this.edge[i], this.dist[i], this.dir[i], this.latCur[i]);
    let nx = this.tmp[0], nz = this.tmp[1];
    const tx = this.tmp[2], tz = this.tmp[3];
    if ((i + this.frame) % 5 === 0 && this.o.blocked(nx + this.offX[i], nz + this.offZ[i], 0.3)) {
      this.latFrac[i] *= 0.5;
      this.latCur[i] *= 0.8;
      this.pose(this.edge[i], this.dist[i], this.dir[i], this.latCur[i]);
      nx = this.tmp[0]; nz = this.tmp[1];
    }
    // after a junction switch the raw pose can jump; absorb it into the decaying offset
    const rx = nx + this.offX[i], rz = nz + this.offZ[i];
    const jump = Math.hypot(rx - px, rz - pz);
    if (jump > this.cur[i] * dt + 0.02) { this.offX[i] = px - nx; this.offZ[i] = pz - nz; }
    this.x[i] = nx + this.offX[i];
    this.z[i] = nz + this.offZ[i];
    this.y[i] = this.o.heightAt(this.x[i], this.z[i]);

    // face the actual motion (includes lateral drift and corner cutting), else the path tangent
    const mx = this.x[i] - px, mz = this.z[i] - pz;
    const moving = this.cur[i] > 0.2 && mx * mx + mz * mz > 1e-6;
    let dy = (moving ? Math.atan2(mx, mz) : Math.atan2(tx, tz)) - this.yaw[i];
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yaw[i] += dy * Math.min(1, dt * 5);

    // animation: amplitude follows speed; phase stays continuous when the step rate changes
    this.amp[i] += (Math.min(1, this.cur[i] / 0.9) - this.amp[i]) * Math.min(1, dt * 4);
    const f = (Math.PI * 2 * this.cur[i]) / (STRIDE * this.height[i]);
    if (Math.abs(f - this.freq[i]) > 1e-3) {
      this.phaseBase[i] = (this.phaseBase[i] + this.now * (this.freq[i] - f)) % (Math.PI * 2);
      this.freq[i] = f;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Rendering

export interface CrowdOptions {
  /** pool size override (default 500 desktop, 220 mobile) */
  max?: number;
  seed?: number;
  hotspots?: Hotspot[];
  gameDay?: boolean;
}

const LOD_NEAR = 115;
const LOD_FAR = 125;

interface PersonMesh { mesh: THREE.InstancedMesh; cols: THREE.InstancedBufferAttribute; misc: THREE.InstancedBufferAttribute; walk: THREE.InstancedBufferAttribute }

function personMesh(geo: THREE.BufferGeometry, mat: THREE.Material, max: number, name: string): PersonMesh {
  const mk = (): THREE.InstancedBufferAttribute => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  };
  const cols = mk(), misc = mk(), walk = mk();
  geo.setAttribute('aCols', cols);
  geo.setAttribute('aMisc', misc);
  geo.setAttribute('aWalk', walk);
  const mesh = new THREE.InstancedMesh(geo, mat, max);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // culled per agent on the CPU
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), RECYCLE_R + 10);
  return { mesh, cols, misc, walk };
}

export function createCrowd(ctx: LifeContext, data: LifeData, opts: CrowdOptions = {}): LifeSystem & { readonly sim: CrowdSim } {
  const graph = buildWalkGraph(ctx.paths);
  const max = opts.max ?? (ctx.isMobile ? 220 : 500);
  const sim = new CrowdSim({
    graph, max, seed: opts.seed, heightAt: ctx.heightAt, blocked: ctx.blocked, bounds: ctx.bounds,
    amenities: data.amenities, hotspots: opts.hotspots, gameDay: opts.gameDay,
  });

  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, flatShading: true });
  patch(material, { key: 'asu-crowd', vertexDecl: PERSON_VERTEX_DECL, vertexPre: PERSON_VERTEX_PRE, fragmentDecl: PERSON_FRAGMENT_DECL, diffuse: PERSON_DIFFUSE });
  const near = personMesh(createPersonGeometry(), material, max, 'crowd-near');
  const far = personMesh(createPersonFarGeometry(), material, max, 'crowd-far');

  const root = new THREE.Group();
  root.name = 'crowd';
  root.add(near.mesh, far.mesh);

  // blob shadows: transparent octagons sharing the near instance matrices (desktop only)
  let blob: THREE.InstancedMesh | null = null;
  let blobMat: THREE.MeshBasicMaterial | null = null;
  if (!ctx.isMobile) {
    blobMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(EXTENDED.SHADOW_BLOB), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    patch(blobMat, {
      key: 'asu-crowd-blob',
      vertexDecl: 'varying float vBlobR;',
      vertexMain: 'vBlobR = length(position.xz) / 0.42;',
      fragmentDecl: 'varying float vBlobR;',
      diffuse: 'diffuseColor.a *= 0.3 * (1.0 - smoothstep(0.25, 1.0, vBlobR)) * (1.0 - uNight * 0.55);',
    });
    blob = new THREE.InstancedMesh(createBlobGeometry(), blobMat, max);
    blob.name = 'crowd-blob';
    blob.instanceMatrix = near.mesh.instanceMatrix;
    blob.count = 0;
    blob.castShadow = false;
    blob.receiveShadow = false;
    blob.frustumCulled = false;
    blob.renderOrder = 1;
    root.add(blob);
  }

  const frustum = new THREE.Frustum();
  const projView = new THREE.Matrix4();
  const sphere = new THREE.Sphere(new THREE.Vector3(), 1.4);
  const visible: VisibleFn = (x, y, z) => { sphere.center.set(x, y + 0.9, z); return frustum.intersectsSphere(sphere); };
  const lodFar = new Uint8Array(max);

  const write = (pm: PersonMesh, n: number, i: number, s: number): void => {
    const m = pm.mesh.instanceMatrix.array as Float32Array;
    const o = n * 16;
    const h = sim.height[i] * s, w = h * sim.width[i];
    const c = Math.cos(sim.yaw[i]), sn = Math.sin(sim.yaw[i]);
    m[o] = c * w; m[o + 1] = 0; m[o + 2] = -sn * w; m[o + 3] = 0;
    m[o + 4] = 0; m[o + 5] = h; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = sn * w; m[o + 9] = 0; m[o + 10] = c * w; m[o + 11] = 0;
    m[o + 12] = sim.x[i]; m[o + 13] = sim.y[i]; m[o + 14] = sim.z[i]; m[o + 15] = 1;
    const q = n * 4;
    const cols = pm.cols.array as Float32Array, misc = pm.misc.array as Float32Array, walk = pm.walk.array as Float32Array;
    cols[q] = sim.shirt[i]; cols[q + 1] = sim.pants[i]; cols[q + 2] = sim.skin[i]; cols[q + 3] = sim.hair[i];
    misc[q] = sim.pack[i]; misc[q + 1] = sim.shoes[i]; misc[q + 2] = sim.flags[i]; misc[q + 3] = 0;
    walk[q] = sim.phaseBase[i]; walk[q + 1] = sim.freq[i]; walk[q + 2] = sim.amp[i]; walk[q + 3] = sim.sit[i];
  };

  const finish = (pm: PersonMesh, n: number, focus: THREE.Vector3): void => {
    pm.mesh.count = n;
    pm.mesh.boundingSphere?.center.copy(focus);
    if (n > 0) {
      pm.mesh.instanceMatrix.needsUpdate = true;
      pm.cols.needsUpdate = true; pm.misc.needsUpdate = true; pm.walk.needsUpdate = true;
    }
  };

  const update = (f: LifeFrame): void => {
    const cam = ctx.camera;
    projView.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projView);
    sim.update(f.dt, f.clock, f.focus.x, f.focus.z, visible, timeUniform.value);

    let nn = 0, nf = 0;
    for (let i = 0; i < max; i++) {
      if (sim.state[i] === AGENT.FREE || !sim.vis[i]) continue;
      const d = sim.dFocus[i];
      if (d < LOD_NEAR) lodFar[i] = 0; else if (d > LOD_FAR) lodFar[i] = 1;
      const s = sim.fade[i] * (1 - smooth(FADE_START, RECYCLE_R, d));
      if (s < 0.01) continue;
      if (lodFar[i]) write(far, nf++, i, s); else write(near, nn++, i, s);
    }
    finish(near, nn, f.focus);
    finish(far, nf, f.focus);
    if (blob) blob.count = nn;
  };

  const dispose = (): void => {
    near.mesh.geometry.dispose();
    far.mesh.geometry.dispose();
    material.dispose();
    if (blob) { blob.geometry.dispose(); blobMat?.dispose(); }
    root.removeFromParent();
  };

  return { name: 'crowd', root, update, dispose, sim };
}
