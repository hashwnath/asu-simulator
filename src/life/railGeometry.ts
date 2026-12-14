import type { Vec2 } from '../world/geom';
import { Polyline } from './polyline';

/**
 * Pure geometry and timing helpers for the light rail and streetcar system.
 * No three.js here, so the unit tests can exercise every rule directly.
 */

export type TrackKind = 'light_rail' | 'tram' | 'rail';

/** Height of the rail head above the track base (ground, or bridge deck), per kind. */
export function railTopOffset(kind: TrackKind): number {
  return kind === 'light_rail' ? 0.16 : kind === 'tram' ? 0.09 : 0.36;
}

/** A resampled track centreline with base heights (ground, or a smooth bridge grade). */
export interface TrackLine {
  id: number;
  kind: TrackKind;
  bridge: boolean;
  name: string | null;
  pts: Vec2[];
  /** base height per point (top of ground or bridge deck, before slab and rails) */
  ys: Float64Array;
  cum: Float64Array;
  length: number;
}

/** Inserts points so that no segment is longer than `step`; drops zero-length segments. */
export function resamplePolyline(pts: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i === 0) { out.push([p[0], p[1]]); continue; }
    const a = out[out.length - 1];
    const len = Math.hypot(p[0] - a[0], p[1] - a[1]);
    if (len < 1e-3) continue;
    const n = Math.max(1, Math.ceil(len / step));
    const ax = a[0], az = a[1];
    for (let k = 1; k <= n; k++) { const u = k / n; out.push([ax + (p[0] - ax) * u, az + (p[1] - az) * u]); }
  }
  return out;
}

export function cumulative(pts: Vec2[]): Float64Array {
  const c = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) c[i] = c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return c;
}

const near = (a: Vec2, b: Vec2, tol = 1.5): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < tol;

/**
 * Bridge records that touch end to end form one chain. Each chain gets a straight grade
 * from the ground height at its first end to the ground height at its last end, so the deck
 * never dips to the water between abutments. Linear in distance, hence monotonic.
 */
export function applyBridgeGrades(lines: TrackLine[], heightAt: (x: number, z: number) => number): void {
  const bridges = lines.filter((l) => l.bridge && l.pts.length >= 2);
  const used = new Set<TrackLine>();
  const first = (l: TrackLine, rev: boolean): Vec2 => (rev ? l.pts[l.pts.length - 1] : l.pts[0]);
  const last = (l: TrackLine, rev: boolean): Vec2 => (rev ? l.pts[0] : l.pts[l.pts.length - 1]);
  for (const b of bridges) {
    if (used.has(b)) continue;
    used.add(b);
    const chain: { l: TrackLine; rev: boolean }[] = [{ l: b, rev: false }];
    // extend forward from the tail, then backward from the head; stop at branches
    for (let dir = 0; dir < 2; dir++) {
      for (;;) {
        const end = dir === 0 ? last(chain[chain.length - 1].l, chain[chain.length - 1].rev) : first(chain[0].l, chain[0].rev);
        const hits: { l: TrackLine; rev: boolean }[] = [];
        for (const c of bridges) {
          if (used.has(c) || c.kind !== b.kind) continue;
          if (dir === 0) {
            if (near(c.pts[0], end)) hits.push({ l: c, rev: false });
            else if (near(c.pts[c.pts.length - 1], end)) hits.push({ l: c, rev: true });
          } else {
            if (near(c.pts[c.pts.length - 1], end)) hits.push({ l: c, rev: false });
            else if (near(c.pts[0], end)) hits.push({ l: c, rev: true });
          }
        }
        if (hits.length !== 1) break;
        used.add(hits[0].l);
        if (dir === 0) chain.push(hits[0]); else chain.unshift(hits[0]);
      }
    }
    const total = chain.reduce((s, e) => s + e.l.length, 0) || 1;
    const p0 = first(chain[0].l, chain[0].rev), p1 = last(chain[chain.length - 1].l, chain[chain.length - 1].rev);
    const h0 = heightAt(p0[0], p0[1]), h1 = heightAt(p1[0], p1[1]);
    let off = 0;
    for (const e of chain) {
      const l = e.l;
      for (let k = 0; k < l.pts.length; k++) {
        const d = off + (e.rev ? l.length - l.cum[k] : l.cum[k]);
        l.ys[k] = h0 + (h1 - h0) * (d / total);
      }
      off += l.length;
    }
  }
}

/** Resamples every record (step metres), samples ground heights and grades bridges. */
export function buildTrackLines(records: { id: number; kind: TrackKind; name: string | null; bridge: boolean; pts: Vec2[] }[], heightAt: (x: number, z: number) => number, step = 4): TrackLine[] {
  const out: TrackLine[] = [];
  for (const r of records) {
    const pts = resamplePolyline(r.pts, step);
    if (pts.length < 2) continue;
    const cum = cumulative(pts);
    const ys = new Float64Array(pts.length);
    for (let i = 0; i < pts.length; i++) ys[i] = heightAt(pts[i][0], pts[i][1]);
    out.push({ id: r.id, kind: r.kind, bridge: r.bridge, name: r.name, pts, ys, cum, length: cum[cum.length - 1] });
  }
  applyBridgeGrades(out, heightAt);
  return out;
}

/** One candidate projection of a point onto a track. */
export interface TrackSnap {
  line: number;
  x: number;
  z: number;
  /** rail-head height at the projection */
  y: number;
  /** unit tangent of the track, oriented like the query direction when one was given */
  tx: number;
  tz: number;
  /** signed lateral offset of the projection from the query point (positive = right of travel) */
  lat: number;
  dist: number;
}

/** Uniform grid over track segments for nearest-track queries (build time only). */
export class TrackIndex {
  readonly lines: TrackLine[];
  private readonly cell: number;
  private readonly grid = new Map<number, number[]>();
  constructor(lines: TrackLine[], cell = 16) {
    this.lines = lines;
    this.cell = cell;
    lines.forEach((l, li) => {
      for (let i = 0; i + 1 < l.pts.length; i++) {
        const a = l.pts[i], b = l.pts[i + 1];
        const x0 = Math.floor(Math.min(a[0], b[0]) / cell), x1 = Math.floor(Math.max(a[0], b[0]) / cell);
        const z0 = Math.floor(Math.min(a[1], b[1]) / cell), z1 = Math.floor(Math.max(a[1], b[1]) / cell);
        for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
          const k = this.key(ix, iz);
          let arr = this.grid.get(k);
          if (!arr) { arr = []; this.grid.set(k, arr); }
          arr.push(li * 1e6 + i);
        }
      }
    });
  }
  private key(ix: number, iz: number): number { return (ix + 32768) * 65536 + (iz + 32768); }

  /**
   * Nearest projection per track within r of (x, z). With a direction (tx, tz) only roughly
   * parallel tracks count and lat is measured to the right of that direction.
   */
  query(x: number, z: number, r: number, tx = 0, tz = 0, kinds?: TrackKind[]): TrackSnap[] {
    const best = new Map<number, TrackSnap>();
    const c = this.cell;
    const hasDir = tx !== 0 || tz !== 0;
    for (let ix = Math.floor((x - r) / c); ix <= Math.floor((x + r) / c); ix++) {
      for (let iz = Math.floor((z - r) / c); iz <= Math.floor((z + r) / c); iz++) {
        const arr = this.grid.get(this.key(ix, iz));
        if (!arr) continue;
        for (const ref of arr) {
          const li = Math.floor(ref / 1e6), si = ref - li * 1e6;
          const l = this.lines[li];
          if (kinds && !kinds.includes(l.kind)) continue;
          const a = l.pts[si], b = l.pts[si + 1];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const len2 = dx * dx + dz * dz;
          if (len2 < 1e-9) continue;
          const u = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2));
          const px = a[0] + dx * u, pz = a[1] + dz * u;
          const dist = Math.hypot(px - x, pz - z);
          if (dist > r) continue;
          const len = Math.sqrt(len2);
          let sx = dx / len, sz = dz / len;
          let lat = 0;
          if (hasDir) {
            const dot = sx * tx + sz * tz;
            if (Math.abs(dot) < 0.8) continue;
            if (dot < 0) { sx = -sx; sz = -sz; }
            lat = (px - x) * -tz + (pz - z) * tx;
          } else {
            lat = (px - x) * -sz + (pz - z) * sx;
          }
          const prev = best.get(li);
          if (prev && prev.dist <= dist) continue;
          const y = l.ys[si] + (l.ys[si + 1] - l.ys[si]) * u + railTopOffset(l.kind);
          best.set(li, { line: li, x: px, z: pz, y, tx: sx, tz: sz, lat, dist });
        }
      }
    }
    return [...best.values()].sort((p, q) => p.dist - q.dist);
  }
}

/**
 * Picks the track a vehicle travelling along the query direction should use. When a parallel
 * pair of tracks is in reach (2.5 to 9 m apart) the right-hand one wins: Valley Metro runs on the right.
 */
export function chooseRightHand(cands: TrackSnap[]): TrackSnap | null {
  if (!cands.length) return null;
  const c1 = cands[0];
  let pair: TrackSnap | null = null;
  for (let i = 1; i < cands.length; i++) {
    const sep = Math.abs(cands[i].lat - c1.lat);
    if (sep >= 2.5 && sep <= 9) { pair = cands[i]; break; }
  }
  if (!pair) return c1;
  return pair.lat > c1.lat ? pair : c1;
}

/** A 3D centreline with cumulative 2D length, sampled with linear extrapolation past both ends. */
export interface Path3 {
  xs: Float64Array;
  zs: Float64Array;
  ys: Float64Array;
  cum: Float64Array;
  length: number;
}

export function makePath(pts: Vec2[], ys: ArrayLike<number>): Path3 {
  const n = pts.length;
  const xs = new Float64Array(n), zs = new Float64Array(n), yy = new Float64Array(n);
  for (let i = 0; i < n; i++) { xs[i] = pts[i][0]; zs[i] = pts[i][1]; yy[i] = ys[i]; }
  const cum = cumulative(pts);
  return { xs, zs, ys: yy, cum, length: n ? cum[n - 1] : 0 };
}

/** Writes x, y, z at distance d into out[o..o+2]. Extrapolates beyond the ends along the end segments. */
export function samplePath(p: Path3, d: number, out: Float64Array | number[], o = 0): void {
  const n = p.xs.length;
  if (n < 2) { out[o] = n ? p.xs[0] : 0; out[o + 1] = n ? p.ys[0] : 0; out[o + 2] = n ? p.zs[0] : 0; return; }
  let lo = 0, hi = n - 1;
  if (d <= 0) { lo = 0; hi = 1; }
  else if (d >= p.length) { lo = n - 2; hi = n - 1; }
  else {
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p.cum[m] <= d) lo = m; else hi = m; }
  }
  const seg = p.cum[hi] - p.cum[lo] || 1;
  const u = (d - p.cum[lo]) / seg;
  out[o] = p.xs[lo] + (p.xs[hi] - p.xs[lo]) * u;
  out[o + 1] = p.ys[lo] + (p.ys[hi] - p.ys[lo]) * u;
  out[o + 2] = p.zs[lo] + (p.zs[hi] - p.zs[lo]) * u;
}

/** A schedule shape moved onto the OSM tracks, with a map from schedule distance to path distance. */
export interface SnappedShape {
  path: Path3;
  /** schedule-shape distance of each path vertex (strictly increasing) */
  sOrig: Float64Array;
}

/**
 * Moves a (GTFS) shape onto the right-hand OSM track. The shape is resampled every `step`
 * metres; each sample is projected onto the chosen track; the offsets (not the positions)
 * are smoothed so curves keep their radius while track changes become short S-bends.
 */
export function snapShape(shape: Vec2[], index: TrackIndex, heightAt: (x: number, z: number) => number, kinds: TrackKind[], step = 4, maxDist = 8): SnappedShape | null {
  const clean = resamplePolyline(shape, 1e9);
  if (clean.length < 2) return null;
  const pl = new Polyline(clean);
  const L = pl.length;
  const n = Math.max(2, Math.ceil(L / step) + 1);
  const sOrig = new Float64Array(n);
  const rx = new Float64Array(n), rz = new Float64Array(n), ox = new Float64Array(n), oz = new Float64Array(n), ys = new Float64Array(n);
  const ok = new Uint8Array(n);
  const tmp = [0, 0, 0, 0];
  for (let k = 0; k < n; k++) {
    const s = Math.min(L, (k * L) / (n - 1));
    sOrig[k] = s;
    pl.sample(s, tmp);
    rx[k] = tmp[0]; rz[k] = tmp[1];
    const pick = chooseRightHand(index.query(tmp[0], tmp[1], maxDist, tmp[2], tmp[3], kinds));
    if (pick) { ox[k] = pick.x - tmp[0]; oz[k] = pick.z - tmp[1]; ys[k] = pick.y; ok[k] = 1; }
    else { ys[k] = heightAt(tmp[0], tmp[1]) + railTopOffset(kinds[0] ?? 'light_rail'); }
  }
  const pts: Vec2[] = [];
  const yOut = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sx = 0, sz = 0, sy = 0, w = 0, wy = 0;
    for (let j = Math.max(0, k - 2); j <= Math.min(n - 1, k + 2); j++) {
      if (ok[j]) { sx += ox[j]; sz += oz[j]; w++; }
      if (Math.abs(j - k) <= 1) { sy += ys[j]; wy++; }
    }
    pts.push(w ? [rx[k] + sx / w, rz[k] + sz / w] : [rx[k], rz[k]]);
    yOut[k] = sy / wy;
  }
  return { path: makePath(pts, yOut), sOrig };
}

/** Maps a schedule distance to a distance along the snapped path (linear, extrapolated at the ends). */
export function mapDistance(sh: SnappedShape, s: number): number {
  const so = sh.sOrig, c = sh.path.cum, n = so.length;
  if (n < 2) return s;
  if (s <= so[0]) return c[0] + (s - so[0]);
  if (s >= so[n - 1]) return c[n - 1] + (s - so[n - 1]);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (so[m] <= s) lo = m; else hi = m; }
  const u = (s - so[lo]) / (so[hi] - so[lo] || 1);
  return c[lo] + (c[hi] - c[lo]) * u;
}

/** Seconds to reach cruise speed (about 1 m/s2 to 12 m/s for a low-floor LRV). */
export const ACCEL_TIME = 12;

/**
 * Normalised time warp with a trapezoidal speed profile: accelerate over the first fa of the run,
 * brake over the last fb, cruise between. Zero speed at an end whose fraction is non-zero.
 * Monotonic, W(0) = 0, W(1) = 1, and symmetric (W(0.5) = 0.5) when fa = fb.
 */
export function trapezoidWarp(u: number, fa: number, fb = fa): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (fa <= 0 && fb <= 0) return u;
  const vp = 1 / (1 - fa / 2 - fb / 2);
  if (fa > 0 && u < fa) return (vp * u * u) / (2 * fa);
  if (fb > 0 && u > 1 - fb) return 1 - (vp * (1 - u) * (1 - u)) / (2 * fb);
  return vp * (u - fa / 2);
}

/**
 * Distance along a schedule shape over time. times[i] is when the vehicle is at cum[i].
 * Dwell is a zero-length step (two points at the same place with increasing times).
 * With ease on, each run between dwells gets a trapezoidal speed profile (accelerate, cruise,
 * brake) by warping time inside the run, so run ends and dwell times stay exactly as scheduled.
 * freeStart / freeEnd: the shape starts or ends at the world edge (clipped), so the vehicle is
 * already moving there and the first or last run gets no acceleration or braking at that end.
 */
export class TripMotion {
  private readonly times: ArrayLike<number>;
  private readonly cum: ArrayLike<number>;
  private readonly ease: boolean;
  private readonly freeStart: boolean;
  private readonly freeEnd: boolean;
  private readonly runA: Int32Array;
  private readonly runB: Int32Array;
  readonly start: number;
  readonly end: number;
  constructor(times: ArrayLike<number>, cum: ArrayLike<number>, ease = true, freeStart = false, freeEnd = false) {
    this.times = times;
    this.cum = cum;
    this.ease = ease;
    this.freeStart = freeStart;
    this.freeEnd = freeEnd;
    const n = Math.min(times.length, cum.length);
    this.start = n ? times[0] : 0;
    this.end = n ? times[n - 1] : 0;
    const segs = Math.max(0, n - 1);
    this.runA = new Int32Array(segs);
    this.runB = new Int32Array(segs);
    let a = 0;
    for (let i = 0; i < segs; i++) {
      if (!this.moving(i)) { this.runA[i] = i; this.runB[i] = i + 1; a = i + 1; continue; }
      this.runA[i] = a;
    }
    let b = n - 1;
    for (let i = segs - 1; i >= 0; i--) {
      if (!this.moving(i)) { b = i; continue; }
      this.runB[i] = b;
    }
  }
  private moving(i: number): boolean { return Math.abs(this.cum[i + 1] - this.cum[i]) >= 0.5; }
  /** Largest i in [lo, hi - 1] with times[i] <= t. */
  private seg(t: number, lo: number, hi: number): number {
    const tm = this.times;
    let a = lo, b = hi;
    while (b - a > 1) { const m = (a + b) >> 1; if (tm[m] <= t) a = m; else b = m; }
    return a;
  }
  private lin(i: number, t: number): number {
    const tm = this.times, c = this.cum;
    const dt = tm[i + 1] - tm[i];
    if (dt <= 0) return c[i + 1];
    const u = Math.max(0, Math.min(1, (t - tm[i]) / dt));
    return c[i] + (c[i + 1] - c[i]) * u;
  }
  private fractions(a: number, b: number, T: number): [number, number] {
    const f = Math.min(0.35, ACCEL_TIME / T);
    const last = Math.min(this.times.length, this.cum.length) - 1;
    return [this.freeStart && a === 0 ? 0 : f, this.freeEnd && b === last ? 0 : f];
  }
  /** Distance at tRel seconds after the trip's t0, or NaN outside the scheduled span. */
  distanceAt(tRel: number): number {
    const n = Math.min(this.times.length, this.cum.length);
    if (n === 0 || tRel < this.start || tRel > this.end) return NaN;
    if (n === 1) return this.cum[0];
    const i = this.seg(tRel, 0, n - 1);
    if (!this.ease || !this.moving(i)) return this.lin(i, tRel);
    const a = this.runA[i], b = this.runB[i];
    const T = this.times[b] - this.times[a];
    if (T <= 0) return this.lin(i, tRel);
    const [fa, fb] = this.fractions(a, b, T);
    const w = trapezoidWarp((tRel - this.times[a]) / T, fa, fb);
    const t2 = this.times[a] + w * T;
    return this.lin(this.seg(t2, a, b), t2);
  }
  /** Speed (m/s) at the start of the trip, for running in from beyond the world edge. */
  startSpeed(fallback: number): number { return this.endSpeedAt(0, fallback); }
  /** Speed (m/s) at the end of the trip, for running out beyond the world edge. */
  endSpeed(fallback: number): number { return this.endSpeedAt(Math.min(this.times.length, this.cum.length) - 2, fallback); }
  private endSpeedAt(i: number, fallback: number): number {
    if (i < 0 || !this.moving(i)) return fallback;
    const dt = this.times[i + 1] - this.times[i];
    if (dt <= 0) return fallback;
    let v = Math.abs(this.cum[i + 1] - this.cum[i]) / dt;
    if (this.ease) {
      const a = this.runA[i], b = this.runB[i], T = this.times[b] - this.times[a];
      if (T > 0) { const [fa, fb] = this.fractions(a, b, T); v /= 1 - fa / 2 - fb / 2; }
    }
    return v > 0.5 && v < 40 ? v : fallback;
  }
}

/** One rigid body section of an articulated vehicle. */
export interface SegSpec {
  /** distance from the train's head to this section's leading end */
  front: number;
  len: number;
  /** 1 = cab nose at this section's +z end */
  cab: number;
  /** 0 none, 1 headlights, 2 tail lights */
  light: number;
  /** 1 = pantograph on the roof */
  panto: number;
  /** 1 = articulation bellows behind this section */
  bellows: number;
  /** true = section modelled facing backwards (its cab nose points to the rear) */
  flip: boolean;
}

export interface ConsistLayout { segs: SegSpec[]; length: number; width: number; segLen: number }

/**
 * Light rail: 2-car sets, each car about 28 m in 3 articulated sections (Kinkisharyo / Siemens S700 scale, cab both ends).
 * Streetcar: one 3-section car about 21 m (Brookville Liberty scale).
 */
export function consistLayout(kind: 'light_rail' | 'tram'): ConsistLayout {
  const cars = kind === 'light_rail' ? 2 : 1;
  const carLen = kind === 'light_rail' ? 28 : 21;
  const segGap = kind === 'light_rail' ? 0.35 : 0.27;
  const carGap = 1.0;
  const segLen = (carLen - 2 * segGap) / 3;
  const segs: SegSpec[] = [];
  let off = 0;
  for (let c = 0; c < cars; c++) {
    for (let j = 0; j < 3; j++) {
      const firstSeg = c === 0 && j === 0, lastSeg = c === cars - 1 && j === 2;
      segs.push({ front: off, len: segLen, cab: j === 1 ? 0 : 1, light: firstSeg ? 1 : lastSeg ? 2 : 0, panto: j === 1 ? 1 : 0, bellows: j < 2 ? 1 : 0, flip: j === 2 });
      off += segLen + (j < 2 ? segGap : carGap);
    }
  }
  const length = off - carGap;
  return { segs, length, width: kind === 'light_rail' ? 2.65 : 2.46, segLen };
}

/** Writes each section's leading and trailing track points (x, y, z, x, y, z) for a head at sHead. */
export function placeSegments(p: Path3, sHead: number, layout: ConsistLayout, out: Float64Array): void {
  for (let i = 0; i < layout.segs.length; i++) {
    const s = layout.segs[i];
    const f = sHead - s.front;
    samplePath(p, f, out, i * 6);
    samplePath(p, f - s.len, out, i * 6 + 3);
  }
}

/** Distance from (x, z) to the nearest point of a 2D polyline. */
export function distToPolyline(pts: Vec2[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    const u = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(a[0] + dx * u - x, a[1] + dz * u - z));
  }
  return best;
}

/**
 * The longest run through connected tracks, following the straightest continuation at
 * every junction (trains go through switches, not round hairpins).
 */
export function longestChain(lines: TrackLine[]): Vec2[] | null {
  if (!lines.length) return null;
  const ends = (l: TrackLine, rev: boolean): { head: Vec2; tail: Vec2; dirIn: Vec2; dirOut: Vec2 } => {
    const p = l.pts, n = p.length;
    const a = rev ? p[n - 1] : p[0], a2 = rev ? p[n - 2] : p[1];
    const b = rev ? p[0] : p[n - 1], b2 = rev ? p[1] : p[n - 2];
    const din = Math.hypot(a2[0] - a[0], a2[1] - a[1]) || 1, dout = Math.hypot(b[0] - b2[0], b[1] - b2[1]) || 1;
    return { head: a, tail: b, dirIn: [(a2[0] - a[0]) / din, (a2[1] - a[1]) / din], dirOut: [(b[0] - b2[0]) / dout, (b[1] - b2[1]) / dout] };
  };
  let best: { len: number; parts: { l: TrackLine; rev: boolean }[] } | null = null;
  for (const start of lines) {
    for (const rev0 of [false, true]) {
      const used = new Set<TrackLine>([start]);
      const parts = [{ l: start, rev: rev0 }];
      let len = start.length;
      let cur = ends(start, rev0);
      for (;;) {
        let pick: { l: TrackLine; rev: boolean; dot: number } | null = null;
        for (const c of lines) {
          if (used.has(c)) continue;
          for (const rev of [false, true]) {
            const e = ends(c, rev);
            if (!near(e.head, cur.tail)) continue;
            const dot = e.dirIn[0] * cur.dirOut[0] + e.dirIn[1] * cur.dirOut[1];
            if (dot > 0.3 && (!pick || dot > pick.dot)) pick = { l: c, rev, dot };
          }
        }
        if (!pick) break;
        used.add(pick.l);
        parts.push({ l: pick.l, rev: pick.rev });
        len += pick.l.length;
        cur = ends(pick.l, pick.rev);
      }
      if (!best || len > best.len) best = { len, parts };
    }
  }
  if (!best) return null;
  const out: Vec2[] = [];
  for (const { l, rev } of best.parts) {
    const p = rev ? l.pts.slice().reverse() : l.pts;
    for (const q of p) if (!out.length || !near(out[out.length - 1], q, 0.05)) out.push(q);
  }
  return out;
}

/**
 * A derived timetable for one direction of a polyline: cruise at `speed`, dwell at every stop
 * distance (inserted as a duplicated point so TripMotion sees the dwell).
 */
export function headwayTimes(pts: Vec2[], stopDists: number[], speed: number, dwell: number): { pts: Vec2[]; times: number[] } {
  const cum = cumulative(pts);
  const L = cum[cum.length - 1] ?? 0;
  const stops = stopDists.filter((s) => s > 5 && s < L - 5).sort((a, b) => a - b);
  const outP: Vec2[] = [], outT: number[] = [];
  let si = 0, passed = 0;
  const timeAt = (s: number): number => s / speed + passed * dwell;
  for (let i = 0; i < pts.length; i++) {
    while (si < stops.length && stops[si] <= cum[i]) {
      const s = stops[si];
      const j = Math.max(0, i - 1);
      const seg = cum[i] - cum[j] || 1;
      const u = (s - cum[j]) / seg;
      const p: Vec2 = [pts[j][0] + (pts[i][0] - pts[j][0]) * u, pts[j][1] + (pts[i][1] - pts[j][1]) * u];
      const t = timeAt(s);
      outP.push(p, [p[0], p[1]]);
      outT.push(t, t + dwell);
      passed++;
      si++;
    }
    outP.push(pts[i]);
    outT.push(timeAt(cum[i]));
  }
  return { pts: outP, times: outT };
}
