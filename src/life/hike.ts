/*
 * "A" Mountain (Hayden Butte) hike: trail ribbon, stairs and railings, rocky desert
 * ground with saguaro / brittlebush / creosote / palo verde, and student hikers.
 *
 * Real-world notes used for this module (web pages read while building it, treated as data):
 *  - https://www.tempe.gov/government/community-services/tempe-history-museum/history-and-research/hayden-butte-preserve-park-a-mountain
 *    Leonard Monti Trail winds up the butte; the "A" is 60 ft, steel and poured concrete (1955);
 *    about 500 Hohokam petroglyphs; 25-acre preserve; rules: stay on the trail, stay hydrated, no litter or marking.
 *  - https://www.hikearizona.com/decoder.php?ZTN=16127
 *    Northwest access behind the Hayden Flour Mill; steep leg of roughly 19 percent grade; concrete stairs
 *    with a metal railing in places up to the summit; views of the stadium,
 *    Superstitions, Four Peaks, South Mountain.
 *  - https://www.freearenas.com/a-mountain-at-hayden-butte-near-tempe-arizona.html
 *    Railed steps toward the summit, andesite boulders near the top, twin rocky volcanic peaks,
 *    heavily trafficked short climb (about 0.9 mi out and back, about 255 ft gain).
 *  - https://www.theoutbound.com/arizona/hiking/a-mountain-hayden-butte-trail
 *    About 0.69 mi out and back, about 174 ft gain, family and dog friendly.
 * The route itself is never invented: it comes from data.trails (OSM ways with surface tags).
 *
 * Draw calls: ribbon 1, stair blocks 1, props (railings, summit wall, plaque) 1, rocks 1, plants 1,
 * hikers 1 = 6 (all optional; nothing trail-related is drawn when data.trails is empty).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { GOLD_A } from '../config/landmarks';
import { patch } from '../engine/materials';
import { MeshBuilder } from '../engine/meshBuilder';
import { rng, type Vec2 } from '../world/geom';
import { Polyline } from './polyline';
import type { LifeContext, LifeData, LifeFrame, LifeSystem, TrailRecord } from './types';
import { buildPlantGeometry, buildRockGeometry, PLANT_PART, PLANT_PART_COUNT, PLANT_RADIUS, PLANT_SPECIES, type PlantSpecies } from './desertPlants';

// ---------------------------------------------------------------------------------------------
// Geography
// ---------------------------------------------------------------------------------------------

const COS_LAT = Math.cos((33.4212 * Math.PI) / 180);
function toXZ(lat: number, lon: number): Vec2 { return [(lon + 111.9332) * 111320 * COS_LAT, -(lat - 33.4212) * 111320]; }
/** Hayden Butte summit (local metres): OSM natural=peak node 359252381, ele 444 m; the USGS lidar high point is 2.5 m away. */
export const HIKE_SUMMIT: Vec2 = toXZ(33.428273, -111.935823);
/** Centre of the Gold "A" landmark (built in src/world/landmarks/stadium.ts from GOLD_A). */
export const HIKE_GOLD_A: Vec2 = toXZ(GOLD_A.lat, GOLD_A.lon);
/** Render grid of the terrain mesh in src/world/terrain.ts (PlaneGeometry segments). */
export const TERRAIN_RENDER_RES = 160;

/**
 * Height of the rendered terrain surface: the terrain mesh is a 160 x 160 PlaneGeometry
 * sampled from heightAt and drawn as flat triangles (diagonal SW to NE), so between its
 * vertices it differs from the bilinear heightAt by up to tens of cm on the butte. Ground
 * overlays and props use this so they neither float nor sink. Outside bounds: heightAt.
 */
export function makeSurfaceSampler(heightAt: (x: number, z: number) => number, b: LifeContext['bounds'], res = TERRAIN_RENDER_RES): (x: number, z: number) => number {
  const cx = (b.maxX - b.minX) / res, cz = (b.maxZ - b.minZ) / res;
  return (x, z) => {
    const fu = (x - b.minX) / cx, fv = (z - b.minZ) / cz;
    if (!(fu >= 0 && fu <= res && fv >= 0 && fv <= res)) return heightAt(x, z);
    const i = Math.min(res - 1, Math.floor(fu)), j = Math.min(res - 1, Math.floor(fv));
    const u = fu - i, v = fv - j;
    const x0 = b.minX + i * cx, z0 = b.minZ + j * cz;
    const hNE = heightAt(x0 + cx, z0), hSW = heightAt(x0, z0 + cz);
    if (u + v <= 1) { const hNW = heightAt(x0, z0); return hNW + u * (hNE - hNW) + v * (hSW - hNW); }
    const hSE = heightAt(x0 + cx, z0 + cz);
    return hSE + (1 - u) * (hSW - hSE) + (1 - v) * (hNE - hSE);
  };
}

// ---------------------------------------------------------------------------------------------
// Colours (derived from the style guide only)
// ---------------------------------------------------------------------------------------------

function col(hex: string, mix?: string, t = 0, mul = 1): THREE.Color {
  const c = new THREE.Color(hex);
  if (mix) c.lerp(new THREE.Color(mix), t);
  return c.multiplyScalar(mul);
}
const C = {
  dg: () => col(PALETTE.DESERT_GRAVEL, PALETTE.PALM_WALK_PAVER, 0.28, 1.06), // packed decomposed granite
  dgRocky: () => col(PALETTE.DESERT_GRAVEL, PALETTE.ARCADE_SHADOW, 0.25),
  concrete: () => col(PALETTE.CONCRETE_WALK),
  asphalt: () => col(EXTENDED.ASPHALT, PALETTE.CONCRETE_WALK, 0.2),
  andesite: () => col(PALETTE.ARCADE_SHADOW, PALETTE.TERRACOTTA_BRICK, 0.12, 0.92),
  andesiteLight: () => col(PALETTE.ARCADE_SHADOW, PALETTE.DESERT_GRAVEL, 0.45),
  metal: () => col(EXTENDED.SPARKY_DARK, PALETTE.ARCADE_SHADOW, 0.5),
  wallStone: () => col(PALETTE.ARCADE_SHADOW, PALETTE.DESERT_GRAVEL, 0.38),
};

function surfaceColor(surface: string | null, kind: TrailRecord['kind']): THREE.Color {
  const s = (surface ?? '').toLowerCase();
  if (kind === 'steps' || s === 'concrete' || s === 'paving_stones' || s.startsWith('concrete')) return C.concrete();
  if (s === 'asphalt' || s === 'paved') return C.asphalt();
  if (s === 'rock' || s === 'ground' || s === 'dirt' || s === 'earth') return C.dgRocky();
  return C.dg(); // compacted, fine_gravel, gravel, unknown
}

function trailHalfWidth(t: TrailRecord): number {
  switch (t.kind) {
    case 'track': return 1.3;
    case 'footway': return 0.9;
    case 'steps': return 0.8;
    default: return 0.72;
  }
}

// ---------------------------------------------------------------------------------------------
// Segment spatial index (trail centrelines)
// ---------------------------------------------------------------------------------------------

class SegIndex {
  readonly cell = 6;
  ax: number[] = []; az: number[] = []; bx: number[] = []; bz: number[] = [];
  halfW: number[] = []; steps: boolean[] = []; stairGrade: number[] = [];
  private map = new Map<number, number[]>();
  lastDist = Infinity;
  lastT = 0;
  private key(i: number, j: number): number { return (i + 32768) * 65536 + (j + 32768); }
  get count(): number { return this.ax.length; }
  add(ax: number, az: number, bx: number, bz: number, halfW: number, steps: boolean, stairGrade: number): void {
    const id = this.ax.length;
    this.ax.push(ax); this.az.push(az); this.bx.push(bx); this.bz.push(bz);
    this.halfW.push(halfW); this.steps.push(steps); this.stairGrade.push(stairGrade);
    const c = this.cell;
    const i0 = Math.floor((Math.min(ax, bx) - halfW) / c), i1 = Math.floor((Math.max(ax, bx) + halfW) / c);
    const j0 = Math.floor((Math.min(az, bz) - halfW) / c), j1 = Math.floor((Math.max(az, bz) + halfW) / c);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j);
      let l = this.map.get(k);
      if (!l) { l = []; this.map.set(k, l); }
      l.push(id);
    }
  }
  /** Nearest segment within r of (x,z); writes lastDist / lastT. Returns -1 if none. */
  nearest(x: number, z: number, r: number): number {
    const c = this.cell;
    let best = -1, bd = r * r, bt = 0;
    const i0 = Math.floor((x - r) / c), i1 = Math.floor((x + r) / c), j0 = Math.floor((z - r) / c), j1 = Math.floor((z + r) / c);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const l = this.map.get(this.key(i, j));
      if (!l) continue;
      for (let n = 0; n < l.length; n++) {
        const s = l[n];
        const ax = this.ax[s], az = this.az[s], dx = this.bx[s] - ax, dz = this.bz[s] - az;
        const l2 = dx * dx + dz * dz;
        let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = ax + dx * t - x, ez = az + dz * t - z;
        const d2 = ex * ex + ez * ez;
        if (d2 < bd) { bd = d2; best = s; bt = t; }
      }
    }
    this.lastDist = best >= 0 ? Math.sqrt(bd) : Infinity;
    this.lastT = bt;
    return best;
  }
  /** True if (x,z) is on any ribbon (inside its half width minus margin). */
  insideRibbon(x: number, z: number, margin: number): boolean {
    const s = this.nearest(x, z, 3);
    return s >= 0 && this.lastDist < this.halfW[s] - margin;
  }
}

/** Insert points so no gap exceeds step metres (original points kept). */
function densify(pts: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      const a = pts[i - 1], b = pts[i];
      const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
      for (let k = 1; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    out.push([pts[i][0], pts[i][1]]);
  }
  return out;
}

/** Split a way into runs of points that lie inside bounds, dropping repeated points. */
function clipToBounds(pts: Vec2[], b: LifeContext['bounds']): Vec2[][] {
  const runs: Vec2[][] = [];
  let cur: Vec2[] = [];
  for (const p of pts) {
    const inside = p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minZ && p[1] <= b.maxZ && Number.isFinite(p[0]) && Number.isFinite(p[1]);
    if (!inside) { if (cur.length >= 2) runs.push(cur); cur = []; continue; }
    const last = cur[cur.length - 1];
    if (last && Math.hypot(last[0] - p[0], last[1] - p[1]) < 0.05) continue;
    cur.push(p);
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

/** Mitred unit right-normal at vertex i of pts (right of travel in the x-east / z-south frame). */
function rightNormal(pts: Vec2[], i: number, out: number[]): void {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l = Math.hypot(dx, dz) || 1;
  out[0] = -dz / l; out[1] = dx / l;
}

// ---------------------------------------------------------------------------------------------
// Low-poly hiker (one merged geometry, parts animated in the vertex shader)
// ---------------------------------------------------------------------------------------------

/** Part ids: 0 skin, 1 shirt, 2 hips, 3/4 legs, 5/6 arms, 7 cap, 8 bottle, 10 phone, 11 hair, 12 backpack, 13 phone light. */
const HP = { SKIN: 0, SHIRT: 1, HIPS: 2, LEG_L: 3, LEG_R: 4, ARM_L: 5, ARM_R: 6, HAT: 7, BOTTLE: 8, PHONE: 10, HAIR: 11, PACK: 12, FLARE: 13 } as const;
/** iColB.w bit flags. */
const F_BOTTLE = 1, F_PACK = 2, F_SHORTS = 4, F_PHONE = 8, F_LIGHT = 16;
/** iAnim.z poses. */
const POSE_WALK = 0, POSE_PHONE = 1, POSE_V = 2, POSE_DRINK = 3;

function hikerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const add = (g: THREE.BufferGeometry, part: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0) => {
    const ng = g.index ? g.toNonIndexed() : g.clone();
    g.dispose();
    for (const k of Object.keys(ng.attributes)) if (k !== 'position') ng.deleteAttribute(k);
    m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), new THREE.Vector3(sx, sy, sz));
    ng.applyMatrix4(m);
    ng.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(ng.attributes.position.count).fill(part), 1));
    parts.push(ng);
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  // legs (feet at y 0; shoes coloured by height in the shader), slightly tapered
  for (const [s, part] of [[-1, HP.LEG_L], [1, HP.LEG_R]] as const) {
    add(new THREE.CylinderGeometry(0.075, 0.055, 0.86, 5, 1), part, s * 0.095, 0.5, 0);
    add(box(0.11, 0.08, 0.25), part, s * 0.095, 0.04, 0.045);
  }
  add(box(0.33, 0.2, 0.2), HP.HIPS, 0, 0.95, 0);
  add(new THREE.CylinderGeometry(0.2, 0.165, 0.5, 6, 1), HP.SHIRT, 0, 1.27, 0, 1, 1, 0.62);
  add(new THREE.CylinderGeometry(0.05, 0.055, 0.09, 5, 1), HP.SKIN, 0, 1.55, 0);
  add(new THREE.IcosahedronGeometry(0.105, 1), HP.SKIN, 0, 1.67, 0.005, 0.92, 1.08, 1);
  add(new THREE.SphereGeometry(0.112, 6, 3, 0, Math.PI * 2, 0, Math.PI * 0.55), HP.HAIR, 0, 1.685, -0.012);
  for (const [s, part] of [[-1, HP.ARM_L], [1, HP.ARM_R]] as const) {
    add(new THREE.CylinderGeometry(0.048, 0.04, 0.6, 5, 1), part, s * 0.245, 1.12, 0);
  }
  // cap: crown and forward brim
  add(new THREE.CylinderGeometry(0.105, 0.118, 0.075, 7, 1), HP.HAT, 0, 1.765, -0.005);
  add(box(0.17, 0.014, 0.11), HP.HAT, 0, 1.735, 0.12);
  add(new THREE.CylinderGeometry(0.036, 0.036, 0.21, 6, 1), HP.BOTTLE, -0.25, 0.82, 0.05);
  add(box(0.075, 0.14, 0.012), HP.PHONE, 0.25, 0.8, 0.07);
  add(new THREE.OctahedronGeometry(0.07, 0), HP.FLARE, 0.25, 0.8, 0.09);
  add(box(0.27, 0.34, 0.13), HP.PACK, 0, 1.25, -0.17);
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!g) throw new Error('hike: hiker geometry merge failed');
  return g;
}

const HIKER_VERT_DECL = /* glsl */ `
attribute float aPart;
attribute vec4 iColA;
attribute vec4 iColB;
attribute vec4 iAnim;
uniform vec3 uSkin[4];
uniform vec3 uHat[4];
uniform vec3 uGear[4];
varying vec3 vHikerCol;
varying float vGlow;
vec3 hkRotX(vec3 p, vec3 c, float a) { vec3 q = p - c; float cs = cos(a), sn = sin(a); return c + vec3(q.x, q.y * cs - q.z * sn, q.y * sn + q.z * cs); }
vec3 hkRotZ(vec3 p, vec3 c, float a) { vec3 q = p - c; float cs = cos(a), sn = sin(a); return c + vec3(q.x * cs - q.y * sn, q.x * sn + q.y * cs, q.z); }
float hkBit(float v, float b) { return mod(floor(v / b + 0.01), 2.0); }
`;

const HIKER_VERT_PRE = /* glsl */ `
{
  float hp = aPart;
  float py = position.y;
  float pose = iAnim.z;
  float flags = iColB.w;
  float sw = sin(iAnim.x) * iAnim.y;
  vec3 hip = vec3(0.0, 0.93, 0.0);
  if (hp > 2.5 && hp < 3.5) transformed = hkRotX(transformed, hip, sw);
  else if (hp > 3.5 && hp < 4.5) transformed = hkRotX(transformed, hip, -sw);
  float armL = -sw * 0.75, armR = sw * 0.75;
  if (pose > 0.5 && pose < 1.5) armR = -1.35;
  else if (pose > 1.5 && pose < 2.5) { armL = 0.0; armR = 0.0; }
  else if (pose > 2.5) armL = -2.2;
  bool isL = (hp > 4.5 && hp < 5.5) || (hp > 7.5 && hp < 8.5);
  bool isR = (hp > 5.5 && hp < 6.5) || (hp > 9.5 && hp < 10.5) || (hp > 12.5);
  vec3 shL = vec3(-0.245, 1.42, 0.0), shR = vec3(0.245, 1.42, 0.0);
  if (isL) { transformed = hkRotX(transformed, shL, armL); if (pose > 1.5 && pose < 2.5) transformed = hkRotZ(transformed, shL, -2.5); }
  if (isR) { transformed = hkRotX(transformed, shR, armR); if (pose > 1.5 && pose < 2.5) transformed = hkRotZ(transformed, shR, 2.5); }
  // breathing / idle sway when standing
  transformed.y += sin(iAnim.x * 0.5 + iColA.r * 6.0) * 0.004;
  bool hide = (hp > 6.5 && hp < 7.5 && iColA.w < 0.5)
    || (hp > 7.5 && hp < 8.5 && hkBit(flags, 1.0) < 0.5)
    || (hp > 11.5 && hp < 12.5 && hkBit(flags, 2.0) < 0.5)
    || (hp > 9.5 && hp < 10.5 && hkBit(flags, 8.0) < 0.5)
    || (hp > 12.5 && (hkBit(flags, 8.0) < 0.5 || hkBit(flags, 16.0) < 0.5));
  if (hide) transformed = vec3(0.0, 1.0, 0.0);
  vec3 skin = uSkin[int(clamp(iAnim.w, 0.0, 3.0) + 0.5)];
  vec3 c = iColA.rgb;
  vGlow = 0.0;
  if (hp < 0.5) c = skin;
  else if (hp < 1.5) c = iColA.rgb;
  else if (hp < 2.5) c = iColB.rgb;
  else if (hp < 4.5) c = py < 0.085 ? uGear[1] : ((hkBit(flags, 4.0) > 0.5 && py < 0.56) ? skin : iColB.rgb);
  else if (hp < 6.5) c = py < 1.13 ? skin : iColA.rgb;
  else if (hp < 7.5) c = uHat[int(clamp(iColA.w, 1.0, 3.0) + 0.5)];
  else if (hp < 8.5) c = uGear[0];
  else if (hp < 10.5) { c = uGear[2]; vGlow = 0.8; }
  else if (hp < 11.5) c = uHat[0];
  else if (hp < 12.5) c = mix(iColB.rgb, uHat[1], 0.5);
  else { c = uGear[3]; vGlow = 4.0; }
  vHikerCol = c;
}
`;

// ---------------------------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------------------------

export interface TrailInfo { on: boolean; grade: number; steps: boolean }
export type HikeSystem = LifeSystem & {
  /**
   * Player-controller query. grade = |rise/run| along the trail at that point; steps = on stairs.
   * The returned object is reused between calls (copy it if you need to keep it).
   */
  onTrail(x: number, z: number): TrailInfo;
};

interface Route {
  line: Polyline;
  segSteps: Uint8Array;
  /** signed grade (dh/dd) sampled every metre along the route */
  grade: Float32Array;
  corners: Float32Array;
}

const enum HState { Route, Free, Pause }

interface Hiker {
  route: number;
  d: number;
  dir: number;
  v: number;
  base: number;
  lane: number;
  state: HState;
  timer: number;
  /** what happens after a Free walk: 0 pause at spot, 1 rejoin route */
  freeNext: number;
  gx: number; gz: number;
  x: number; z: number; yaw: number; viewYaw: number;
  phase: number; amp: number;
  pose: number;
  flags: number;
  scale: number;
  flashlight: boolean;
  atSummit: boolean;
  isStatic: boolean;
  sy: number;
}

function wrapAngle(a: number): number { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

export function createHike(ctx: LifeContext, data: LifeData): HikeSystem {
  const root = new THREE.Group();
  root.name = 'life:hike';
  const mobile = ctx.isMobile;
  const b = ctx.bounds;
  const surf = ctx.surfaceAt ?? makeSurfaceSampler(ctx.heightAt, b);
  const disposables: { dispose(): void }[] = [];
  const rand = rng(0x4a11e);

  const inBounds = (x: number, z: number) => x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;

  // ---- butte mask: well above the surrounding plain ----
  const [SX, SZ] = HIKE_SUMMIT;
  const R = 460;
  const plain: number[] = [];
  for (let x = SX - R; x <= SX + R; x += 12) for (let z = SZ - R; z <= SZ + R; z += 12) if (inBounds(x, z)) plain.push(surf(x, z));
  plain.sort((p, q) => p - q);
  const plainH = plain.length ? plain[Math.floor(plain.length * 0.1)] : 0;
  const isButte = (x: number, z: number) => inBounds(x, z) && surf(x, z) > plainH + 12;

  // ---- trails ----
  interface Way { pts: Vec2[]; rec: TrailRecord; halfW: number; color: THREE.Color; stairGrade: number }
  const ways: Way[] = [];
  for (const t of data.trails ?? []) {
    if (!t || !Array.isArray(t.pts)) continue;
    for (const run of clipToBounds(t.pts, b)) {
      let len = 0;
      for (let i = 1; i < run.length; i++) len += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]);
      if (len < 0.5) continue;
      const rise = Math.abs(surf(run[run.length - 1][0], run[run.length - 1][1]) - surf(run[0][0], run[0][1]));
      ways.push({ pts: run, rec: t, halfW: trailHalfWidth(t), color: surfaceColor(t.surface, t.kind), stairGrade: rise / len });
    }
  }
  const hasTrails = ways.length > 0;
  const segs = new SegIndex();
  for (const w of ways) {
    for (let i = 1; i < w.pts.length; i++) {
      const a = w.pts[i - 1], c = w.pts[i];
      segs.add(a[0], a[1], c[0], c[1], w.halfW, w.rec.kind === 'steps', w.stairGrade);
    }
  }

  // ---- trail graph -> hiker routes ----
  const nodeX: number[] = [], nodeZ: number[] = [], nodeH: number[] = [];
  const adj: { to: number; w: number; steps: boolean }[][] = [];
  const keyMap = new Map<string, number>();
  const nodeOf = (p: Vec2): number => {
    const k = `${Math.round(p[0] * 5)},${Math.round(p[1] * 5)}`;
    let id = keyMap.get(k);
    if (id === undefined) { id = nodeX.length; keyMap.set(k, id); nodeX.push(p[0]); nodeZ.push(p[1]); nodeH.push(surf(p[0], p[1])); adj.push([]); }
    return id;
  };
  const link = (a: number, c: number, steps: boolean) => {
    if (a === c) return;
    const w = Math.hypot(nodeX[a] - nodeX[c], nodeZ[a] - nodeZ[c], nodeH[a] - nodeH[c]);
    adj[a].push({ to: c, w, steps }); adj[c].push({ to: a, w, steps });
  };
  for (const w of ways) {
    const ids = w.pts.map(nodeOf);
    for (let i = 1; i < ids.length; i++) link(ids[i - 1], ids[i], w.rec.kind === 'steps');
  }
  // snap dangling ends that stop just short of another way
  const n0 = nodeX.length;
  for (let a = 0; a < n0; a++) {
    if (adj[a].length !== 1) continue;
    let best = -1, bd = 2.5;
    for (let c = 0; c < n0; c++) {
      if (c === a || adj[a].some((e) => e.to === c)) continue;
      const d = Math.hypot(nodeX[a] - nodeX[c], nodeZ[a] - nodeZ[c]);
      if (d < bd) { bd = d; best = c; }
    }
    if (best >= 0) link(a, best, false);
  }

  let summitNode = -1;
  for (let i = 0; i < nodeX.length; i++) {
    if (Math.hypot(nodeX[i] - SX, nodeZ[i] - SZ) > 90) continue;
    if (summitNode < 0 || nodeH[i] > nodeH[summitNode]) summitNode = i;
  }
  if (summitNode < 0) for (let i = 0; i < nodeX.length; i++) if (summitNode < 0 || nodeH[i] > nodeH[summitNode]) summitNode = i;

  const routes: Route[] = [];
  const buildRoute = (pts: Vec2[], stepsFlags: boolean[]): void => {
    const line = new Polyline(pts);
    if (line.length < 25) return;
    const segSteps = Uint8Array.from(stepsFlags.map((s) => (s ? 1 : 0)));
    const n = Math.ceil(line.length) + 1;
    const grade = new Float32Array(n);
    const o = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      line.sample(Math.max(0, i - 1.5), o); const h0 = surf(o[0], o[1]);
      line.sample(Math.min(line.length, i + 1.5), o); const h1 = surf(o[0], o[1]);
      const run = Math.min(line.length, i + 1.5) - Math.max(0, i - 1.5);
      grade[i] = run > 0 ? (h1 - h0) / run : 0;
    }
    const corners: number[] = [];
    const pa = [0, 0, 0, 0], pb = [0, 0, 0, 0];
    for (let i = 1; i < pts.length - 1; i++) {
      const di = line.cum[i];
      if (di < 6 || di > line.length - 6) continue;
      line.sample(di - 3.5, pa); line.sample(di + 3.5, pb);
      const ix = pts[i][0] - pa[0], iz = pts[i][1] - pa[1], ox = pb[0] - pts[i][0], oz = pb[1] - pts[i][1];
      const cosA = (ix * ox + iz * oz) / ((Math.hypot(ix, iz) * Math.hypot(ox, oz)) || 1);
      if (cosA < 0.15 && (!corners.length || di - corners[corners.length - 1] > 8)) corners.push(di);
    }
    routes.push({ line, segSteps, grade, corners: Float32Array.from(corners) });
  };

  if (summitNode >= 0) {
    const n = nodeX.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const prevSteps = new Uint8Array(n);
    const done = new Uint8Array(n);
    dist[summitNode] = 0;
    for (;;) {
      let u = -1, bd = Infinity;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
      if (u < 0) break;
      done[u] = 1;
      for (const e of adj[u]) {
        const nd = dist[u] + e.w;
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; prevSteps[e.to] = e.steps ? 1 : 0; }
      }
    }
    const heads: number[] = [];
    for (let i = 0; i < n; i++) if (adj[i].length === 1 && i !== summitNode && Number.isFinite(dist[i]) && nodeH[i] < nodeH[summitNode] - 15) heads.push(i);
    heads.sort((p, q) => nodeH[p] - nodeH[q]);
    if (!heads.length) {
      let low = -1;
      for (let i = 0; i < n; i++) if (Number.isFinite(dist[i]) && i !== summitNode && (low < 0 || nodeH[i] < nodeH[low])) low = i;
      if (low >= 0) heads.push(low);
    }
    const chosen: number[] = [];
    for (const h of heads) {
      if (chosen.length >= 5) break;
      if (chosen.some((c) => Math.hypot(nodeX[c] - nodeX[h], nodeZ[c] - nodeZ[h]) < 15)) continue;
      chosen.push(h);
      const pts: Vec2[] = [];
      const st: boolean[] = [];
      for (let v = h; v >= 0; v = prev[v]) {
        pts.push([nodeX[v], nodeZ[v]]);
        if (prev[v] >= 0) st.push(prevSteps[v] === 1);
      }
      buildRoute(pts, st);
    }
  }
  if (!routes.length) {
    // graph did not connect: walk the longest individual ways, low end to high end
    const sorted = ways.slice().sort((p, q) => new Polyline(q.pts).length - new Polyline(p.pts).length).slice(0, 4);
    for (const w of sorted) {
      const up = surf(w.pts[0][0], w.pts[0][1]) <= surf(w.pts[w.pts.length - 1][0], w.pts[w.pts.length - 1][1]);
      const pts = up ? w.pts : w.pts.slice().reverse();
      buildRoute(pts, new Array(pts.length - 1).fill(w.rec.kind === 'steps'));
    }
  }

  // ---- summit viewing area and the A's access path ----
  const pad = { on: false, x: 0, z: 0, r: 4.2 };
  if (hasTrails && summitNode >= 0 && Math.hypot(nodeX[summitNode] - SX, nodeZ[summitNode] - SZ) < 90) {
    pad.on = true; pad.x = nodeX[summitNode]; pad.z = nodeZ[summitNode];
  }
  const [AX, AZ] = HIKE_GOLD_A;
  const aFoot: Vec2 = [AX, AZ + 14.5];
  let aPath: Vec2[] | null = null;
  if (hasTrails) {
    const s = segs.nearest(aFoot[0], aFoot[1], 70);
    if (s >= 0) {
      const t = segs.lastT;
      const p: Vec2 = [segs.ax[s] + (segs.bx[s] - segs.ax[s]) * t, segs.az[s] + (segs.bz[s] - segs.az[s]) * t];
      if (segs.lastDist > 1.5) aPath = [p, aFoot];
    }
  }
  const aPathHalf = 0.55;
  if (aPath) segs.add(aPath[0][0], aPath[0][1], aPath[1][0], aPath[1][1], aPathHalf, false, 0);
  const nearA = (x: number, z: number, m: number) => Math.abs(x - AX) < 12 + m && z > AZ - 14.5 - m && z < AZ + 19 + m;
  const nearPad = (x: number, z: number, m: number) => pad.on && Math.hypot(x - pad.x, z - pad.z) < pad.r + 1.2 + m;

  // ---- ribbon (merged, terrain hugging) ----
  if (hasTrails) {
    const pos: number[] = [], cols: number[] = [], idx: number[] = [];
    const nrm = [0, 0];
    const tmp = new THREE.Color();
    const rocky = C.dgRocky(), padCol = C.dg();
    const across = [-1, -0.45, 0, 0.45, 1];
    const shade = [0.84, 0.97, 1.05, 0.97, 0.84];
    const ribbon = (ptsIn: Vec2[], halfW: number, base: THREE.Color) => {
      const pts = densify(ptsIn, 1.0);
      const start = pos.length / 3;
      for (let i = 0; i < pts.length; i++) {
        rightNormal(pts, i, nrm);
        const gx = surf(pts[i][0] + 1, pts[i][1]) - surf(pts[i][0] - 1, pts[i][1]);
        const gz = surf(pts[i][0], pts[i][1] + 1) - surf(pts[i][0], pts[i][1] - 1);
        const steep = Math.min(1, Math.hypot(gx, gz) / 1.2);
        for (let k = 0; k < across.length; k++) {
          const x = pts[i][0] + nrm[0] * across[k] * halfW, z = pts[i][1] + nrm[1] * across[k] * halfW;
          pos.push(x, surf(x, z) + 0.05, z);
          const jit = 0.96 + rand() * 0.08;
          tmp.copy(base).lerp(rocky, steep * 0.35).multiplyScalar(shade[k] * jit);
          cols.push(tmp.r, tmp.g, tmp.b);
        }
      }
      const w = across.length;
      for (let i = 1; i < pts.length; i++) for (let k = 0; k < w - 1; k++) {
        const a = start + (i - 1) * w + k, c = start + i * w + k;
        idx.push(a, c, a + 1, a + 1, c, c + 1);
      }
    };
    for (const w of ways) if (w.rec.kind !== 'steps') ribbon(w.pts, w.halfW, w.color);
    if (aPath) ribbon(aPath, aPathHalf, C.dgRocky());
    if (pad.on) {
      // viewing pad: concentric rings of DG hugging the summit
      const start = pos.length / 3;
      const rings = [0, 1.6, 3.0, pad.r], segsN = 18;
      for (let r = 0; r < rings.length; r++) for (let s = 0; s < segsN; s++) {
        const a = (s / segsN) * Math.PI * 2;
        const x = pad.x + Math.cos(a) * rings[r], z = pad.z + Math.sin(a) * rings[r];
        pos.push(x, surf(x, z) + 0.05, z);
        tmp.copy(padCol).multiplyScalar((r === rings.length - 1 ? 0.86 : 1.02) * (0.96 + rand() * 0.08));
        cols.push(tmp.r, tmp.g, tmp.b);
      }
      for (let r = 1; r < rings.length; r++) for (let s = 0; s < segsN; s++) {
        const a = start + (r - 1) * segsN + s, a2 = start + (r - 1) * segsN + ((s + 1) % segsN);
        const c = start + r * segsN + s, c2 = start + r * segsN + ((s + 1) % segsN);
        idx.push(a, a2, c, a2, c2, c);
      }
    }
    if (idx.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 });
      patch(mat, {
        key: 'hike-ribbon',
        diffuse: /* glsl */ `
        {
          // decomposed granite: coarse grit, darker scuffs where boots go
          float grit = asuNoise(vWPos.xz * 7.0) * 0.55 + asuNoise(vWPos.xz * 26.0) * 0.45;
          float scuff = asuFbm(vWPos.xz * 0.6);
          diffuseColor.rgb *= (0.9 + grit * 0.2 * uDetail) * (1.0 - (scuff - 0.5) * 0.12 * uDetail);
        }`,
      });
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = 'hike:ribbon';
      mesh.receiveShadow = true;
      root.add(mesh);
      disposables.push(g, mat);
    }
  }

  // ---- stairs (instanced blocks following the real slope) and railings ----
  const props = new MeshBuilder();
  const metal = C.metal().getHex();
  interface Stair { x: number; y0: number; z: number; yaw: number; w: number; h: number; run: number }
  const stairs: Stair[] = [];
  const o4 = [0, 0, 0, 0];
  for (const w of ways) {
    if (w.rec.kind !== 'steps') continue;
    const line = new Polyline(densify(w.pts, 0.5));
    const L = line.length;
    if (L < 0.4) continue;
    const rise = Math.abs(surf(line.pts[0][0], line.pts[0][1]) - surf(line.pts[line.pts.length - 1][0], line.pts[line.pts.length - 1][1]));
    let n = Math.max(1, Math.round(rise / 0.16), Math.ceil(L / 1.2));
    if (L / n < 0.28) n = Math.max(1, Math.floor(L / 0.28));
    const run = L / n;
    const tops: number[] = [];
    for (let k = 0; k < n; k++) {
      line.sample((k + 0.5) * run, o4);
      const cx = o4[0], cz = o4[1], tx = o4[2], tz = o4[3];
      const top = surf(cx, cz) + 0.06;
      let low = top;
      for (const fa of [-0.5, 0.5]) for (const fs of [-1, 1]) {
        const px = cx + tx * fa * run - tz * fs * w.halfW, pz = cz + tz * fa * run + tx * fs * w.halfW;
        low = Math.min(low, surf(px, pz));
      }
      const y0 = low - 0.3;
      stairs.push({ x: cx, y0, z: cz, yaw: Math.atan2(tx, tz), w: w.halfW * 2, h: top - y0, run: run + 0.03 });
      tops.push(top);
    }
    // railings where the stair is steep (metal posts and two rails)
    const sides = w.stairGrade > 0.5 ? [-1, 1] : w.stairGrade > 0.28 ? [-1] : [];
    for (const s of sides) {
      const postGap = 1.8;
      const np = Math.max(1, Math.round(L / postGap));
      let prevTop: THREE.Vector3 | null = null, prevMid: THREE.Vector3 | null = null;
      for (let p = 0; p <= np; p++) {
        const d = (p / np) * L;
        line.sample(d, o4);
        const ox = o4[0] - o4[3] * s * (w.halfW + 0.1), oz = o4[1] + o4[2] * s * (w.halfW + 0.1);
        const k = Math.min(n - 1, Math.floor(d / run));
        const base = Math.max(tops[k], surf(ox, oz));
        props.box(0.05, 1.02, 0.05, ox, base - 0.1, oz, metal);
        const top = new THREE.Vector3(ox, base + 0.92, oz), mid = new THREE.Vector3(ox, base + 0.48, oz);
        if (prevTop && prevMid) { props.segment(prevTop, top, 0.045, 0.045, metal); props.segment(prevMid, mid, 0.03, 0.03, metal); }
        prevTop = top; prevMid = mid;
      }
    }
  }
  if (stairs.length) {
    const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
    patch(mat, {
      key: 'hike-steps',
      diffuse: /* glsl */ `
      {
        float n = asuFbm(vWPos.xz * 2.3 + vWPos.y * 1.7);
        diffuseColor.rgb *= 0.86 + n * 0.26 * uDetail;
      }`,
    });
    const im = new THREE.InstancedMesh(g, mat, stairs.length);
    im.name = 'hike:steps';
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);
    const conc = C.concrete(), tc = new THREE.Color();
    stairs.forEach((s, i) => {
      m.compose(pv.set(s.x, s.y0, s.z), q.setFromAxisAngle(yAxis, s.yaw), sv.set(s.w, s.h, s.run));
      im.setMatrixAt(i, m);
      im.setColorAt(i, tc.copy(conc).multiplyScalar(0.88 + rand() * 0.14));
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = false; im.receiveShadow = true;
    root.add(im);
    disposables.push(g, mat);
  }

  // summit: low stone wall on the downhill arc, an interpretive sign; A: plaque at the foot of the access path
  if (pad.on) {
    const gx = surf(pad.x + 6, pad.z) - surf(pad.x - 6, pad.z), gz = surf(pad.x, pad.z + 6) - surf(pad.x, pad.z - 6);
    const down = Math.atan2(-gz, -gx); // angle of steepest descent in the x/z plane
    const wall = C.wallStone().getHex();
    const wr = pad.r + 0.45, nSeg = 9, arc = 2.2;
    for (let i = 0; i < nSeg; i++) {
      const a0 = down - arc / 2 + (arc * i) / nSeg, a1 = down - arc / 2 + (arc * (i + 1)) / nSeg;
      const x0 = pad.x + Math.cos(a0) * wr, z0 = pad.z + Math.sin(a0) * wr, x1 = pad.x + Math.cos(a1) * wr, z1 = pad.z + Math.sin(a1) * wr;
      if (segs.insideRibbon((x0 + x1) / 2, (z0 + z1) / 2, -0.3)) continue; // leave a gap where the trail arrives
      const low = Math.min(surf(x0, z0), surf(x1, z1)) - 0.25;
      const top = Math.max(surf(x0, z0), surf(x1, z1)) + 0.55;
      props.segment({ x: x0, y: low, z: z0 }, { x: x1, y: low, z: z1 }, 0.45, top - low, wall);
    }
    const sa = down + Math.PI * 0.6;
    const sx = pad.x + Math.cos(sa) * (pad.r - 0.6), sz = pad.z + Math.sin(sa) * (pad.r - 0.6), sy = surf(sx, sz);
    props.box(0.08, 0.95, 0.08, sx, sy - 0.1, sz, metal);
    props.box(0.7, 0.45, 0.04, sx, sy + 0.75, sz, PALETTE.PALM_TRUNK, { rotY: Math.atan2(pad.x - sx, pad.z - sz), rotX: -0.5 });
  }
  if (aPath) {
    const px = aFoot[0] + 1.6, pz = aFoot[1] + 0.6, py = surf(px, pz);
    props.box(0.08, 0.9, 0.08, px, py - 0.1, pz, metal);
    props.box(0.62, 0.42, 0.04, px, py + 0.7, pz, PALETTE.PALM_TRUNK, { rotX: -0.45 });
  }
  if (!props.isEmpty) {
    const grp = props.build('hike:props');
    grp.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) { me.castShadow = false; disposables.push(me.geometry); } });
    root.add(grp);
  }

  // ---- rocks and plants ----
  interface RockI { x: number; y: number; z: number; shape: number; sx: number; sy: number; sz: number; yaw: number; tilt: number; tone: number }
  interface PlantI { x: number; y: number; z: number; sp: number; v: number; s: number; yaw: number; tone: number }
  const rocks: RockI[] = [], edge: RockI[] = [], plants: PlantI[] = [];
  const cell = mobile ? 3.4 : 2.6;
  const trailDist = (x: number, z: number): { d: number; hw: number } => {
    const s = segs.count ? segs.nearest(x, z, 14) : -1;
    return s >= 0 ? { d: segs.lastDist, hw: segs.halfW[s] } : { d: Infinity, hw: 0 };
  };
  const speciesWeights: Record<PlantSpecies, number> = { saguaro: 0.17, brittlebush: 0.38, creosote: 0.32, paloverde: 0.13 };
  for (let gx = SX - R; gx <= SX + R; gx += cell) {
    for (let gz = SZ - R; gz <= SZ + R; gz += cell) {
      const x = gx + (rand() - 0.5) * cell, z = gz + (rand() - 0.5) * cell;
      const r1 = rand(), r2 = rand(), r3 = rand(), r4 = rand(), r5 = rand(), r6 = rand();
      if (!isButte(x, z) || ctx.blocked(x, z, 1.2) || nearA(x, z, 0) || nearPad(x, z, 0)) continue;
      const h = surf(x, z);
      const ddx = (surf(x + 1.5, z) - surf(x - 1.5, z)) / 3, ddz = (surf(x, z + 1.5) - surf(x, z - 1.5)) / 3;
      const slope = Math.hypot(ddx, ddz);
      const slopeT = Math.min(1, slope / 0.9);
      const td = trailDist(x, z);
      let bigRock = false;
      if (r1 < 0.07 + 0.3 * slopeT) {
        const size = 0.22 + Math.pow(r2, 3) * (1.3 + slopeT * 1.0);
        if (td.d > td.hw + size * 0.9 + 0.15) {
          const shape = slopeT > 0.6 ? (r3 < 0.5 ? 2 : 3) : (r3 < 0.45 ? 0 : r3 < 0.7 ? 1 : r3 < 0.85 ? 3 : 2);
          rocks.push({ x, y: h - size * 0.12, z, shape, sx: size * (0.85 + r4 * 0.3), sy: size * (0.8 + r5 * 0.35), sz: size, yaw: r6 * Math.PI * 2, tilt: (r4 - 0.5) * 0.4, tone: r5 });
          bigRock = size > 0.6;
        }
      }
      if (r3 < 0.14 + 0.12 * slopeT) {
        // pebble cluster
        const k = 1 + Math.floor(r4 * 2.5);
        for (let i = 0; i < k; i++) {
          const a = rand() * Math.PI * 2, rr = 0.3 + rand() * 0.9;
          const px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr, size = 0.1 + rand() * 0.18;
          const pd = trailDist(px, pz);
          if (pd.d < pd.hw + 0.25 || !isButte(px, pz)) continue;
          rocks.push({ x: px, y: surf(px, pz) - size * 0.1, z: pz, shape: rand() < 0.5 ? 1 : 3, sx: size, sy: size * 0.8, sz: size * 0.9, yaw: rand() * 6.28, tilt: 0, tone: rand() });
        }
      }
      // plants: fewer on cliffs, thinned next to the trail (trampled edges), none on it
      if (bigRock) continue;
      const cliff = slope > 1.4 ? 0.25 : 1;
      const clearBase = Math.max(1.6, td.hw + 0.4);
      const trailF = Number.isFinite(td.d) ? Math.min(1, Math.max(0.12, (td.d - clearBase) / 9)) : 1;
      if (r6 * 0.999 < 0.3 * cliff * trailF) {
        // south-facing slopes (descending toward +z) carry more saguaros
        const south = ddz < -0.15 ? 1.6 : 0.8;
        const wsum = speciesWeights.saguaro * south + speciesWeights.brittlebush + speciesWeights.creosote + speciesWeights.paloverde * (slope < 0.6 ? 1.2 : 0.5);
        let pick = rand() * wsum, sp = 0;
        const ws = [speciesWeights.saguaro * south, speciesWeights.brittlebush, speciesWeights.creosote, speciesWeights.paloverde * (slope < 0.6 ? 1.2 : 0.5)];
        for (sp = 0; sp < 3; sp++) { pick -= ws[sp]; if (pick <= 0) break; }
        const name = PLANT_SPECIES[sp];
        const s = name === 'saguaro' ? 0.55 + rand() * 0.8 : 0.7 + rand() * 0.6;
        const px = x + (rand() - 0.5) * 0.6, pz = z + (rand() - 0.5) * 0.6;
        const pd = trailDist(px, pz);
        const radius = PLANT_RADIUS[name] * s;
        if (pd.d < Math.max(1.6, pd.hw + 0.35 + radius * 0.7) || nearA(px, pz, 0) || nearPad(px, pz, radius)) continue;
        let v = 0;
        if (name === 'saguaro') v = s < 0.75 ? 0 : Math.min(3, Math.floor(rand() * 4 * (s - 0.5)));
        else if (name === 'brittlebush') v = rand() < 0.18 ? 1 : 0; // December: a few early flowers
        plants.push({ x: px, y: surf(px, pz) - 0.05, z: pz, sp, v, s, yaw: rand() * Math.PI * 2, tone: rand() });
      }
    }
  }
  // rock border around the A and edge stones along the trail ribbon
  for (let t = 0; t < 1; t += 1 / 46) {
    const per = t * 4;
    const side = Math.floor(per), f = per - side;
    const hx = 11.5, hz0 = -14.5, hz1 = 13.5;
    const x = AX + (side === 0 ? -hx + f * 2 * hx : side === 1 ? hx : side === 2 ? hx - f * 2 * hx : -hx);
    const z = AZ + (side === 0 ? hz0 : side === 1 ? hz0 + f * (hz1 - hz0) : side === 2 ? hz1 : hz1 - f * (hz1 - hz0));
    if (!inBounds(x, z) || segs.insideRibbon(x, z, -0.4)) continue;
    const size = 0.3 + rand() * 0.35;
    rocks.push({ x, y: surf(x, z) - 0.06, z, shape: rand() < 0.6 ? 0 : 2, sx: size * 1.1, sy: size * 0.75, sz: size, yaw: rand() * 6.28, tilt: 0, tone: 0.8 + rand() * 0.2 });
  }
  const nrm2 = [0, 0];
  for (const w of ways) {
    if (w.rec.kind === 'steps') continue;
    const pts = densify(w.pts, 1.0);
    let acc = rand() * 1.5;
    for (let i = 1; i < pts.length; i++) {
      acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (acc < 1.4) continue;
      acc = rand() * 0.9;
      rightNormal(pts, i, nrm2);
      for (const s of [-1, 1]) {
        if (rand() < 0.3) continue;
        const size = 0.12 + rand() * 0.16;
        const off = w.halfW + 0.1 + size * 0.35;
        const x = pts[i][0] + nrm2[0] * s * off, z = pts[i][1] + nrm2[1] * s * off;
        if (!inBounds(x, z) || segs.insideRibbon(x, z, -0.05) || nearPad(x, z, -1)) continue;
        edge.push({ x, y: surf(x, z) - size * 0.1, z, shape: rand() < 0.6 ? 1 : 0, sx: size * 1.2, sy: size * 0.65, sz: size, yaw: Math.atan2(nrm2[0], nrm2[1]) + (rand() - 0.5) * 0.8, tilt: 0, tone: rand() });
      }
    }
  }
  const shuffleCap = <T,>(arr: T[], cap: number): T[] => {
    if (arr.length <= cap) return arr;
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
    return arr.slice(0, cap);
  };
  const rockList = shuffleCap(rocks, mobile ? 1300 : 2600).concat(shuffleCap(edge, mobile ? 600 : 1300));
  const plantList = shuffleCap(plants, mobile ? 700 : 1400);

  const scratchM = new THREE.Matrix4(), scratchQ = new THREE.Quaternion(), scratchE = new THREE.Euler(), scratchP = new THREE.Vector3(), scratchS = new THREE.Vector3();
  const tint = new THREE.Color();
  let rockTris = 0, plantTris = 0;
  if (rockList.length) {
    const g = buildRockGeometry();
    const shapeAttr = new THREE.InstancedBufferAttribute(new Float32Array(rockList.length), 1);
    g.setAttribute('iShape', shapeAttr);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.93, metalness: 0, flatShading: true });
    patch(mat, {
      key: 'hike-rocks',
      vertexDecl: 'attribute vec3 aP1;\nattribute vec3 aP2;\nattribute vec3 aP3;\nattribute float iShape;',
      vertexPre: 'if (iShape > 2.5) transformed = aP3; else if (iShape > 1.5) transformed = aP2; else if (iShape > 0.5) transformed = aP1;',
      diffuse: /* glsl */ `
      {
        // desert varnish and pale lichen-free faces on andesite
        float v = asuFbm(vWPos.xz * 1.9 + vWPos.y * 1.3);
        diffuseColor.rgb *= 0.8 + v * 0.34 * uDetail;
      }`,
    });
    const im = new THREE.InstancedMesh(g, mat, rockList.length);
    im.name = 'hike:rocks';
    const dark = C.andesite(), light = C.andesiteLight();
    rockList.forEach((r, i) => {
      scratchM.compose(scratchP.set(r.x, r.y, r.z), scratchQ.setFromEuler(scratchE.set(r.tilt, r.yaw, r.tilt * 0.5, 'YXZ')), scratchS.set(r.sx, r.sy, r.sz));
      im.setMatrixAt(i, scratchM);
      im.setColorAt(i, tint.copy(dark).lerp(light, r.tone * 0.7));
      shapeAttr.setX(i, r.shape);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = false; im.receiveShadow = true;
    root.add(im);
    disposables.push(g, mat);
    rockTris = (g.attributes.position.count / 3) * rockList.length;
  }
  if (plantList.length) {
    const g = buildPlantGeometry();
    const shapeAttr = new THREE.InstancedBufferAttribute(new Float32Array(plantList.length), 1);
    const varAttr = new THREE.InstancedBufferAttribute(new Float32Array(plantList.length), 1);
    g.setAttribute('iShape', shapeAttr);
    g.setAttribute('iVar', varAttr);
    const partCols: THREE.Vector3[] = new Array(PLANT_PART_COUNT);
    const v3 = (c: THREE.Color) => new THREE.Vector3(c.r, c.g, c.b);
    const sag = col(EXTENDED.SAGUARO);
    partCols[PLANT_PART.SAGUARO] = v3(sag);
    partCols[PLANT_PART.ARM1] = partCols[PLANT_PART.ARM2] = partCols[PLANT_PART.ARM3] = v3(sag.clone().multiplyScalar(0.95));
    partCols[PLANT_PART.BRITTLE_LEAF] = v3(col(EXTENDED.PALO_VERDE_LEAF, PALETTE.CONCRETE_WALK, 0.5));
    partCols[PLANT_PART.BRITTLE_FLOWER] = v3(col(PALETTE.ASU_GOLD));
    partCols[PLANT_PART.CREOSOTE_STEM] = v3(col(PALETTE.ARCADE_SHADOW, PALETTE.PALM_TRUNK, 0.5));
    partCols[PLANT_PART.CREOSOTE_LEAF] = v3(col(PALETTE.PALM_FROND, EXTENDED.SAGUARO, 0.4, 0.92));
    partCols[PLANT_PART.PV_BARK] = v3(col(EXTENDED.PALO_VERDE_BARK));
    partCols[PLANT_PART.PV_LEAF] = v3(col(EXTENDED.PALO_VERDE_LEAF));
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0, flatShading: true });
    patch(mat, {
      key: 'hike-plants',
      uniforms: { uPlantCol: { value: partCols } },
      vertexDecl: /* glsl */ `
        attribute vec3 aP1; attribute vec3 aP2; attribute vec3 aP3; attribute vec4 aPart;
        attribute float iShape; attribute float iVar;
        uniform float uTime;
        uniform vec3 uPlantCol[${PLANT_PART_COUNT}];
        varying vec3 vPlantCol;`,
      vertexPre: /* glsl */ `
      {
        float part = aPart.x;
        if (iShape > 2.5) { transformed = aP3; part = aPart.w; }
        else if (iShape > 1.5) { transformed = aP2; part = aPart.z; }
        else if (iShape > 0.5) { transformed = aP1; part = aPart.y; }
        if (iShape < 0.5 && part > 0.5 && part < 3.5 && part > iVar + 0.5) transformed = vec3(0.0);
        // light breeze on shrubs and palo verde canopies (saguaros stand still)
        float sway = iShape > 0.5 ? 0.03 : 0.0;
        vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        float hgt = max(transformed.y, 0.0);
        transformed.x += sin(uTime * 1.3 + ip.x * 0.37 + ip.y * 0.21) * sway * hgt;
        transformed.z += cos(uTime * 1.1 + ip.x * 0.29) * sway * 0.6 * hgt;
        int pi = int(clamp(part, 0.0, ${PLANT_PART_COUNT - 1}.0) + 0.5);
        if (pi == ${PLANT_PART.BRITTLE_FLOWER} && iVar < 0.5) pi = ${PLANT_PART.BRITTLE_LEAF};
        vPlantCol = uPlantCol[pi];
      }`,
      fragmentDecl: 'varying vec3 vPlantCol;',
      diffuse: /* glsl */ `
      {
        diffuseColor.rgb *= vPlantCol;
        float n = asuNoise(vWPos.xz * 3.1 + vWPos.y * 4.0);
        diffuseColor.rgb *= 0.88 + n * 0.22 * uDetail;
      }`,
    });
    const im = new THREE.InstancedMesh(g, mat, plantList.length);
    im.name = 'hike:plants';
    plantList.forEach((p, i) => {
      scratchM.compose(scratchP.set(p.x, p.y, p.z), scratchQ.setFromAxisAngle(scratchS.set(0, 1, 0), p.yaw), scratchS.set(p.s, p.s * (0.92 + p.tone * 0.16), p.s));
      im.setMatrixAt(i, scratchM);
      im.setColorAt(i, tint.setRGB(0.86 + p.tone * 0.24, 0.88 + p.tone * 0.2, 0.86 + p.tone * 0.18));
      shapeAttr.setX(i, p.sp);
      varAttr.setX(i, p.v);
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = false; im.receiveShadow = true;
    root.add(im);
    disposables.push(g, mat);
    plantTris = (g.attributes.position.count / 3) * plantList.length;
  }

  // ---- hikers ----
  const hikers: Hiker[] = [];
  const nWalk = routes.length ? (mobile ? 8 : 16) : 0;
  for (let i = 0; i < nWalk; i++) {
    const r = i % routes.length;
    const L = routes[r].line.length;
    hikers.push({
      route: r, d: rand() * L, dir: rand() < 0.55 ? 1 : -1, v: 0.5, base: 0.6 + rand() * 0.4, lane: 0.22 + rand() * 0.3,
      state: HState.Route, timer: 0, freeNext: 0, gx: 0, gz: 0, x: 0, z: 0, yaw: 0, viewYaw: 0, phase: rand() * 6.28, amp: 0,
      pose: POSE_WALK, flags: 0, scale: 0.92 + rand() * 0.16, flashlight: rand() < 0.3, atSummit: false, isStatic: false, sy: 0,
    });
  }
  // photo group at the A (static): photographer, subject posing on the A, a friend with a water bottle
  const aGroup: [number, number, number, number, number][] = [ // dx, dz, yaw, pose, extra y
    [-1.4, 17.0, Math.PI, POSE_PHONE, 0],
    [1.0, 2.9, 0, POSE_V, 1.75],
    [2.6, 17.8, Math.PI * 0.9, POSE_DRINK, 0],
  ];
  const nStatic = Math.min(aGroup.length, mobile ? 2 : 3);
  for (let i = 0; i < nStatic; i++) {
    const [dx, dz, yaw, pose, ey] = aGroup[i];
    const x = AX + dx, z = AZ + dz;
    if (!inBounds(x, z)) continue;
    hikers.push({
      route: -1, d: 0, dir: 1, v: 0, base: 0, lane: 0, state: HState.Pause, timer: Infinity, freeNext: 0, gx: 0, gz: 0,
      x, z, yaw, viewYaw: yaw, phase: rand() * 6.28, amp: 0, pose, flags: 0, scale: 0.93 + rand() * 0.12,
      flashlight: false, atSummit: false, isStatic: true, sy: ey,
    });
  }

  const nH = hikers.length;
  let hikerMesh: THREE.InstancedMesh | null = null;
  let colA: THREE.InstancedBufferAttribute | null = null, colB: THREE.InstancedBufferAttribute | null = null, anim: THREE.InstancedBufferAttribute | null = null;
  const baseFlags = new Uint8Array(nH);
  let hikerTris = 0;
  if (nH) {
    const g = hikerGeometry();
    colA = new THREE.InstancedBufferAttribute(new Float32Array(nH * 4), 4);
    colB = new THREE.InstancedBufferAttribute(new Float32Array(nH * 4), 4);
    anim = new THREE.InstancedBufferAttribute(new Float32Array(nH * 4), 4);
    colB.setUsage(THREE.DynamicDrawUsage); anim.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iColA', colA); g.setAttribute('iColB', colB); g.setAttribute('iAnim', anim);
    const v3 = (c: THREE.Color) => new THREE.Vector3(c.r, c.g, c.b);
    const skins = [col(PALETTE.ADOBE_STUCCO, PALETTE.GAMMAGE_ROSE, 0.35), col(PALETTE.SANDSTONE_BASE, PALETTE.PALM_WALK_PAVER, 0.6), col(PALETTE.PALM_TRUNK, PALETTE.PALM_WALK_PAVER, 0.3), col(PALETTE.ARCADE_SHADOW, EXTENDED.SPARKY_DARK, 0.3)].map(v3);
    const hats = [col(EXTENDED.SPARKY_DARK, PALETTE.PALM_TRUNK, 0.3), col(PALETTE.ASU_MAROON), col(PALETTE.ASU_GOLD), col(PALETTE.DESERT_GRAVEL, EXTENDED.WHITE_TRIM, 0.5)].map(v3);
    const gear = [col(EXTENDED.WATER), col(EXTENDED.WHITE_TRIM), col(EXTENDED.SPARKY_DARK), col(EXTENDED.WHITE_TRIM, EXTENDED.LAMP_GLOW, 0.3)].map(v3);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, flatShading: true });
    patch(mat, {
      key: 'hike-hikers',
      uniforms: { uSkin: { value: skins }, uHat: { value: hats }, uGear: { value: gear } },
      vertexDecl: HIKER_VERT_DECL,
      vertexPre: HIKER_VERT_PRE,
      fragmentDecl: 'varying vec3 vHikerCol;\nvarying float vGlow;',
      diffuse: 'diffuseColor.rgb = vHikerCol;',
      emissive: 'totalEmissiveRadiance += vHikerCol * vGlow * uNight;',
    });
    hikerMesh = new THREE.InstancedMesh(g, mat, nH);
    hikerMesh.name = 'hike:hikers';
    hikerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const shirts = [PALETTE.ASU_MAROON, PALETTE.ASU_GOLD, EXTENDED.WHITE_TRIM, EXTENDED.SPARKY_DARK, EXTENDED.GLASS, EXTENDED.PALO_VERDE_LEAF, PALETTE.TERRACOTTA_BRICK, PALETTE.CONCRETE_WALK, PALETTE.GAMMAGE_ROSE, EXTENDED.WATER, PALETTE.ASU_MAROON, PALETTE.ASU_GOLD];
    const pants = [EXTENDED.SPARKY_DARK, EXTENDED.GLASS_DARK, PALETTE.ARCADE_SHADOW, PALETTE.DESERT_GRAVEL, EXTENDED.ASPHALT, PALETTE.ASU_MAROON];
    const c = new THREE.Color();
    for (let i = 0; i < nH; i++) {
      c.set(shirts[Math.floor(rand() * shirts.length)]);
      const hat = rand() < 0.62 ? 1 + Math.floor(rand() * 3) : 0;
      colA.setXYZW(i, c.r, c.g, c.b, hat);
      c.set(pants[Math.floor(rand() * pants.length)]);
      const f = (rand() < 0.7 ? F_BOTTLE : 0) | (rand() < 0.3 ? F_PACK : 0) | (rand() < 0.5 ? F_SHORTS : 0);
      baseFlags[i] = f;
      colB.setXYZW(i, c.r, c.g, c.b, f);
      anim.setXYZW(i, 0, 0, 0, Math.floor(rand() * 4));
      if (hikers[i].pose === POSE_DRINK) baseFlags[i] |= F_BOTTLE;
    }
    // bounds: every route point plus the A group
    let maxR = 30;
    const cx = SX, cz = SZ;
    for (const r of routes) for (const p of r.line.pts) maxR = Math.max(maxR, Math.hypot(p[0] - cx, p[1] - cz));
    for (const h of hikers) if (h.isStatic) maxR = Math.max(maxR, Math.hypot(h.x - cx, h.z - cz));
    hikerMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, surf(cx, cz) - 20, cz), maxR + 30);
    hikerMesh.castShadow = false; hikerMesh.receiveShadow = false;
    root.add(hikerMesh);
    disposables.push(g, mat);
    hikerTris = (g.attributes.position.count / 3) * nH;
  }

  // ---- per-frame ----
  const samp = [0, 0, 0, 0];
  const mm = new THREE.Matrix4(), sc = new THREE.Vector3();
  const lookOut = (x: number, z: number): number => {
    const gx = surf(x + 2, z) - surf(x - 2, z), gz = surf(x, z + 2) - surf(x, z - 2);
    return Math.abs(gx) + Math.abs(gz) < 1e-3 ? rand() * 6.28 : Math.atan2(-gx, -gz);
  };
  const startPause = (h: Hiker, t: number, view: number, pose: number) => {
    h.state = HState.Pause; h.timer = t; h.viewYaw = view; h.pose = pose;
  };
  let lastNightOn = false;

  function stepHiker(h: Hiker, idx: number, dt: number, night: number): void {
    if (h.isStatic) return;
    const route = routes[h.route];
    let moving = false;
    if (h.state === HState.Pause) {
      h.timer -= dt;
      if (h.timer <= 0) {
        h.pose = POSE_WALK;
        if (h.atSummit) { h.state = HState.Free; h.freeNext = 1; route.line.sample(route.line.length, samp); h.gx = samp[0]; h.gz = samp[1]; }
        else h.state = HState.Route;
      }
    } else if (h.state === HState.Free) {
      const dx = h.gx - h.x, dz = h.gz - h.z, dist = Math.hypot(dx, dz);
      h.v += Math.max(-1.5 * dt, Math.min(0.8 * dt, 0.6 - h.v));
      const step = Math.min(dist, h.v * dt);
      if (dist > 1e-3) { h.x += (dx / dist) * step; h.z += (dz / dist) * step; h.viewYaw = Math.atan2(dx, dz); }
      moving = true;
      if (dist < 0.15) {
        if (h.freeNext === 0) startPause(h, 15 + rand() * 55, lookOut(h.x, h.z), night > 0.35 ? (rand() < 0.7 ? POSE_PHONE : POSE_WALK) : (rand() < 0.45 ? POSE_PHONE : POSE_WALK));
        else { h.state = HState.Route; h.atSummit = false; h.dir = -1; h.d = route.line.length - 0.01; }
      }
    } else {
      const L = route.line.length;
      const gi = Math.max(0, Math.min(route.grade.length - 1, Math.round(h.d)));
      const up = route.grade[gi] * h.dir;
      const seg = route.line.segmentAt(h.d);
      const onSteps = route.segSteps[Math.min(seg, route.segSteps.length - 1)] === 1;
      let target = h.base * (up > 0 ? 1 - 1.1 * Math.min(up, 0.5) : 1 - 0.5 * Math.min(-up, 0.5)) * (onSteps ? 0.85 : 1);
      target = Math.max(0.3, target);
      h.v += Math.max(-1.5 * dt, Math.min(0.8 * dt, target - h.v));
      const prev = h.d;
      h.d += h.dir * h.v * dt;
      moving = true;
      // pause at switchback corners to take in the view
      const cs = route.corners;
      for (let k = 0; k < cs.length; k++) {
        const c = cs[k];
        if ((h.dir > 0 && prev < c && h.d >= c) || (h.dir < 0 && prev > c && h.d <= c)) {
          if (rand() < 0.22) { route.line.sample(c, samp); startPause(h, 4 + rand() * 8, lookOut(samp[0], samp[1]), night < 0.35 && rand() < 0.35 ? POSE_PHONE : POSE_WALK); }
          break;
        }
      }
      if (h.d >= L) {
        h.d = L;
        if (pad.on && rand() < 0.8) {
          const a = rand() * Math.PI * 2, rr = 0.8 + rand() * (pad.r - 1.3);
          h.gx = pad.x + Math.cos(a) * rr; h.gz = pad.z + Math.sin(a) * rr;
          h.state = HState.Free; h.freeNext = 0; h.atSummit = true;
        } else { h.dir = -1; startPause(h, 6 + rand() * 20, lookOut(h.x, h.z), POSE_WALK); }
      } else if (h.d <= 0) {
        h.d = 0; h.dir = 1;
        startPause(h, 4 + rand() * 12, h.yaw + Math.PI, baseFlags[idx] & F_BOTTLE ? POSE_DRINK : POSE_WALK);
      }
    }
    if (h.state === HState.Route || (h.state === HState.Pause && !h.atSummit)) {
      route.line.sample(h.d, samp);
      const rx = -samp[3] * h.dir, rz = samp[2] * h.dir; // right of travel
      const tx = samp[0] + rx * h.lane, tz = samp[1] + rz * h.lane;
      if (h.state === HState.Route) { h.x = tx; h.z = tz; h.viewYaw = Math.atan2(samp[2] * h.dir, samp[3] * h.dir); }
      else { h.x += (tx - h.x) * Math.min(1, dt * 4); h.z += (tz - h.z) * Math.min(1, dt * 4); }
    }
    if (!moving) h.v = Math.max(0, h.v - 2 * dt);
    const dy = wrapAngle(h.viewYaw - h.yaw);
    h.yaw = wrapAngle(h.yaw + Math.max(-4 * dt, Math.min(4 * dt, dy)));
    const ampT = moving ? Math.min(0.55, h.v * 0.62) : 0;
    h.amp += (ampT - h.amp) * Math.min(1, dt * 5);
    h.phase += (h.v / 0.7) * Math.PI * dt;
  }

  function writeHiker(i: number, h: Hiker, night: number): boolean {
    let y = surf(h.x, h.z) + h.sy;
    if (h.state === HState.Route && h.route >= 0) {
      const r = routes[h.route];
      if (r.segSteps[Math.min(r.line.segmentAt(h.d), r.segSteps.length - 1)] === 1) y += 0.06;
    }
    mm.makeRotationY(h.yaw);
    mm.scale(sc.set(h.scale, h.scale, h.scale));
    mm.setPosition(h.x, y, h.z);
    hikerMesh!.setMatrixAt(i, mm);
    const phoneUp = h.pose === POSE_PHONE;
    let f = baseFlags[i];
    if (phoneUp) f |= F_PHONE;
    if (night > 0.35 && (phoneUp || (h.flashlight && h.state !== HState.Pause))) f |= F_PHONE | F_LIGHT;
    anim!.setXYZ(i, h.phase, h.amp, h.pose);
    if (colB!.getW(i) !== f) { colB!.setW(i, f); return true; }
    return false;
  }

  if (hikerMesh) {
    hikers.forEach((h) => {
      if (!h.isStatic) {
        const r = routes[h.route];
        r.line.sample(h.d, samp);
        h.x = samp[0]; h.z = samp[1]; h.yaw = h.viewYaw = Math.atan2(samp[2] * h.dir, samp[3] * h.dir);
      }
    });
    hikers.forEach((h, i) => writeHiker(i, h, 0));
    hikerMesh.instanceMatrix.needsUpdate = true;
    colB!.needsUpdate = true; anim!.needsUpdate = true;
  }

  // ---- onTrail ----
  const res: TrailInfo = { on: false, grade: 0, steps: false };
  function onTrail(x: number, z: number): TrailInfo {
    res.on = false; res.grade = 0; res.steps = false;
    if (!hasTrails) return res;
    if (pad.on && Math.hypot(x - pad.x, z - pad.z) <= pad.r) {
      res.on = true;
      res.grade = Math.hypot(surf(x + 1, z) - surf(x - 1, z), surf(x, z + 1) - surf(x, z - 1)) / 2;
      return res;
    }
    const s = segs.nearest(x, z, 4);
    if (s < 0 || segs.lastDist > segs.halfW[s] + 0.2) return res;
    res.on = true;
    if (segs.steps[s]) { res.steps = true; res.grade = segs.stairGrade[s]; return res; }
    const dx = segs.bx[s] - segs.ax[s], dz = segs.bz[s] - segs.az[s];
    const l = Math.hypot(dx, dz) || 1;
    const tx = dx / l, tz = dz / l;
    res.grade = Math.abs(surf(x + tx * 1.5, z + tz * 1.5) - surf(x - tx * 1.5, z - tz * 1.5)) / 3;
    return res;
  }

  function update(f: LifeFrame): void {
    if (!hikerMesh) return;
    const dt = Math.min(0.1, Math.max(0, f.dt));
    const night = f.night;
    const nightOn = night > 0.35;
    let flagsDirty = nightOn !== lastNightOn;
    lastNightOn = nightOn;
    for (let i = 0; i < nH; i++) {
      const h = hikers[i];
      stepHiker(h, i, dt, night);
      if (writeHiker(i, h, night)) flagsDirty = true;
    }
    hikerMesh.instanceMatrix.needsUpdate = true;
    anim!.needsUpdate = true;
    if (flagsDirty) colB!.needsUpdate = true;
  }

  // the stats line helps the integrator check budgets
  root.userData.hikeStats = {
    trails: ways.length, routes: routes.length, stairs: stairs.length, rocks: rockList.length, plants: plantList.length, hikers: nH,
    triangles: Math.round(rockTris + plantTris + hikerTris + stairs.length * 12),
  };

  return {
    name: 'hike',
    root,
    update,
    onTrail,
    dispose() {
      root.removeFromParent();
      for (const d of disposables) d.dispose();
    },
  };
}
