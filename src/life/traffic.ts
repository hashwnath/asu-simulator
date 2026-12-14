import * as THREE from 'three';
import type { LifeContext, LifeData, LifeFrame, LifeSystem, RoadRecord, TransitRoute, TransitTrip } from './types';
import { Polyline } from './polyline';
import { rng, type Vec2 } from '../world/geom';
import { patch } from '../engine/materials';
import {
  BUS_BODY, CAR_KINDS, CAR_PAINTS, CAR_SHARE, VAN_PAINTS, VEHICLE_LENGTH,
  buildSignalGeometry, buildVehicleGeometry, type VehicleKind,
} from './vehicleGeometry';

/*
 * Road traffic, traffic signals and scheduled buses.
 *
 * Lane graph: drivable OSM roads are split at shared nodes, endpoints within 2 m are merged into
 * junction nodes, and every directed edge gets `lanes` lane polylines offset to the right of the
 * centreline (US). Lanes are trimmed back from junctions; short Bezier connectors join an incoming
 * lane to an outgoing lane, built lazily and cached.
 *
 * Cars: a fixed pool (120 desktop, 60 mobile) ticks at 5 Hz with the Intelligent Driver Model
 * (smooth gap keeping), chooses its route one edge ahead so it can pick the right lane early,
 * stops at red signals and waits at busy unsignalised junctions. Poses are interpolated per frame.
 * Cars spawn 60 to 450 m from the focus, out of view where possible, and are recycled when far,
 * stuck out of view, or at a dead end or the world edge.
 *
 * Buses: GTFS trips are placed at their scheduled position for the clock along the route shape,
 * snapped to the outer lane. They are obstacles for cars but do not react to them.
 *
 * Draw calls: 5 car body types + 1 bus + 1 signal mesh = 7.
 */

export const TICK = 0.2;
const SPAWN_MIN = 60;
const SPAWN_MAX = 450;
const BUS_CAP = 48;
const SIGNAL_CAP = 512;
/** Signal timing (seconds): green, amber and all-red per axis. */
export const SIGNAL_GREEN = 30;
export const SIGNAL_AMBER = 4;
export const SIGNAL_ALLRED = 1.5;
export const SIGNAL_CYCLE = 2 * (SIGNAL_GREEN + SIGNAL_AMBER + SIGNAL_ALLRED);
export const RED = 0, AMBER = 1, GREEN = 2;

const RANK: Record<RoadRecord['cls'], number> = { primary: 4, secondary: 3, tertiary: 2, unclassified: 1, residential: 1, service: 0 };
const LANE_W: Record<RoadRecord['cls'], number> = { primary: 3.5, secondary: 3.4, tertiary: 3.3, unclassified: 3.1, residential: 3.0, service: 2.8 };
/** Default speeds in m/s (posted limits around ASU: arterials 35 to 40 mph, streets 25 mph). */
const SPEED: Record<RoadRecord['cls'], number> = { primary: 17.0, secondary: 15.6, tertiary: 13.4, unclassified: 11.2, residential: 11.2, service: 6.7 };
const SPAWN_WEIGHT = [0, 0.3, 0.6, 0.85, 1];

// Intelligent Driver Model parameters
const IDM_A = 1.7; // m/s^2 comfortable acceleration
const IDM_B = 2.6; // m/s^2 comfortable braking
const IDM_S0 = 2.2; // m standstill gap
const MAX_BRAKE = 9;

/** maxspeed in the baked data: values up to 50 read as mph (US tagging), larger ones as km/h. */
/**
 * Share of the car pool on the road by hour (Tempe weekday shape: morning and evening peaks,
 * a busy midday, a quiet night). Linear between hours.
 */
const TRAFFIC_HOURLY = [0.16, 0.12, 0.1, 0.1, 0.14, 0.3, 0.6, 0.92, 1, 0.82, 0.74, 0.8, 0.86, 0.84, 0.82, 0.9, 1, 1, 0.88, 0.72, 0.6, 0.5, 0.38, 0.24];
export function trafficDensity(clock: number): number {
  const h = ((((clock % 86400) + 86400) % 86400) / 3600);
  const i = Math.floor(h), f = h - i;
  return TRAFFIC_HOURLY[i] * (1 - f) + TRAFFIC_HOURLY[(i + 1) % 24] * f;
}

export function speedFromRecord(r: RoadRecord): number {
  const m = r.maxspeed;
  if (m && m > 0) return m <= 50 ? m * 0.44704 : m / 3.6;
  return SPEED[r.cls];
}

/**
 * IDM acceleration. gap is bumper to bumper (m), dv = own speed minus leader speed.
 * Pass gap = Infinity for free road.
 */
export function idmAccel(v: number, v0: number, gap: number, dv: number, T = 1.4): number {
  const free = 1 - Math.pow(v / Math.max(v0, 0.1), 4);
  if (!Number.isFinite(gap)) return Math.max(-MAX_BRAKE, IDM_A * free);
  const sStar = IDM_S0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(IDM_A * IDM_B)));
  const g = Math.max(gap, 0.05);
  return Math.max(-MAX_BRAKE, Math.min(IDM_A, IDM_A * (free - (sStar / g) * (sStar / g))));
}

/** Lateral offset of lane i (0 = innermost / leftmost) from the road centreline, positive = right of travel. */
export function laneOffset(i: number, lanes: number, oneway: boolean, laneW: number, median: number): number {
  return oneway ? (i + 0.5 - lanes / 2) * laneW : median + (i + 0.5) * laneW;
}

/**
 * Signal state of one axis (0 or 1) of a junction at time t with phase offset. A junction whose
 * approaches all lie on one axis (a signalised crosswalk, or a side road we do not drive) gives
 * that axis 45 s green and a 15 s pedestrian phase instead.
 */
export function signalState(t: number, offset: number, axis: number, singleAxis = false): number {
  if (singleAxis) {
    const tau = (((t + offset) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
    if (axis === 1) return RED;
    return tau < SIGNAL_CYCLE - 15 - SIGNAL_AMBER ? GREEN : tau < SIGNAL_CYCLE - 15 ? AMBER : RED;
  }
  const half = SIGNAL_GREEN + SIGNAL_AMBER + SIGNAL_ALLRED;
  let tau = (((t + offset) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  if (axis === 1) tau = (tau - half + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  if (tau < SIGNAL_GREEN) return GREEN;
  if (tau < SIGNAL_GREEN + SIGNAL_AMBER) return AMBER;
  return RED;
}

/**
 * Distance along a route shape (cum = cumulative point distances) for a trip at clock seconds
 * after midnight, or -1 when the trip is not running. Handles trips past midnight (GTFS > 24 h).
 */
export function tripDistanceAt(trip: TransitTrip, cum: ArrayLike<number>, clock: number): number {
  const n = Math.min(trip.times.length, cum.length);
  if (n < 2) return -1;
  const times = trip.times;
  for (let k = 0; k < 3; k++) {
    const c = clock + (k === 0 ? 0 : k === 1 ? 86400 : -86400);
    const rel = c - trip.t0;
    if (rel < times[0] || rel > times[n - 1]) continue;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (times[m] <= rel) lo = m; else hi = m; }
    const dt = times[lo + 1] - times[lo];
    const u = dt > 0 ? Math.min(1, Math.max(0, (rel - times[lo]) / dt)) : 1;
    return cum[lo] + (cum[lo + 1] - cum[lo]) * u;
  }
  return -1;
}

// ---------------------------------------------------------------------------------------------
// Lane graph
// ---------------------------------------------------------------------------------------------

export interface GEdge { a: number; b: number; poly: Polyline; cls: RoadRecord['cls']; rank: number; lanes: number; oneway: boolean; speed: number; laneW: number; median: number; name: string | null }
export interface GNode { x: number; z: number; edges: number[]; outs: number[]; ins: number[]; atEdge: boolean; setback: number; maxHalfW: number; maxRank: number; cluster: number }
export interface Seg {
  poly: Polyline;
  /** 0 lane, 1 connector */
  kind: 0 | 1;
  dEdge: number;
  laneIdx: number;
  /** connector: target lane; lane: -1 */
  to: number;
  vmax: number;
  /** junction node at the end of this segment (lane) or the node it crosses (connector) */
  node: number;
  sigCluster: number;
  sigAxis: number;
  /** approach axis at the end node, for the unsignalised junction rule */
  axis: number;
}
export interface SignalApproach { dEdge: number; axis: number; x: number; z: number; dx: number; dz: number }
export interface SignalCluster { x: number; z: number; offset: number; approaches: SignalApproach[]; singleAxis: boolean }

const cellKey = (x: number, z: number, size: number): number => (Math.floor(x / size) + 32768) * 65536 + (Math.floor(z / size) + 32768);

export class LaneGraph {
  nodes: GNode[] = [];
  edges: GEdge[] = [];
  segs: Seg[] = [];
  /** lane segment ids per directed edge (edge * 2 + dir), innermost first; empty when not drivable that way */
  dLanes: number[][] = [];
  /** per directed edge: start tangent (x, z) and end tangent (x, z) */
  dTan: Float64Array = new Float64Array(0);
  clusters: SignalCluster[] = [];
  readonly spawnGrid = new Map<number, number[]>();
  readonly outerGrid = new Map<number, number[]>();
  private connCache = new Map<number, number>();
  private tmp = new Float64Array(4);

  constructor(roads: RoadRecord[], signals: Vec2[], bounds?: { minX: number; maxX: number; minZ: number; maxZ: number }) {
    const drivable = roads.filter((r) => RANK[r.cls] > 0 && r.pts.length >= 2);
    // 1. split ways at points shared with another way (OSM junction nodes)
    const key = (p: Vec2): string => `${Math.round(p[0] * 10)}:${Math.round(p[1] * 10)}`;
    const refs = new Map<string, number>();
    for (const r of drivable) {
      const seen = new Set<string>();
      for (const p of r.pts) { const k = key(p); if (!seen.has(k)) { seen.add(k); refs.set(k, (refs.get(k) ?? 0) + 1); } }
    }
    const nodeGrid = new Map<number, number[]>();
    const findOrAdd = (x: number, z: number): number => {
      const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const list = nodeGrid.get((cx + i + 32768) * 65536 + cz + j + 32768);
        if (!list) continue;
        for (const n of list) { const nd = this.nodes[n]; if ((nd.x - x) ** 2 + (nd.z - z) ** 2 <= 4) return n; }
      }
      const id = this.nodes.length;
      const atEdge = bounds ? x < bounds.minX + 15 || x > bounds.maxX - 15 || z < bounds.minZ + 15 || z > bounds.maxZ - 15 : false;
      this.nodes.push({ x, z, edges: [], outs: [], ins: [], atEdge, setback: 0, maxHalfW: 0, maxRank: 0, cluster: -1 });
      const k = (cx + 32768) * 65536 + cz + 32768;
      const l = nodeGrid.get(k);
      if (l) l.push(id); else nodeGrid.set(k, [id]);
      return id;
    };
    for (const r of drivable) {
      const pieces: Vec2[][] = [];
      let cur: Vec2[] = [r.pts[0]];
      for (let i = 1; i < r.pts.length; i++) {
        cur.push(r.pts[i]);
        if (i < r.pts.length - 1 && (refs.get(key(r.pts[i])) ?? 0) >= 2) { pieces.push(cur); cur = [r.pts[i]]; }
      }
      pieces.push(cur);
      const lanes = Math.max(1, Math.min(4, Math.round(r.lanes) || 1));
      const rank = RANK[r.cls];
      for (const pc of pieces) {
        const a = findOrAdd(pc[0][0], pc[0][1]);
        const b = findOrAdd(pc[pc.length - 1][0], pc[pc.length - 1][1]);
        if (a === b) continue;
        const pts = pc.map((p) => [p[0], p[1]] as Vec2);
        pts[0] = [this.nodes[a].x, this.nodes[a].z];
        pts[pts.length - 1] = [this.nodes[b].x, this.nodes[b].z];
        const poly = new Polyline(pts);
        if (poly.length < 0.5) continue;
        const median = !r.oneway && lanes >= 2 && rank >= 3 ? 1.7 : 0;
        const id = this.edges.length;
        this.edges.push({ a, b, poly, cls: r.cls, rank, lanes, oneway: r.oneway, speed: speedFromRecord(r), laneW: LANE_W[r.cls], median, name: r.name });
        const halfW = r.oneway ? (lanes * LANE_W[r.cls]) / 2 : median + lanes * LANE_W[r.cls];
        for (const n of [a, b]) {
          const nd = this.nodes[n];
          nd.edges.push(id);
          nd.maxHalfW = Math.max(nd.maxHalfW, halfW);
          nd.maxRank = Math.max(nd.maxRank, rank);
        }
        this.nodes[a].outs.push(id * 2);
        this.nodes[b].ins.push(id * 2);
        if (!r.oneway) { this.nodes[b].outs.push(id * 2 + 1); this.nodes[a].ins.push(id * 2 + 1); }
      }
    }
    for (const nd of this.nodes) nd.setback = nd.edges.length >= 3 ? nd.maxHalfW + 1.5 : 0;

    // 2. directed tangents and lane polylines
    this.dTan = new Float64Array(this.edges.length * 2 * 4);
    for (let e = 0; e < this.edges.length; e++) {
      const E = this.edges[e];
      const P = E.poly, L = P.length;
      const k = Math.min(8, L / 2);
      P.sample(k, this.tmp); const sx = this.tmp[0] - P.pts[0][0], sz = this.tmp[1] - P.pts[0][1];
      P.sample(L - k, this.tmp); const last = P.pts[P.pts.length - 1]; const ex = last[0] - this.tmp[0], ez = last[1] - this.tmp[1];
      const sl = Math.hypot(sx, sz) || 1, el = Math.hypot(ex, ez) || 1;
      const t = this.dTan;
      t.set([sx / sl, sz / sl, ex / el, ez / el], e * 8);
      t.set([-ex / el, -ez / el, -sx / sl, -sz / sl], e * 8 + 4);
      for (let dir = 0; dir < 2; dir++) {
        const lanesOut: number[] = [];
        this.dLanes.push(lanesOut);
        if (dir === 1 && E.oneway) continue;
        const base = dir === 0 ? P : P.reversed();
        const s0 = Math.min(this.nodes[dir === 0 ? E.a : E.b].setback, 0.35 * L);
        const s1 = Math.min(this.nodes[dir === 0 ? E.b : E.a].setback, 0.35 * L);
        const trimmed = trimPolyline(base, s0, L - s1);
        for (let i = 0; i < E.lanes; i++) {
          const lane = trimmed.offset(laneOffset(i, E.lanes, E.oneway, E.laneW, E.median));
          const id = this.segs.length;
          this.segs.push({ poly: lane, kind: 0, dEdge: e * 2 + dir, laneIdx: i, to: -1, vmax: E.speed, node: dir === 0 ? E.b : E.a, sigCluster: -1, sigAxis: 0, axis: 0 });
          lanesOut.push(id);
          for (let d = 4; d < lane.length - 4; d += 20) {
            lane.sample(d, this.tmp);
            const ck = cellKey(this.tmp[0], this.tmp[1], 50);
            const l = this.spawnGrid.get(ck);
            if (l) l.push(id, d); else this.spawnGrid.set(ck, [id, d]);
          }
          if (i === E.lanes - 1) {
            for (let j = 0; j + 1 < lane.pts.length; j++) {
              const p = lane.pts[j], q = lane.pts[j + 1];
              const x0 = Math.floor(Math.min(p[0], q[0]) / 30), x1 = Math.floor(Math.max(p[0], q[0]) / 30);
              const z0 = Math.floor(Math.min(p[1], q[1]) / 30), z1 = Math.floor(Math.max(p[1], q[1]) / 30);
              for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
                const ck = (cx + 32768) * 65536 + cz + 32768;
                const l = this.outerGrid.get(ck);
                if (l) l.push(id, j); else this.outerGrid.set(ck, [id, j]);
              }
            }
          }
        }
      }
    }

    // 3. approach axes at every junction (used by the unsignalised junction rule)
    for (const nd of this.nodes) {
      if (!nd.ins.length) continue;
      const r0 = nd.ins[0];
      for (const de of nd.ins) {
        const axis = Math.abs(this.dTan[de * 4 + 2] * this.dTan[r0 * 4 + 2] + this.dTan[de * 4 + 3] * this.dTan[r0 * 4 + 3]) >= Math.SQRT1_2 ? 0 : 1;
        for (const s of this.dLanes[de]) this.segs[s].axis = axis;
      }
    }

    // 4. signal clusters
    this.buildSignals(signals);
  }

  dStart(de: number): number { const E = this.edges[de >> 1]; return de & 1 ? E.b : E.a; }
  dEnd(de: number): number { const E = this.edges[de >> 1]; return de & 1 ? E.a : E.b; }
  /** Half width of the carriageway to the right of the centreline for a directed edge. */
  rightHalfWidth(de: number): number { const E = this.edges[de >> 1]; return E.oneway ? (E.lanes * E.laneW) / 2 : E.median + E.lanes * E.laneW; }

  /** Signed turn angle from directed edge a into b (positive = right turn). */
  turn(a: number, b: number): number {
    const t = this.dTan;
    const ax = t[a * 4 + 2], az = t[a * 4 + 3], bx = t[b * 4], bz = t[b * 4 + 1];
    return Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
  }

  private buildSignals(signals: Vec2[]): void {
    const n = signals.length;
    if (!n) return;
    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      if ((signals[i][0] - signals[j][0]) ** 2 + (signals[i][1] - signals[j][1]) ** 2 < 40 * 40) parent[find(i)] = find(j);
    }
    const groups = new Map<number, number[]>();
    for (let i = 0; i < n; i++) { const r = find(i); const g = groups.get(r); if (g) g.push(i); else groups.set(r, [i]); }
    for (const members of groups.values()) {
      let cx = 0, cz = 0;
      for (const m of members) { cx += signals[m][0]; cz += signals[m][1]; }
      cx /= members.length; cz /= members.length;
      const cid = this.clusters.length;
      const nodes: number[] = [];
      for (let k = 0; k < this.nodes.length; k++) {
        const nd = this.nodes[k];
        if (nd.cluster >= 0 || nd.edges.length < 3) continue;
        let near = (nd.x - cx) ** 2 + (nd.z - cz) ** 2 < 30 * 30;
        if (!near) for (const m of members) if ((nd.x - signals[m][0]) ** 2 + (nd.z - signals[m][1]) ** 2 < 12 * 12) { near = true; break; }
        if (near) nodes.push(k);
      }
      if (!nodes.length) continue;
      for (const k of nodes) this.nodes[k].cluster = cid;
      const approaches: SignalApproach[] = [];
      let rx = 0, rz = 0;
      for (const k of nodes) {
        const nd = this.nodes[k];
        for (const de of nd.ins) {
          if (this.nodes[this.dStart(de)].cluster === cid || !this.dLanes[de].length) continue;
          const dx = this.dTan[de * 4 + 2], dz = this.dTan[de * 4 + 3];
          if (!approaches.length) { rx = dx; rz = dz; }
          const axis = Math.abs(dx * rx + dz * rz) >= Math.SQRT1_2 ? 0 : 1;
          const far = nd.setback * 0.85 + 1.2, side = this.rightHalfWidth(de) + 1.2;
          approaches.push({ dEdge: de, axis, x: nd.x + dx * far - dz * side, z: nd.z + dz * far + dx * side, dx, dz });
          for (const s of this.dLanes[de]) { this.segs[s].sigCluster = cid; this.segs[s].sigAxis = axis; }
        }
      }
      const singleAxis = !approaches.some((a) => a.axis === 1);
      this.clusters.push({ x: cx, z: cz, offset: (cid * 23.7) % SIGNAL_CYCLE, approaches, singleAxis });
    }
  }

  /** Connector segment from the end of lane `from` to the start of lane `to` (cached). */
  connector(from: number, to: number): number {
    const k = from * 2097152 + to;
    const hit = this.connCache.get(k);
    if (hit !== undefined) return hit;
    const A = this.segs[from], B = this.segs[to];
    const pa = A.poly.pts, pb = B.poly.pts;
    const p0 = pa[pa.length - 1], p1 = pb[0];
    const t = this.dTan;
    const t0x = t[A.dEdge * 4 + 2], t0z = t[A.dEdge * 4 + 3], t1x = t[B.dEdge * 4], t1z = t[B.dEdge * 4 + 1];
    const chord = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const dot = t0x * t1x + t0z * t1z;
    const kk = dot < -0.8 ? Math.max(chord * 0.9, 4) : chord * 0.42;
    const c0x = p0[0] + t0x * kk, c0z = p0[1] + t0z * kk, c1x = p1[0] - t1x * kk, c1z = p1[1] - t1z * kk;
    const pts: Vec2[] = [];
    const steps = chord < 0.5 ? 1 : 8;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps, w = 1 - u;
      pts.push([
        w * w * w * p0[0] + 3 * w * w * u * c0x + 3 * w * u * u * c1x + u * u * u * p1[0],
        w * w * w * p0[1] + 3 * w * w * u * c0z + 3 * w * u * u * c1z + u * u * u * p1[1],
      ]);
    }
    const ang = Math.abs(Math.atan2(t0x * t1z - t0z * t1x, dot));
    let vmax = Math.min(A.vmax, B.vmax);
    if (ang > 0.25) vmax = Math.min(vmax, Math.max(4.2, Math.sqrt(3.2 * Math.max(chord, 1) / (2 * Math.sin(Math.min(ang, 3) / 2)))));
    const id = this.segs.length;
    this.segs.push({ poly: new Polyline(pts), kind: 1, dEdge: A.dEdge, laneIdx: B.laneIdx, to, vmax, node: A.node, sigCluster: -1, sigAxis: 0, axis: A.axis });
    this.connCache.set(k, id);
    return id;
  }

  /**
   * Snap a point with travel direction (tx, tz) to the nearest outermost lane going the same way.
   * Writes [x, z, seg, distance along seg] into out and returns true, or false when none is within 9 m.
   */
  snapOuter(x: number, z: number, tx: number, tz: number, out: Float64Array): boolean {
    const cx = Math.floor(x / 30), cz = Math.floor(z / 30);
    let best = 81, bx = 0, bz = 0, bs = -1, bd = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const list = this.outerGrid.get((cx + i + 32768) * 65536 + cz + j + 32768);
      if (!list) continue;
      for (let k = 0; k < list.length; k += 2) {
        const s = list[k], si = list[k + 1];
        const P = this.segs[s].poly;
        const p = P.pts[si], q = P.pts[si + 1];
        const dx = q[0] - p[0], dz = q[1] - p[1];
        const l2 = dx * dx + dz * dz;
        if (l2 < 1e-6) continue;
        const l = Math.sqrt(l2);
        if ((dx * tx + dz * tz) / l < 0.85) continue;
        const u = Math.max(0, Math.min(1, ((x - p[0]) * dx + (z - p[1]) * dz) / l2));
        const px = p[0] + dx * u, pz = p[1] + dz * u;
        const d2 = (px - x) ** 2 + (pz - z) ** 2;
        if (d2 < best) { best = d2; bx = px; bz = pz; bs = s; bd = P.cum[si] + l * u; }
      }
    }
    if (bs < 0) return false;
    out[0] = bx; out[1] = bz; out[2] = bs; out[3] = bd;
    return true;
  }
}

/** Sub-polyline between distances s0 and s1 (s0 < s1). */
export function trimPolyline(p: Polyline, s0: number, s1: number): Polyline {
  const o = new Float64Array(4);
  if (s1 - s0 < 0.2) { const m = (s0 + s1) / 2; s0 = m - 0.1; s1 = m + 0.1; }
  const pts: Vec2[] = [];
  p.sample(s0, o); pts.push([o[0], o[1]]);
  for (let i = 0; i < p.pts.length; i++) if (p.cum[i] > s0 + 0.01 && p.cum[i] < s1 - 0.01) pts.push([p.pts[i][0], p.pts[i][1]]);
  p.sample(s1, o); pts.push([o[0], o[1]]);
  return new Polyline(pts);
}

// ---------------------------------------------------------------------------------------------
// Car simulation (no rendering; unit tested)
// ---------------------------------------------------------------------------------------------

export type VisibleFn = (x: number, z: number) => boolean;

export class TrafficSim {
  readonly g: LaneGraph;
  readonly cap: number;
  readonly rand: () => number;
  readonly heightAt: (x: number, z: number) => number;
  readonly kind: Uint8Array;
  readonly active: Uint8Array;
  readonly seg: Int32Array;
  readonly d: Float64Array;
  readonly v: Float64Array;
  readonly acc: Float64Array;
  readonly nextSeg: Int32Array;
  readonly plan: Int32Array;
  readonly vf: Float64Array;
  readonly head: Float64Array;
  readonly len: Float64Array;
  readonly hold: Uint8Array;
  readonly stuck: Float64Array;
  readonly committed: Uint8Array;
  readonly braking: Float32Array;
  readonly paint: Float32Array;
  // poses: previous and current tick (x, z, yaw, y, pitch)
  readonly prev: Float64Array;
  readonly cur: Float64Array;
  // buses as obstacles, filled by the bus system each frame
  readonly busSeg = new Int32Array(BUS_CAP).fill(-1);
  readonly busD = new Float64Array(BUS_CAP);
  readonly busV = new Float64Array(BUS_CAP);
  readonly busLen = new Float64Array(BUS_CAP);
  nBus = 0;
  /** Test hook: override the state of a signal axis. */
  signalOverride: ((cluster: number, axis: number, t: number) => number) | null = null;
  readonly sigState: Uint8Array;
  sigVersion = 0;
  private entSeg: Int32Array;
  private entD: Float64Array;
  private entV: Float64Array;
  private entLen: Float64Array;
  private order: Int32Array;
  private carPos: Int32Array;
  private headStamp = new Int32Array(0);
  private headIdx = new Int32Array(0);
  private occCount: Int32Array;
  private edgeCars: Int32Array;
  private occAxis: Int32Array;
  private free: Int32Array;
  private nFree: number;
  private tickNo = 0;
  private started = false;
  private lastFx = NaN;
  private lastFz = NaN;
  /** share of the pool that should be on the road (time of day, see trafficDensity); 1 = full pool */
  density = 1;
  private o4 = new Float64Array(4);
  private paints: { car: Float32Array; carCum: Float32Array; van: Float32Array; vanCum: Float32Array };
  private cmp: (a: number, b: number) => number;

  constructor(g: LaneGraph, cap: number, seed: number, heightAt: (x: number, z: number) => number) {
    this.g = g; this.cap = cap; this.rand = rng(seed); this.heightAt = heightAt;
    this.kind = new Uint8Array(cap);
    this.active = new Uint8Array(cap);
    this.seg = new Int32Array(cap);
    this.d = new Float64Array(cap);
    this.v = new Float64Array(cap);
    this.acc = new Float64Array(cap);
    this.nextSeg = new Int32Array(cap);
    this.plan = new Int32Array(cap);
    this.vf = new Float64Array(cap);
    this.head = new Float64Array(cap);
    this.len = new Float64Array(cap);
    this.hold = new Uint8Array(cap);
    this.stuck = new Float64Array(cap);
    this.committed = new Uint8Array(cap);
    this.braking = new Float32Array(cap);
    this.paint = new Float32Array(cap * 3);
    this.prev = new Float64Array(cap * 5);
    this.cur = new Float64Array(cap * 5);
    const ne = cap + BUS_CAP;
    this.entSeg = new Int32Array(ne);
    this.entD = new Float64Array(ne);
    this.entV = new Float64Array(ne);
    this.entLen = new Float64Array(ne);
    this.order = new Int32Array(ne);
    this.carPos = new Int32Array(cap);
    this.occCount = new Int32Array(g.nodes.length);
    this.occAxis = new Int32Array(g.nodes.length);
    this.edgeCars = new Int32Array(g.edges.length * 2);
    this.sigState = new Uint8Array(Math.max(1, g.clusters.length * 2));
    this.free = new Int32Array(cap);
    this.nFree = cap;
    for (let i = 0; i < cap; i++) this.free[i] = cap - 1 - i;
    // fixed body type per slot, by fleet share
    const shares = CAR_KINDS.map((k) => CAR_SHARE[k as Exclude<VehicleKind, 'bus'>]);
    for (let i = 0; i < cap; i++) {
      let r = this.rand() * shares.reduce((a, b) => a + b, 0), k = 0;
      while (k < shares.length - 1 && r > shares[k]) { r -= shares[k]; k++; }
      this.kind[i] = k;
      this.len[i] = VEHICLE_LENGTH[CAR_KINDS[k]];
    }
    const [car, carCum] = linearPalette(CAR_PAINTS), [van, vanCum] = linearPalette(VAN_PAINTS);
    this.paints = { car, carCum, van, vanCum };
    const es = this.entSeg, ed = this.entD;
    this.cmp = (a, b) => (es[a] - es[b]) || (ed[a] - ed[b]);
  }

  /** Number of active cars. */
  get count(): number { return this.cap - this.nFree; }

  /** Pick the edge after directed edge de. -1 = leave the world (or dead end with no way back). */
  pickNext(de: number): number {
    const g = this.g;
    const nd = g.nodes[g.dEnd(de)];
    const E = g.edges[de >> 1];
    let total = 0;
    for (const o of nd.outs) {
      if (o === (de ^ 1)) continue;
      total += this.weight(de, o, E);
    }
    if (total > 0) {
      let r = this.rand() * total;
      for (const o of nd.outs) {
        if (o === (de ^ 1)) continue;
        r -= this.weight(de, o, E);
        if (r <= 0) return o;
      }
    }
    if (nd.atEdge) return -1;
    return g.dLanes[de ^ 1]?.length ? de ^ 1 : -1;
  }

  private weight(de: number, o: number, E: GEdge): number {
    const g = this.g;
    if (!g.dLanes[o].length) return 0;
    const a = Math.abs(g.turn(de, o));
    const E2 = g.edges[o >> 1];
    let w = a < 0.5 ? 3 + (E2.name && E2.name === E.name ? 2 : 0) : a > 2.6 ? 0.03 : 1;
    w *= 0.6 + 0.3 * E2.rank;
    // drivers avoid streets that are already busy, which keeps queues from feeding on themselves
    return w / (1 + 0.3 * this.edgeCars[o] / g.dLanes[o].length);
  }

  /** Lane index on directed edge de for a turn of angle th at its end. */
  laneIndexFor(de: number, th: number, prevIdx: number): number {
    const n = this.g.dLanes[de].length;
    if (n <= 1) return 0;
    if (th > 0.5) return n - 1;
    if (th < -0.5) return 0;
    return this.rand() < 0.7 ? Math.min(prevIdx, n - 1) : Math.floor(this.rand() * n);
  }

  /** Put car c on lane seg at distance d, with nextDE the directed edge it takes after this lane. */
  enterLane(c: number, laneSeg: number, nextDE: number, d: number): void {
    this.seg[c] = laneSeg; this.d[c] = d; this.committed[c] = 0;
    if (nextDE < 0) { this.nextSeg[c] = -1; this.plan[c] = -1; return; }
    const after = this.pickNext(nextDE);
    const th = after >= 0 ? this.g.turn(nextDE, after) : 0;
    const idx = this.laneIndexFor(nextDE, th, this.g.segs[laneSeg].laneIdx);
    this.nextSeg[c] = this.g.connector(laneSeg, this.g.dLanes[nextDE][idx]);
    this.plan[c] = after;
  }

  /** Spawn a car on (or next to) lane seg s at distance d. Returns the car index or -1. */
  spawnAt(s: number, d: number, v = -1): number {
    if (!this.nFree) return -1;
    const c = this.free[--this.nFree];
    const g = this.g;
    const S = g.segs[s];
    const de = S.dEdge;
    const nxt = this.pickNext(de);
    const th = nxt >= 0 ? g.turn(de, nxt) : 0;
    const lanes = g.dLanes[de];
    const idx = Math.min(lanes.length - 1, th > 0.5 ? lanes.length - 1 : th < -0.5 ? 0 : S.laneIdx);
    const s2 = lanes[idx];
    const d2 = Math.max(0, Math.min(g.segs[s2].poly.length, d * (g.segs[s2].poly.length / Math.max(S.poly.length, 1e-3))));
    this.active[c] = 1;
    this.vf[c] = 0.88 + this.rand() * 0.2;
    this.head[c] = 0.9 + this.rand() * 0.6;
    this.v[c] = v >= 0 ? v : S.vmax * this.vf[c] * 0.75;
    this.acc[c] = 0; this.hold[c] = 0; this.stuck[c] = 0; this.braking[c] = 0;
    this.enterLane(c, s2, nxt, d2);
    // paint
    const van = CAR_KINDS[this.kind[c]] === 'van';
    const pal = van ? this.paints.van : this.paints.car, cum = van ? this.paints.vanCum : this.paints.carCum;
    const r = this.rand();
    let k = 0;
    while (k < cum.length - 1 && r > cum[k]) k++;
    this.paint[c * 3] = pal[k * 3]; this.paint[c * 3 + 1] = pal[k * 3 + 1]; this.paint[c * 3 + 2] = pal[k * 3 + 2];
    this.pose(c);
    for (let j = 0; j < 5; j++) this.prev[c * 5 + j] = this.cur[c * 5 + j];
    return c;
  }

  kill(c: number): void {
    if (!this.active[c]) return;
    this.active[c] = 0;
    this.free[this.nFree++] = c;
  }

  /** Current pose of car c into cur[]. */
  pose(c: number): void {
    const P = this.g.segs[this.seg[c]].poly;
    P.sample(this.d[c], this.o4);
    const x = this.o4[0], z = this.o4[1], tx = this.o4[2], tz = this.o4[3];
    const h = this.len[c] * 0.4;
    const hf = this.heightAt(x + tx * h, z + tz * h), hr = this.heightAt(x - tx * h, z - tz * h);
    const o = c * 5;
    this.cur[o] = x; this.cur[o + 1] = z; this.cur[o + 2] = Math.atan2(-tz, tx);
    this.cur[o + 3] = (hf + hr) / 2 + 0.05;
    this.cur[o + 4] = Math.atan2(hf - hr, 2 * h);
  }

  private segLen(s: number): number { return this.g.segs[s].poly.length; }

  private updateSignals(t: number): void {
    const cl = this.g.clusters;
    let changed = false;
    for (let i = 0; i < cl.length; i++) for (let a = 0; a < 2; a++) {
      const st = this.signalOverride ? this.signalOverride(i, a, t) : signalState(t, cl[i].offset, a, cl[i].singleAxis);
      if (this.sigState[i * 2 + a] !== st) { this.sigState[i * 2 + a] = st; changed = true; }
    }
    if (changed) this.sigVersion++;
  }

  /** Is car c (on a lane, at its end) blocked from entering the junction? Also sets commitment on amber. */
  private mustStop(c: number, remaining: number): boolean {
    const S = this.g.segs[this.seg[c]];
    if (S.kind !== 0) return false;
    if (this.nextSeg[c] < 0) return true;
    if (S.sigCluster >= 0) {
      const st = this.sigState[S.sigCluster * 2 + S.sigAxis];
      if (st === GREEN || this.committed[c]) return false;
      if (st === AMBER) {
        const v = this.v[c];
        if (remaining - this.len[c] / 2 > (v * v) / (2 * 3.5) + 1) return true;
        this.committed[c] = 1;
        return false;
      }
      return true;
    }
    const n = S.node;
    if (this.g.nodes[n].edges.length >= 3 && this.occCount[n] > 0 && this.occAxis[n] !== S.axis) return true;
    return false;
  }

  /** Advance one tick. fx, fz: focus; visible: camera visibility test used for spawn and recycle. */
  step(t: number, fx: number, fz: number, visible: VisibleFn, dt = TICK): void {
    const g = this.g;
    this.tickNo++;
    this.updateSignals(t);
    // grow per-segment lookup arrays (connectors are created lazily)
    if (this.headStamp.length < g.segs.length) {
      const n = Math.max(g.segs.length * 2, 1024);
      this.headStamp = new Int32Array(n); this.headIdx = new Int32Array(n);
    }
    // entries: cars plus buses, sorted by (segment, distance)
    let ne = 0;
    for (let c = 0; c < this.cap; c++) {
      if (!this.active[c]) continue;
      this.entSeg[ne] = this.seg[c]; this.entD[ne] = this.d[c]; this.entV[ne] = this.v[c]; this.entLen[ne] = this.len[c];
      this.carPos[c] = ne; ne++;
    }
    for (let b = 0; b < this.nBus; b++) {
      if (this.busSeg[b] < 0) continue;
      this.entSeg[ne] = this.busSeg[b]; this.entD[ne] = this.busD[b]; this.entV[ne] = this.busV[b]; this.entLen[ne] = this.busLen[b];
      ne++;
    }
    for (let k = 0; k < this.order.length; k++) { this.order[k] = k; if (k >= ne) this.entSeg[k] = 0x7fffffff; }
    this.order.sort(this.cmp);
    const order = this.order;
    // first (rearmost) entry of every occupied segment
    for (let k = 0; k < ne; k++) {
      const s = this.entSeg[order[k]];
      if (this.headStamp[s] !== this.tickNo) { this.headStamp[s] = this.tickNo; this.headIdx[s] = k; }
    }
    // junction occupancy from cars on connectors, cars per directed edge
    this.occCount.fill(0);
    this.edgeCars.fill(0);
    for (let c = 0; c < this.cap; c++) {
      if (!this.active[c]) continue;
      const S = g.segs[this.seg[c]];
      this.edgeCars[S.kind === 0 ? S.dEdge : g.segs[S.to].dEdge]++;
      if (S.kind === 1 && g.nodes[S.node].cluster < 0) { this.occCount[S.node]++; this.occAxis[S.node] = S.axis; }
    }
    // sorted position of every car
    const sortedPos = this.sortedPositions(ne);

    // 1. accelerations
    for (let c = 0; c < this.cap; c++) {
      if (!this.active[c]) continue;
      const s = this.seg[c];
      const S = g.segs[s];
      const L = S.poly.length;
      const d = this.d[c], v = this.v[c];
      const remaining = L - d;
      const half = this.len[c] / 2;
      let v0 = S.vmax * this.vf[c];
      const ns = this.nextSeg[c];
      if (ns >= 0) {
        const vn = g.segs[ns].vmax * this.vf[c];
        if (vn < v0) v0 = Math.min(v0, Math.sqrt(vn * vn + 2 * 1.6 * Math.max(0, remaining - 2)));
      }
      v0 = Math.max(v0, 1);
      let a = idmAccel(v, v0, Infinity, 0, this.head[c]);
      // leader
      const k = sortedPos[c];
      let lgap = Infinity, lv = 0;
      if (k + 1 < ne && this.entSeg[order[k + 1]] === s) {
        const e = order[k + 1];
        lgap = this.entD[e] - d - half - this.entLen[e] / 2; lv = this.entV[e];
      } else {
        let dist = remaining, nx = ns;
        for (let hop = 0; hop < 2 && nx >= 0 && dist < 90; hop++) {
          if (this.headStamp[nx] === this.tickNo) {
            const e = order[this.headIdx[nx]];
            lgap = dist + this.entD[e] - half - this.entLen[e] / 2; lv = this.entV[e];
            break;
          }
          dist += this.segLen(nx);
          nx = g.segs[nx].kind === 1 ? g.segs[nx].to : -1;
        }
      }
      if (Number.isFinite(lgap)) a = Math.min(a, idmAccel(v, v0, lgap, v - lv, this.head[c]));
      if (this.mustStop(c, remaining)) a = Math.min(a, idmAccel(v, v0, remaining - half - 0.8, v, this.head[c]));
      this.acc[c] = a;
    }

    // 2. integrate and move between segments
    for (let c = 0; c < this.cap; c++) {
      if (!this.active[c]) continue;
      const v = this.v[c];
      let vNew = Math.max(0, v + this.acc[c] * dt);
      let dNew = this.d[c] + 0.5 * (v + vNew) * dt;
      if (this.hold[c]) { vNew = 0; dNew = this.d[c]; }
      // never pass a same-lane leader
      const k = sortedPos[c];
      if (k + 1 < ne && this.entSeg[order[k + 1]] === this.seg[c]) {
        const e = order[k + 1];
        const maxD = this.entD[e] - this.entLen[e] / 2 - this.len[c] / 2 - 0.3;
        if (dNew > maxD) { dNew = Math.max(this.d[c], maxD); vNew = Math.min(vNew, this.entV[e]); }
      }
      for (let guard = 0; guard < 4; guard++) {
        const s = this.seg[c];
        const S = g.segs[s];
        const L = S.poly.length;
        if (dNew <= L) break;
        if (S.kind === 0) {
          if (this.nextSeg[c] < 0) { dNew = L; vNew = 0; break; }
          if (this.mustStop(c, 0)) { dNew = L; vNew = 0; break; }
          const cn = this.nextSeg[c];
          const C = g.segs[cn];
          if (g.nodes[C.node].cluster < 0) { this.occCount[C.node]++; this.occAxis[C.node] = C.axis; }
          this.seg[c] = cn; this.nextSeg[c] = C.to; dNew -= L;
        } else {
          this.enterLane(c, S.to, this.plan[c], dNew - L);
          dNew = this.d[c];
        }
      }
      this.d[c] = dNew;
      this.braking[c] = this.acc[c] < -1.0 || (vNew < 0.3 && this.acc[c] <= 0) ? 1 : 0;
      this.v[c] = vNew;
      this.stuck[c] = vNew < 0.2 ? this.stuck[c] + dt : 0;
      const o = c * 5;
      for (let j = 0; j < 5; j++) this.prev[o + j] = this.cur[o + j];
      this.pose(c);
      // keep yaw continuous for interpolation
      const dy = this.cur[o + 2] - this.prev[o + 2];
      if (dy > Math.PI) this.prev[o + 2] += 2 * Math.PI; else if (dy < -Math.PI) this.prev[o + 2] -= 2 * Math.PI;
    }

    // 3. recycle
    for (let c = 0; c < this.cap; c++) {
      if (!this.active[c]) continue;
      const o = c * 5;
      const x = this.cur[o], z = this.cur[o + 1];
      const dist = Math.hypot(x - fx, z - fz);
      if (dist > SPAWN_MAX + 40) { this.kill(c); continue; }
      const S = g.segs[this.seg[c]];
      const atEnd = this.nextSeg[c] < 0 && S.kind === 0 && S.poly.length - this.d[c] < this.len[c] + 4;
      // driving off the map at the world edge, or stopped at a dead end / stuck while unseen
      if (atEnd && g.nodes[S.node].atEdge) { this.kill(c); continue; }
      if ((atEnd || this.stuck[c] > 40) && (!visible(x, z) || this.stuck[c] > 90)) this.kill(c);
    }

    // 4. spawn
    // a jump of more than 300 m (fast travel) refills the streets at once, like the first frame
    const jumped = Number.isFinite(this.lastFx) && Math.hypot(fx - this.lastFx, fz - this.lastFz) > 300;
    this.lastFx = fx; this.lastFz = fz;
    const first = !this.started || jumped;
    this.started = true;
    const want = Math.round(this.cap * Math.min(1, Math.max(0, this.density)));
    // thin out toward the schedule (night), only cars the camera can't see
    for (let c = 0, extra = this.count - want - 2; c < this.cap && extra > 0; c++) {
      if (this.active[c] && !visible(this.cur[c * 5], this.cur[c * 5 + 1])) { this.kill(c); extra--; }
    }
    const attempts = first ? this.cap * 12 : 30;
    let spawned = 0;
    for (let i = 0; i < attempts && this.nFree > 0 && this.count < want && (first || spawned < 6); i++) {
      if (this.trySpawn(fx, fz, visible, first)) spawned++;
    }
  }

  /** Turns carPos (entry index of each car) into the sorted position of that entry; returns it. */
  private sortedPositions(ne: number): Int32Array {
    // order[k] = entry index; entries 0..nCars-1 belong to cars in slot order
    const inv = this.invScratch.length >= ne ? this.invScratch : (this.invScratch = new Int32Array(this.order.length));
    for (let k = 0; k < ne; k++) inv[this.order[k]] = k;
    for (let c = 0; c < this.cap; c++) if (this.active[c]) this.carPos[c] = inv[this.carPos[c]];
    return this.carPos;
  }
  private invScratch = new Int32Array(0);

  private trySpawn(fx: number, fz: number, visible: VisibleFn, ignoreView: boolean): boolean {
    const g = this.g;
    const r = SPAWN_MIN + (SPAWN_MAX - SPAWN_MIN) * Math.pow(this.rand(), 1.3);
    const ang = this.rand() * Math.PI * 2;
    const list = g.spawnGrid.get(cellKey(fx + Math.cos(ang) * r, fz + Math.sin(ang) * r, 50));
    if (!list) return false;
    const j = Math.floor(this.rand() * (list.length / 2)) * 2;
    const s = list[j];
    const S = g.segs[s];
    const d = Math.max(3, Math.min(S.poly.length - 3, list[j + 1] + (this.rand() - 0.5) * 16));
    if (this.rand() > SPAWN_WEIGHT[g.edges[S.dEdge >> 1].rank]) return false;
    S.poly.sample(d, this.o4);
    const x = this.o4[0], z = this.o4[1];
    const dist = Math.hypot(x - fx, z - fz);
    if (dist < SPAWN_MIN || dist > SPAWN_MAX) return false;
    if (!ignoreView && dist < 300 && visible(x, z)) return false;
    // keep clear of cars on the same directed edge and of buses
    // and never feed a street that is already half full (queues grow on their own)
    const de = S.dEdge;
    let onEdge = 0;
    for (let c = 0; c < this.cap; c++) {
      if (!this.active[c]) continue;
      const Sc = g.segs[this.seg[c]];
      if (Sc.dEdge === de) { onEdge++; if (Math.abs(this.d[c] - d) < 16) return false; }
      const o = c * 5;
      if ((this.cur[o] - x) ** 2 + (this.cur[o + 1] - z) ** 2 < 100) return false;
    }
    if (onEdge * 7.5 > S.poly.length * g.dLanes[de].length * 0.4) return false;
    for (let b = 0; b < this.nBus; b++) if (this.busSeg[b] >= 0 && g.segs[this.busSeg[b]].dEdge === de && Math.abs(this.busD[b] - d) < 20) return false;
    return this.spawnAt(s, d) >= 0;
  }
}

/** Linear RGB triples and cumulative weights for a weighted palette. */
function linearPalette(p: [string, number][]): [Float32Array, Float32Array] {
  const cols = new Float32Array(p.length * 3), cum = new Float32Array(p.length);
  const total = p.reduce((a, [, w]) => a + w, 0);
  let acc = 0;
  const c = new THREE.Color();
  p.forEach(([hex, w], i) => { c.set(hex); cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; acc += w / total; cum[i] = acc; });
  return [cols, cum];
}

// ---------------------------------------------------------------------------------------------
// Buses on schedule
// ---------------------------------------------------------------------------------------------

const BUS_STEP = 6;

export interface BusShape {
  route: number;
  dir: 0 | 1;
  orig: Polyline;
  /** resampled every BUS_STEP m of the original shape and snapped to the outer lane */
  path: Polyline;
  laneSeg: Int32Array;
  laneD: Float64Array;
  trips: TransitTrip[];
  shuttle: boolean;
}

export class BusSystem {
  readonly shapes: BusShape[] = [];
  readonly routes: TransitRoute[];
  /** active buses this frame */
  n = 0;
  readonly shape = new Int32Array(BUS_CAP);
  readonly dist = new Float64Array(BUS_CAP);
  readonly speed = new Float64Array(BUS_CAP);
  readonly brake = new Float32Array(BUS_CAP);
  readonly routeIdx = new Int32Array(BUS_CAP);
  /** pose per bus: x, z, yaw, y, pitch */
  readonly pose = new Float64Array(BUS_CAP * 5);
  private o4 = new Float64Array(4);

  constructor(g: LaneGraph | null, routes: TransitRoute[]) {
    this.routes = routes.filter((r) => r.mode === 'bus' || r.mode === 'shuttle');
    this.routes.forEach((r, ri) => {
      for (const sh of r.shapes) {
        if (sh.pts.length < 2) continue;
        const orig = new Polyline(sh.pts);
        if (orig.length < 1) continue;
        const n = Math.ceil(orig.length / BUS_STEP) + 1;
        const pts: Vec2[] = [];
        const laneSeg = new Int32Array(n).fill(-1), laneD = new Float64Array(n);
        const o = new Float64Array(4);
        for (let i = 0; i < n; i++) {
          const s = Math.min(orig.length, i * BUS_STEP);
          orig.sample(s, o);
          const x = o[0], z = o[1], tx = o[2], tz = o[3];
          if (g && g.snapOuter(x, z, tx, tz, this.o4)) {
            pts.push([this.o4[0], this.o4[1]]); laneSeg[i] = this.o4[2]; laneD[i] = this.o4[3];
          } else {
            pts.push([x - tz * 1.8, z + tx * 1.8]);
          }
        }
        this.shapes.push({ route: ri, dir: sh.dir, orig, path: new Polyline(pts), laneSeg, laneD, trips: r.trips.filter((t) => t.dir === sh.dir), shuttle: r.mode === 'shuttle' });
      }
    });
  }

  /** Map a distance along the original shape to a distance along the snapped path. */
  pathDistance(sh: BusShape, dOrig: number): number {
    const f = Math.max(0, dOrig) / BUS_STEP;
    const i = Math.min(sh.path.pts.length - 2, Math.floor(f));
    if (i < 0) return 0;
    const u = Math.min(1, f - i);
    return sh.path.cum[i] + (sh.path.cum[i + 1] - sh.path.cum[i]) * u;
  }

  /** Position all running buses for clock (seconds after midnight). */
  update(clock: number, heightAt: (x: number, z: number) => number, sim: TrafficSim | null): void {
    let n = 0;
    for (let si = 0; si < this.shapes.length && n < BUS_CAP; si++) {
      const sh = this.shapes[si];
      const cum = sh.orig.cum;
      for (const trip of sh.trips) {
        const d = tripDistanceAt(trip, cum, clock);
        if (d < 0) continue;
        const dA = tripDistanceAt(trip, cum, clock + 2), dB = tripDistanceAt(trip, cum, clock - 2), dC = tripDistanceAt(trip, cum, clock + 5);
        const vNow = dA >= 0 && dB >= 0 ? (dA - dB) / 4 : 8;
        const vNext = dC >= 0 && dA >= 0 ? (dC - dA) / 3 : vNow;
        this.shape[n] = si;
        this.dist[n] = this.pathDistance(sh, d);
        this.speed[n] = vNow;
        this.brake[n] = vNext < vNow - 0.4 || vNow < 0.3 ? 1 : 0;
        this.routeIdx[n] = sh.route;
        n++;
        if (n >= BUS_CAP) break;
      }
    }
    this.n = n;
    // keep buses from overlapping where routes share a street: push the one behind back
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) this.place(i, heightAt);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const pi = i * 5, pj = j * 5;
        const dx = this.pose[pj] - this.pose[pi], dz = this.pose[pj + 1] - this.pose[pi + 1];
        if (dx * dx + dz * dz > 400) continue;
        const ti = this.pose[pi + 2], tj = this.pose[pj + 2];
        const ix = Math.cos(ti), iz = -Math.sin(ti);
        if (ix * Math.cos(tj) + iz * -Math.sin(tj) < 0.5) continue;
        const along = dx * ix + dz * iz, lat = Math.abs(-dx * iz + dz * ix);
        if (along < -1e-6 || (along < 1e-6 && i < j) || lat > 2.8) continue;
        const need = (this.lengthOf(i) + this.lengthOf(j)) / 2 + 1.5;
        if (along < need) this.dist[i] = Math.max(0, this.dist[i] - (need - along));
      }
    }
    for (let i = 0; i < n; i++) this.place(i, heightAt);
    if (sim) {
      sim.nBus = n;
      for (let i = 0; i < n; i++) {
        const sh = this.shapes[this.shape[i]];
        const si = sh.path.segmentAt(this.dist[i]);
        const k = this.dist[i] - sh.path.cum[si] > sh.path.cum[si + 1] - this.dist[i] ? si + 1 : si;
        const s = sh.laneSeg[k];
        sim.busSeg[i] = s;
        sim.busD[i] = s >= 0 ? sh.laneD[k] : 0;
        sim.busV[i] = this.speed[i];
        sim.busLen[i] = this.lengthOf(i);
      }
    }
  }

  lengthOf(i: number): number { return this.shapes[this.shape[i]].shuttle ? VEHICLE_LENGTH.bus * 0.62 : VEHICLE_LENGTH.bus; }

  private place(i: number, heightAt: (x: number, z: number) => number): void {
    const sh = this.shapes[this.shape[i]];
    sh.path.sample(this.dist[i], this.o4);
    const x = this.o4[0], z = this.o4[1], tx = this.o4[2], tz = this.o4[3];
    const h = this.lengthOf(i) * 0.35;
    const hf = heightAt(x + tx * h, z + tz * h), hr = heightAt(x - tx * h, z - tz * h);
    const o = i * 5;
    this.pose[o] = x; this.pose[o + 1] = z; this.pose[o + 2] = Math.atan2(-tz, tx);
    this.pose[o + 3] = (hf + hr) / 2 + 0.05; this.pose[o + 4] = Math.atan2(hf - hr, 2 * h);
  }
}

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

/** Writes a yaw/pitch/scale/translation matrix straight into an instance matrix array. */
function writeMatrix(arr: Float32Array, i: number, x: number, y: number, z: number, yaw: number, pitch: number, sx: number, sy: number, sz: number): void {
  const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const o = i * 16;
  arr[o] = c * cp * sx; arr[o + 1] = sp * sx; arr[o + 2] = -s * cp * sx; arr[o + 3] = 0;
  arr[o + 4] = -c * sp * sy; arr[o + 5] = cp * sy; arr[o + 6] = s * sp * sy; arr[o + 7] = 0;
  arr[o + 8] = s * sz; arr[o + 9] = 0; arr[o + 10] = c * sz; arr[o + 11] = 0;
  arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
}

interface VehicleMesh {
  mesh: THREE.InstancedMesh;
  paint: THREE.InstancedBufferAttribute;
  accent: THREE.InstancedBufferAttribute;
  brake: THREE.InstancedBufferAttribute;
  sign: THREE.InstancedBufferAttribute;
  cap: number;
}

function vehicleMesh(kind: VehicleKind, cap: number, mat: THREE.Material): VehicleMesh {
  const geo = buildVehicleGeometry(kind);
  const mk = (size: number): THREE.InstancedBufferAttribute => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    return a;
  };
  const paint = mk(3), accent = mk(3), brake = mk(1), sign = mk(1);
  geo.setAttribute('aPaint', paint); geo.setAttribute('aAccent', accent); geo.setAttribute('aBrake', brake); geo.setAttribute('aSign', sign);
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cap));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.name = `traffic-${kind}`;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.count = 0;
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  return { mesh, paint, accent, brake, sign, cap };
}

function signAtlas(routes: TransitRoute[]): { tex: THREE.Texture; rows: number } {
  const rows = Math.max(1, Math.min(64, routes.length));
  if (typeof document === 'undefined') {
    const t = new THREE.DataTexture(new Uint8Array([140, 140, 140, 255]), 1, 1);
    t.needsUpdate = true;
    return { tex: t, rows };
  }
  const W = 256, H = 32;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H * rows;
  const g = cv.getContext('2d');
  if (g) {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H * rows);
    g.fillStyle = '#fff'; g.textBaseline = 'middle';
    for (let i = 0; i < rows; i++) {
      const r = routes[i];
      const label = `${r.short} ${r.name}`.toUpperCase().replace(/\s+/g, ' ').trim();
      let size = 22;
      g.font = `bold ${size}px sans-serif`;
      while (size > 12 && g.measureText(label).width > W - 12) { size--; g.font = `bold ${size}px sans-serif`; }
      g.fillText(label, 6, i * H + H / 2 + 1, W - 12);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return { tex, rows };
}

function vehicleMaterial(tex: THREE.Texture, rows: number): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.05, envMapIntensity: 0.9 });
  patch(m, {
    key: 'asu-traffic-vehicle',
    uniforms: { uSignTex: { value: tex }, uSignRows: { value: rows } },
    vertexDecl: /* glsl */ `
attribute vec3 aBase; attribute float aMat; attribute float aLight; attribute vec2 aSignUv;
attribute vec3 aPaint; attribute vec3 aAccent; attribute float aBrake; attribute float aSign;
varying vec3 vVehCol; varying float vVehMat; varying float vVehLight; varying float vVehBrake; varying vec2 vSignUv; varying float vSignRow;`,
    vertexMain: /* glsl */ `
vVehCol = (aMat > 0.5 && aMat < 1.5) ? aPaint : ((aMat > 1.5 && aMat < 2.5) ? aAccent : aBase);
vVehMat = aMat; vVehLight = aLight; vVehBrake = aBrake; vSignUv = aSignUv; vSignRow = aSign;`,
    fragmentDecl: /* glsl */ `
uniform sampler2D uSignTex; uniform float uSignRows;
varying vec3 vVehCol; varying float vVehMat; varying float vVehLight; varying float vVehBrake; varying vec2 vSignUv; varying float vSignRow;`,
    diffuse: 'diffuseColor.rgb = vVehCol;',
    roughness: 'roughnessFactor = vVehMat > 2.5 ? 0.1 : (vVehMat > 0.5 ? 0.36 : 0.8);',
    emissive: /* glsl */ `
{
  if (vVehLight > 0.5 && vVehLight < 1.5) {
    totalEmissiveRadiance += vec3(1.0, 0.93, 0.8) * uNight * 2.6;
  } else if (vVehLight > 1.5 && vVehLight < 2.5) {
    totalEmissiveRadiance += vec3(1.0, 0.04, 0.02) * (0.06 + uNight * 0.85 + vVehBrake * (1.3 + uNight * 1.3));
  } else if (vVehLight > 2.5) {
    vec2 suv = vec2(clamp(vSignUv.x, 0.0, 1.0), 1.0 - (vSignRow + 1.0 - clamp(vSignUv.y, 0.03, 0.97)) / uSignRows);
    float m = texture2D(uSignTex, suv).r;
    totalEmissiveRadiance += vec3(1.0, 0.6, 0.08) * m * (0.5 + uNight * 1.8);
  }
}`,
  });
  return m;
}

function signalMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, metalness: 0.25 });
  patch(m, {
    key: 'asu-traffic-signal',
    vertexDecl: 'attribute vec3 aBase; attribute float aLamp; attribute float aState; varying vec3 vSigCol; varying float vSigLamp; varying float vSigOn;',
    vertexMain: 'vSigCol = aBase; vSigLamp = aLamp; vSigOn = (aLamp > -0.5 && abs(aLamp - aState) < 0.5) ? 1.0 : 0.0;',
    fragmentDecl: 'varying vec3 vSigCol; varying float vSigLamp; varying float vSigOn;',
    diffuse: 'vec3 sigLc = vSigLamp < 0.5 ? vec3(1.0, 0.1, 0.06) : (vSigLamp < 1.5 ? vec3(1.0, 0.6, 0.08) : vec3(0.15, 1.0, 0.6));\ndiffuseColor.rgb = mix(vSigCol, sigLc, vSigOn);',
    emissive: 'totalEmissiveRadiance += sigLc * vSigOn * (1.3 + uNight * 1.7);',
  });
  return m;
}

export function createTraffic(ctx: LifeContext, data: LifeData): LifeSystem {
  const root = new THREE.Group();
  root.name = 'traffic';
  const graph = new LaneGraph(data.roads ?? [], data.signals ?? [], ctx.bounds);
  const cap = ctx.isMobile ? 60 : 120;
  const sim = new TrafficSim(graph, cap, 0x5eed7, ctx.heightAt);
  const buses = new BusSystem(graph, data.routes ?? []);
  const atlas = signAtlas(buses.routes);
  const vMat = vehicleMaterial(atlas.tex, atlas.rows);

  // car meshes: capacity per type = slots of that type
  const perKind = CAR_KINDS.map((_, k) => { let n = 0; for (let c = 0; c < cap; c++) if (sim.kind[c] === k) n++; return n; });
  const carMeshes = CAR_KINDS.map((k, i) => vehicleMesh(k, perKind[i], vMat));
  const busMesh = vehicleMesh('bus', ctx.isMobile ? BUS_CAP / 2 : BUS_CAP, vMat);
  for (const m of carMeshes) root.add(m.mesh);
  root.add(busMesh.mesh);
  // dark trim accent for cars
  for (const m of carMeshes) { const a = m.accent.array as Float32Array; for (let i = 0; i < a.length; i++) a[i] = 0.02; }
  const busBody = new THREE.Color(BUS_BODY);
  const routeCols = buses.routes.map((r) => { const c = new THREE.Color(); try { c.set(r.color || '#2D6CB5'); } catch { c.set('#2D6CB5'); } return c; });

  // signals: one instanced mast arm per approach
  const approaches: SignalApproach[] = [];
  const apCluster: number[] = [];
  graph.clusters.forEach((cl, ci) => { for (const ap of cl.approaches) if (approaches.length < SIGNAL_CAP) { approaches.push(ap); apCluster.push(ci); } });
  const sigGeo = buildSignalGeometry();
  const sigState = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, approaches.length)), 1);
  sigState.setUsage(THREE.DynamicDrawUsage);
  sigGeo.setAttribute('aState', sigState);
  const sigMat = signalMaterial();
  const sigMesh = new THREE.InstancedMesh(sigGeo, sigMat, Math.max(1, approaches.length));
  sigMesh.name = 'traffic-signals';
  sigMesh.castShadow = false;
  sigMesh.receiveShadow = true;
  approaches.forEach((ap, i) => {
    writeMatrix(sigMesh.instanceMatrix.array as Float32Array, i, ap.x, ctx.heightAt(ap.x, ap.z), ap.z, Math.atan2(ap.dz, -ap.dx), 0, 1, 1, 1);
  });
  sigMesh.count = approaches.length;
  sigMesh.visible = approaches.length > 0;
  sigMesh.instanceMatrix.needsUpdate = true;
  sigMesh.computeBoundingSphere();
  root.add(sigMesh);
  let sigVersion = -1;

  // camera visibility
  const frustum = new THREE.Frustum();
  const pv = new THREE.Matrix4();
  const sphere = new THREE.Sphere(new THREE.Vector3(), 4);
  const visible: VisibleFn = (x, z) => {
    sphere.center.set(x, ctx.heightAt(x, z) + 1, z);
    return frustum.intersectsSphere(sphere);
  };

  let accT = 0;
  let firstFrame = true;
  const kindCount = new Int32Array(CAR_KINDS.length);
  const bmin = new Float64Array(CAR_KINDS.length * 2), bmax = new Float64Array(CAR_KINDS.length * 2);

  function update(f: LifeFrame): void {
    const fx = f.focus.x, fz = f.focus.z;
    sim.density = trafficDensity(f.clock);
    buses.update(f.clock, ctx.heightAt, sim);
    accT += Math.min(Math.max(f.dt, 0), 0.25);
    let ticks = 0;
    if (firstFrame) { accT = TICK; firstFrame = false; } // fill the streets on the first frame
    while (accT >= TICK && ticks < 2) {
      ctx.camera.updateMatrixWorld();
      pv.multiplyMatrices(ctx.camera.projectionMatrix, ctx.camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(pv);
      sim.step(f.t, fx, fz, visible);
      accT -= TICK;
      ticks++;
    }
    if (accT > TICK) accT = TICK;
    const alpha = accT / TICK;

    // cars
    kindCount.fill(0);
    bmin.fill(Infinity); bmax.fill(-Infinity);
    for (let c = 0; c < cap; c++) {
      if (!sim.active[c]) continue;
      const k = sim.kind[c];
      const vm = carMeshes[k];
      const i = kindCount[k]++;
      const o = c * 5, p = sim.prev, q = sim.cur;
      const x = p[o] + (q[o] - p[o]) * alpha, z = p[o + 1] + (q[o + 1] - p[o + 1]) * alpha;
      const yaw = p[o + 2] + (q[o + 2] - p[o + 2]) * alpha;
      const y = p[o + 3] + (q[o + 3] - p[o + 3]) * alpha, pitch = p[o + 4] + (q[o + 4] - p[o + 4]) * alpha;
      writeMatrix(vm.mesh.instanceMatrix.array as Float32Array, i, x, y, z, yaw, pitch, 1, 1, 1);
      const pa = vm.paint.array as Float32Array;
      pa[i * 3] = sim.paint[c * 3]; pa[i * 3 + 1] = sim.paint[c * 3 + 1]; pa[i * 3 + 2] = sim.paint[c * 3 + 2];
      (vm.brake.array as Float32Array)[i] = sim.braking[c];
      if (x < bmin[k * 2]) bmin[k * 2] = x; if (z < bmin[k * 2 + 1]) bmin[k * 2 + 1] = z;
      if (x > bmax[k * 2]) bmax[k * 2] = x; if (z > bmax[k * 2 + 1]) bmax[k * 2 + 1] = z;
    }
    for (let k = 0; k < carMeshes.length; k++) finishMesh(carMeshes[k], kindCount[k], bmin[k * 2], bmin[k * 2 + 1], bmax[k * 2], bmax[k * 2 + 1], f.focus.y);

    // buses
    const nb = Math.min(buses.n, busMesh.cap);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < nb; i++) {
      const o = i * 5, P = buses.pose;
      const sh = buses.shapes[buses.shape[i]];
      const sx = sh.shuttle ? 0.62 : 1, sy = sh.shuttle ? 0.9 : 1, sz = sh.shuttle ? 0.92 : 1;
      writeMatrix(busMesh.mesh.instanceMatrix.array as Float32Array, i, P[o], P[o + 3], P[o + 1], P[o + 2], P[o + 4], sx, sy, sz);
      const ri = buses.routeIdx[i];
      const pa = busMesh.paint.array as Float32Array, ac = busMesh.accent.array as Float32Array;
      pa[i * 3] = busBody.r; pa[i * 3 + 1] = busBody.g; pa[i * 3 + 2] = busBody.b;
      const rc = routeCols[ri];
      ac[i * 3] = rc.r; ac[i * 3 + 1] = rc.g; ac[i * 3 + 2] = rc.b;
      (busMesh.brake.array as Float32Array)[i] = buses.brake[i];
      (busMesh.sign.array as Float32Array)[i] = Math.min(ri, atlas.rows - 1);
      x0 = Math.min(x0, P[o]); z0 = Math.min(z0, P[o + 1]); x1 = Math.max(x1, P[o]); z1 = Math.max(z1, P[o + 1]);
    }
    finishMesh(busMesh, nb, x0, z0, x1, z1, f.focus.y);

    // signal lamps
    if (sim.sigVersion !== sigVersion) {
      sigVersion = sim.sigVersion;
      const a = sigState.array as Float32Array;
      for (let i = 0; i < approaches.length; i++) a[i] = sim.sigState[apCluster[i] * 2 + approaches[i].axis];
      sigState.needsUpdate = true;
    }
  }

  function finishMesh(vm: VehicleMesh, n: number, x0: number, z0: number, x1: number, z1: number, fy: number): void {
    vm.mesh.count = n;
    vm.mesh.visible = n > 0;
    if (!n) return;
    vm.mesh.instanceMatrix.needsUpdate = true;
    vm.paint.needsUpdate = true; vm.accent.needsUpdate = true; vm.brake.needsUpdate = true; vm.sign.needsUpdate = true;
    const bs = vm.mesh.boundingSphere as THREE.Sphere;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    bs.center.set(cx, fy, cz);
    bs.radius = Math.hypot(x1 - x0, z1 - z0) / 2 + 80; // margin for terrain height and vehicle size
  }

  return {
    name: 'traffic',
    root,
    update,
    dispose(): void {
      for (const m of [...carMeshes, busMesh]) { m.mesh.geometry.dispose(); m.mesh.dispose(); }
      sigGeo.dispose(); sigMesh.dispose();
      vMat.dispose(); sigMat.dispose(); atlas.tex.dispose();
      root.removeFromParent();
    },
  };
}
