import * as THREE from 'three';
import { PALETTE } from '../config/styleGuide';
import { rng } from '../world/geom';
import {
  BIKE_COLORS, LIFE_COLORS, LowPolyBuilder, ROAD_KINDS, bikeGeometry, createLifeMaterial, makeInstanced, scooterGeometry, writeColor,
} from './micromobility';
import type { LifeContext, LifeData, LifeFrame, LifeSystem } from './types';

/**
 * Parked street props placed once at build time from the baked data:
 *  - Bird scooters in corrals (Tempe SATV rules: at most 12 per corral, groups about 150 ft apart)
 *  - bike racks (inverted-U staples) with parked bikes at amenity=bicycle_parking, plus a deterministic
 *    scatter beside large buildings when the data has few racks
 *  - benches (amenity=bench and along Palm Walk / pedestrian malls) and trash bins
 *  - parked cars in rows around amenity=parking centroids
 * Draw calls: scooters, bikes, cars (sedan, SUV) as InstancedMesh, and one merged static mesh for benches,
 * bins, rack staples and corral paint: at most 5. Instanced props are repacked to a radius around the focus
 * twice a second and shrink to nothing near that radius, so nothing pops.
 */

export const CORRAL_MAX = 12;
/** Tempe SATV v6: each operator may stage at most 4 per corral (Bird is the only operator modelled). */
export const CORRAL_PER_OPERATOR = 4;
const CORRAL_SPACING = 46; // 150 ft between groups
export const CAR_COLORS = ['#F2F2EE', '#F2F2EE', '#1C1D20', '#1C1D20', '#A7AAAD', '#A7AAAD', '#5F6367', '#26395E', '#9A1F24', PALETTE.ASU_MAROON, '#C8B99A', '#3E4A3D'];

export interface CorralPlan { x: number; z: number; yaw: number; count: number; len: number }
export interface ItemPlan { x: number; z: number; yaw: number; roll: number; color: string }
export interface RackPlan { x: number; z: number; yaw: number; staples: number; fromData: boolean }
export interface CarPlan { x: number; z: number; yaw: number; suv: boolean; color: string; hash: number }
export interface PropPlan {
  corrals: CorralPlan[];
  scooters: (ItemPlan & { corral: number })[];
  racks: RackPlan[];
  bikes: ItemPlan[];
  benches: { x: number; z: number; yaw: number }[];
  bins: { x: number; z: number }[];
  cars: CarPlan[];
}

export interface PropsOptions { seed?: number }

// ---------------------------------------------------------------------------------------------
// Spatial helpers (build time only)
// ---------------------------------------------------------------------------------------------

/** Uniform grid over path segments: clearance to the nearest path edge and the closest centreline point. */
export class SegGrid {
  private cells = new Map<number, number[]>();
  private ax: number[] = [];
  private az: number[] = [];
  private bx: number[] = [];
  private bz: number[] = [];
  private hw: number[] = [];
  readonly kind: string[] = [];
  constructor(paths: LifeContext['paths'], private cell = 24) {
    for (const p of paths) {
      for (let i = 0; i + 1 < p.pts.length; i++) {
        const [ax, az] = p.pts[i], [bx, bz] = p.pts[i + 1];
        const id = this.ax.length;
        this.ax.push(ax); this.az.push(az); this.bx.push(bx); this.bz.push(bz); this.hw.push(p.width / 2); this.kind.push(p.kind);
        const pad = p.width / 2;
        const x0 = Math.floor((Math.min(ax, bx) - pad) / cell), x1 = Math.floor((Math.max(ax, bx) + pad) / cell);
        const z0 = Math.floor((Math.min(az, bz) - pad) / cell), z1 = Math.floor((Math.max(az, bz) + pad) / cell);
        if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4000) continue;
        for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
          const k = this.key(ix, iz);
          let l = this.cells.get(k);
          if (!l) { l = []; this.cells.set(k, l); }
          l.push(id);
        }
      }
    }
  }
  private key(ix: number, iz: number): number { return (ix + 32768) * 65536 + (iz + 32768); }
  /** Nearest segment (optionally filtered by kind) within about one cell. clear = distance to its edge. */
  nearest(x: number, z: number, filter?: (kind: string) => boolean): { clear: number; cx: number; cz: number; tx: number; tz: number; hw: number; kind: string } | null {
    const ix = Math.floor(x / this.cell), iz = Math.floor(z / this.cell);
    let best = -1, bestClear = Infinity, bcx = 0, bcz = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const l = this.cells.get(this.key(ix + dx, iz + dz));
      if (!l) continue;
      for (const i of l) {
        if (filter && !filter(this.kind[i])) continue;
        const sx = this.bx[i] - this.ax[i], sz = this.bz[i] - this.az[i];
        const l2 = sx * sx + sz * sz;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - this.ax[i]) * sx + (z - this.az[i]) * sz) / l2)) : 0;
        const cx = this.ax[i] + sx * t, cz = this.az[i] + sz * t;
        const c = Math.hypot(x - cx, z - cz) - this.hw[i];
        if (c < bestClear) { bestClear = c; best = i; bcx = cx; bcz = cz; }
      }
    }
    if (best < 0) return null;
    const sx = this.bx[best] - this.ax[best], sz = this.bz[best] - this.az[best];
    const l = Math.hypot(sx, sz) || 1;
    return { clear: bestClear, cx: bcx, cz: bcz, tx: sx / l, tz: sz / l, hw: this.hw[best], kind: this.kind[best] };
  }
  clearance(x: number, z: number): number { return this.nearest(x, z)?.clear ?? Infinity; }
}

/** Placed circles, so props never stack on each other. */
class OccGrid {
  private cells = new Map<number, number[]>();
  constructor(private cell = 6) {}
  private key(ix: number, iz: number): number { return (ix + 32768) * 65536 + (iz + 32768); }
  free(x: number, z: number, r: number): boolean {
    const span = Math.ceil(r / this.cell) + 1;
    const ix = Math.floor(x / this.cell), iz = Math.floor(z / this.cell);
    for (let dx = -span; dx <= span; dx++) for (let dz = -span; dz <= span; dz++) {
      const l = this.cells.get(this.key(ix + dx, iz + dz));
      if (!l) continue;
      for (let i = 0; i < l.length; i += 3) if (Math.hypot(l[i] - x, l[i + 1] - z) < r + l[i + 2]) return false;
    }
    return true;
  }
  add(x: number, z: number, r: number): void {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    let l = this.cells.get(k);
    if (!l) { l = []; this.cells.set(k, l); }
    l.push(x, z, r);
  }
}

const FOOD = new Set(['restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream']);
const WALK = new Set(['footway', 'pedestrian', 'path', 'palmwalk']);

/** Yaw that turns local +X onto world direction (tx, tz). */
const yawAlong = (tx: number, tz: number) => Math.atan2(-tz, tx);
/** Yaw that turns local +Z onto world direction (fx, fz). */
const yawFacing = (fx: number, fz: number) => Math.atan2(fx, fz);
/** Local (lx, lz) rotated by yaw about Y. */
function rot(yaw: number, lx: number, lz: number): [number, number] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [lx * c + lz * s, -lx * s + lz * c];
}

// ---------------------------------------------------------------------------------------------
// Planning (pure: no THREE objects; unit tested)
// ---------------------------------------------------------------------------------------------

export function planProps(ctx: LifeContext, data: LifeData, opts: PropsOptions = {}): PropPlan {
  const rand = rng((opts.seed ?? 7341) >>> 0);
  const grid = new SegGrid(ctx.paths);
  const occ = new OccGrid();
  const b = ctx.bounds;
  const inside = (x: number, z: number, m: number) => x > b.minX + m && x < b.maxX - m && z > b.minZ + m && z < b.maxZ - m;
  const plan: PropPlan = { corrals: [], scooters: [], racks: [], bikes: [], benches: [], bins: [], cars: [] };
  const mobile = ctx.isMobile;
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rand() * a.length) % a.length];

  /** Push a point off any path until it clears the path edge by margin. */
  const nudge = (x: number, z: number, margin: number): [number, number] | null => {
    for (let it = 0; it < 5; it++) {
      const n = grid.nearest(x, z);
      if (!n || n.clear >= margin) return [x, z];
      let vx = x - n.cx, vz = z - n.cz;
      let l = Math.hypot(vx, vz);
      if (l < 1e-3) { vx = -n.tz; vz = n.tx; l = 1; }
      const push = margin - n.clear + 0.05;
      x += (vx / l) * push; z += (vz / l) * push;
    }
    const n = grid.nearest(x, z);
    return !n || n.clear >= margin * 0.9 ? [x, z] : null;
  };
  const ok = (x: number, z: number, r: number) => inside(x, z, 3) && !ctx.blocked(x, z, r);

  // ---- benches
  const addBench = (x: number, z: number, yaw: number): boolean => {
    if (!ok(x, z, 0.9) || !occ.free(x, z, 1.0)) return false;
    occ.add(x, z, 1.0);
    plan.benches.push({ x, z, yaw });
    return true;
  };
  for (const a of data.amenities) {
    if (a.kind !== 'bench') continue;
    const p = nudge(a.x, a.z, 0.45);
    if (!p) continue;
    const n = grid.nearest(p[0], p[1], (k) => WALK.has(k));
    const yaw = n ? yawFacing(n.cx - p[0], n.cz - p[1]) : rand() * Math.PI * 2;
    addBench(p[0], p[1], yaw);
  }
  for (const p of ctx.paths) {
    const palm = p.kind === 'palmwalk' || /palm walk/i.test(p.name ?? '');
    const mall = p.kind === 'pedestrian';
    if (!palm && !mall) continue;
    const spacing = palm ? 18 : 36;
    let carry = palm ? 9 : 14;
    for (let i = 0; i + 1 < p.pts.length; i++) {
      const [ax, az] = p.pts[i], [bx, bz] = p.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-3) continue;
      const tx = (bx - ax) / len, tz = (bz - az) / len;
      let d = carry;
      for (; d < len; d += spacing) {
        const cx = ax + tx * d, cz = az + tz * d;
        for (const side of palm ? [1, -1] : [d % (spacing * 2) < spacing ? 1 : -1]) {
          // Palm Walk benches stand just off the concrete, in front of the palm rows (5 m out)
          const off = palm ? 4.1 : p.width / 2 + 1.0;
          const x = cx - tz * off * side, z = cz + tx * off * side;
          addBench(x, z, yawFacing(cx - x, cz - z));
        }
      }
      carry = d - len;
    }
  }

  // ---- bins: next to every other bench, at food places, explicit waste baskets
  const addBin = (x: number, z: number) => {
    if (!ok(x, z, 0.4) || !occ.free(x, z, 0.45)) return;
    occ.add(x, z, 0.4);
    plan.bins.push({ x, z });
  };
  plan.benches.forEach((bn, i) => {
    if (i % 2) return;
    const [ox, oz] = rot(bn.yaw, 1.3, 0);
    addBin(bn.x + ox, bn.z + oz);
  });
  for (const a of data.amenities) {
    if (a.kind === 'waste_basket') { const p = nudge(a.x, a.z, 0.3); if (p) addBin(p[0], p[1]); continue; }
    if (!FOOD.has(a.kind)) continue;
    const n = grid.nearest(a.x, a.z, (k) => WALK.has(k));
    if (!n) continue;
    let vx = a.x - n.cx, vz = a.z - n.cz;
    const l = Math.hypot(vx, vz);
    if (l < 1e-3) { vx = -n.tz; vz = n.tx; } else { vx /= l; vz /= l; }
    addBin(n.cx + vx * (n.hw + 0.6), n.cz + vz * (n.hw + 0.6));
  }

  // ---- bike racks
  const addRack = (x: number, z: number, yaw: number, fromData: boolean): boolean => {
    const staples = 3 + Math.floor(rand() * 4);
    const half = (staples * 0.95) / 2 + 0.3;
    const [ex, ez] = rot(yaw, half, 0);
    if (!ok(x, z, 1.0) || !ok(x + ex, z + ez, 0.8) || !ok(x - ex, z - ez, 0.8)) return false;
    if (!occ.free(x, z, half + 0.6)) return false;
    occ.add(x, z, half + 0.4);
    plan.racks.push({ x, z, yaw, staples, fromData });
    const fill = 0.3 + rand() * 0.5;
    for (let s = 0; s < staples; s++) {
      const lx = (s - (staples - 1) / 2) * 0.95;
      for (const side of [-0.24, 0.24]) {
        if (rand() > fill) continue;
        const [px, pz] = rot(yaw, lx + side, (rand() - 0.5) * 0.1);
        plan.bikes.push({ x: x + px, z: z + pz, yaw: yaw + (rand() < 0.5 ? 0 : Math.PI) + (rand() - 0.5) * 0.06, roll: 0, color: pick(BIKE_COLORS) });
      }
    }
    return true;
  };
  for (const a of data.amenities) {
    if (a.kind !== 'bicycle_parking') continue;
    const p = nudge(a.x, a.z, 1.1);
    if (!p) continue;
    const n = grid.nearest(p[0], p[1]);
    addRack(p[0], p[1], n ? yawAlong(n.tx, n.tz) : 0, true);
  }
  const minRacks = mobile ? 12 : 20;
  if (plan.racks.length < minRacks) {
    // few racks in the data: scatter beside large buildings along footways (deterministic)
    const cands: [number, number, number][] = [];
    for (const p of ctx.paths) {
      if (p.kind !== 'footway' && p.kind !== 'pedestrian') continue;
      for (let i = 0; i + 1 < p.pts.length; i++) {
        const [ax, az] = p.pts[i], [bx, bz] = p.pts[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 8) continue;
        const tx = (bx - ax) / len, tz = (bz - az) / len;
        for (let d = 4; d < len; d += 25) {
          const cx = ax + tx * d, cz = az + tz * d;
          for (const side of [1, -1]) {
            const off = p.width / 2 + 1.3;
            const x = cx - tz * off * side, z = cz + tx * off * side;
            if (ctx.blocked(x, z, 7) && !ctx.blocked(x, z, 2.2)) cands.push([x, z, yawAlong(tx, tz)]);
          }
        }
      }
    }
    for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = cands[i]; cands[i] = cands[j]; cands[j] = t; }
    const spread = new OccGrid(20);
    for (const r of plan.racks) spread.add(r.x, r.z, 35);
    const cap = mobile ? 24 : 40;
    for (const [x, z, yaw] of cands) {
      if (plan.racks.length >= cap) break;
      if (!spread.free(x, z, 35)) continue;
      if (addRack(x, z, yaw, false)) spread.add(x, z, 35);
    }
  }
  for (let i = 0; i < plan.racks.length; i += 2) {
    const r = plan.racks[i];
    const [ox, oz] = rot(r.yaw, 0, 1.6);
    addBin(r.x + ox, r.z + oz);
  }

  // ---- scooter corrals
  const corralSpread = new OccGrid(24);
  const maxCorrals = mobile ? 22 : 45;
  const addCorral = (x: number, z: number, yaw: number): boolean => {
    if (plan.corrals.length >= maxCorrals) return false;
    if (!corralSpread.free(x, z, CORRAL_SPACING / 2)) return false;
    const count = Math.min(CORRAL_MAX, 2 + Math.floor(rand() * 11));
    const len = Math.max(2.2, count * 0.5 + 0.6);
    const [ex, ez] = rot(yaw, len / 2, 0);
    if (!ok(x, z, 1.0) || !ok(x + ex, z + ez, 0.9) || !ok(x - ex, z - ez, 0.9)) return false;
    if (grid.clearance(x + ex, z + ez) < 0.7 || grid.clearance(x - ex, z - ez) < 0.7 || grid.clearance(x, z) < 0.7) return false;
    if (!occ.free(x, z, len / 2 + 0.3)) return false;
    occ.add(x, z, len / 2 + 0.2);
    corralSpread.add(x, z, CORRAL_SPACING / 2);
    const ci = plan.corrals.length;
    plan.corrals.push({ x, z, yaw, count, len });
    for (let k = 0; k < count; k++) {
      const lx = (k - (count - 1) / 2) * 0.5 + (rand() - 0.5) * 0.06;
      const [px, pz] = rot(yaw, lx, (rand() - 0.5) * 0.12);
      const toppled = rand() < 0.03;
      plan.scooters.push({
        x: x + px, z: z + pz, corral: ci,
        yaw: yaw + (rand() < 0.8 ? 0 : Math.PI) + (rand() - 0.5) * 0.25,
        roll: toppled ? -1.42 : -(0.09 + rand() * 0.05),
        color: rand() < 0.55 ? LIFE_COLORS.BIRD_BLACK : LIFE_COLORS.BIRD_ORANGE,
      });
    }
    return true;
  };
  const corralAt = (x: number, z: number) => {
    const p = nudge(x, z, 0.9);
    if (!p) return;
    const n = grid.nearest(p[0], p[1]);
    addCorral(p[0], p[1], n ? yawAlong(n.tx, n.tz) : 0);
  };
  for (const a of data.amenities) if (a.kind === 'kick-scooter_rental' || a.kind === 'bicycle_rental') corralAt(a.x, a.z);
  for (const r of plan.racks) {
    if (rand() < 0.5) continue;
    const [ox, oz] = rot(r.yaw, (r.staples * 0.95) / 2 + 2.6, 0);
    corralAt(r.x + ox, r.z + oz);
  }
  const roadSpots: [number, number][] = [];
  for (const p of ctx.paths) {
    if (!ROAD_KINDS.has(p.kind) || p.kind === 'service') continue;
    for (let i = 0; i + 1 < p.pts.length; i++) {
      const [ax, az] = p.pts[i], [bx, bz] = p.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 10) continue;
      const tx = (bx - ax) / len, tz = (bz - az) / len;
      for (let d = 5 + rand() * 40; d < len - 5; d += 90) {
        const side = rand() < 0.5 ? 1 : -1, off = p.width / 2 + 2.4;
        roadSpots.push([ax + tx * d - tz * off * side, az + tz * d + tx * off * side]);
      }
    }
  }
  for (let i = roadSpots.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = roadSpots[i]; roadSpots[i] = roadSpots[j]; roadSpots[j] = t; }
  for (const [x, z] of roadSpots) {
    if (plan.corrals.length >= maxCorrals) break;
    if (rand() < 0.35) corralAt(x, z);
  }

  // ---- parked cars in rows around parking centroids
  const carOcc = new OccGrid(6);
  const maxCars = mobile ? 300 : 700;
  const R = 26;
  for (const a of data.amenities) {
    if (a.kind !== 'parking' || plan.cars.length >= maxCars) continue;
    if (!inside(a.x, a.z, 10)) continue;
    const s = grid.nearest(a.x, a.z, (k) => k === 'service');
    // a lot with no service drive beside it is a garage or a mapped plaza point: no surface rows there
    if (!s || s.clear > 35) continue;
    const ux = s ? s.tx : 1, uz = s ? s.tz : 0;
    const vx = -uz, vz = ux;
    let perLot = 0;
    for (let m = -2; m <= 2; m++) {
      for (const [voff, face] of [[-2.75, -1], [2.75, 1]] as const) {
        const v = m * 17.4 + voff;
        for (let j = -10; j <= 10; j++) {
          const u = j * 2.75;
          if (u * u + v * v > R * R || perLot >= 70 || plan.cars.length >= maxCars) continue;
          const x = a.x + ux * u + vx * v + (rand() - 0.5) * 0.3, z = a.z + uz * u + vz * v + (rand() - 0.5) * 0.3;
          if (!inside(x, z, 4) || ctx.blocked(x, z, 2.6) || grid.clearance(x, z) < 1.2 || !carOcc.free(x, z, 2.3)) continue;
          // keep cars off walking malls and their edges
          const w = grid.nearest(x, z, (k) => WALK.has(k));
          if (w && w.clear < (w.kind === 'pedestrian' || w.kind === 'palmwalk' ? 7 : 2.5)) continue;
          carOcc.add(x, z, 1.2);
          perLot++;
          plan.cars.push({
            x, z, yaw: yawFacing(vx * face, vz * face) + (rand() - 0.5) * 0.08,
            suv: rand() < 0.4, color: pick(CAR_COLORS), hash: rand(),
          });
        }
      }
    }
  }
  return plan;
}

// ---------------------------------------------------------------------------------------------
// Geometry templates
// ---------------------------------------------------------------------------------------------

function benchGeometry(): THREE.BufferGeometry {
  const C = LIFE_COLORS, slat = PALETTE.ARCADE_SHADOW;
  const b = new LowPolyBuilder();
  b.box(1.8, 0.05, 0.44, 0, 0.45, 0, slat);
  b.box(1.8, 0.34, 0.04, 0, 0.74, -0.22, slat, { rx: -0.2 });
  for (const s of [-1, 1]) {
    b.box(0.06, 0.45, 0.42, 0.82 * s, 0.225, 0, C.DARK_METAL);
    b.box(0.06, 0.5, 0.04, 0.82 * s, 0.68, -0.21, C.DARK_METAL, { rx: -0.2 });
    b.box(0.06, 0.04, 0.4, 0.86 * s, 0.64, 0.0, C.DARK_METAL);
  }
  return b.build();
}

function binGeometry(): THREE.BufferGeometry {
  const C = LIFE_COLORS;
  const b = new LowPolyBuilder();
  b.prism(0.56, 0.92, 0.56, 0, 0.46, 0, C.BIN);
  b.prism(0.62, 0.09, 0.62, 0, 0.965, 0, C.BIN_LID, { taper: 0.85 });
  b.box(0.3, 0.012, 0.3, 0, 1.012, 0, C.TIRE);
  return b.build();
}

function stapleGeometry(): THREE.BufferGeometry {
  const C = LIFE_COLORS;
  const b = new LowPolyBuilder();
  for (const s of [-1, 1]) b.box(0.05, 0.8, 0.05, 0, 0.4, 0.35 * s, C.METAL);
  b.seg([0, 0.8, -0.35], [0, 0.86, -0.27], 0.05, 0.05, C.METAL);
  b.seg([0, 0.8, 0.35], [0, 0.86, 0.27], 0.05, 0.05, C.METAL);
  b.box(0.05, 0.05, 0.56, 0, 0.86, 0, C.METAL);
  return b.build();
}

/** Car body: lower body extruded from a side profile (tint A), glass cabin with a tinted roof, wheels, bumpers, lamps. */
function carGeometry(suv: boolean): THREE.BufferGeometry {
  const C = LIFE_COLORS;
  const b = new LowPolyBuilder();
  const lower: [number, number][] = suv
    ? [[-2.42, 0.38], [2.36, 0.38], [2.42, 0.62], [2.38, 0.96], [1.5, 1.06], [-2.32, 1.08], [-2.42, 0.96], [-2.46, 0.6]]
    : [[-2.32, 0.3], [2.3, 0.3], [2.36, 0.5], [2.3, 0.78], [1.15, 0.92], [-1.95, 0.96], [-2.3, 0.9], [-2.36, 0.55]];
  const cabin: [number, number][] = suv
    ? [[1.5, 1.04], [0.72, 1.68], [-2.15, 1.72], [-2.3, 1.06]]
    : [[1.2, 0.9], [0.35, 1.4], [-1.25, 1.42], [-1.95, 0.94]];
  const bw = suv ? 1.9 : 1.8, cw = suv ? 1.72 : 1.58;
  b.profile(lower, bw, C.BIRD_BLACK, { mask: 1 });
  b.profile(cabin, cw, C.CAR_GLASS, {}, (_nx, ny) => (ny > 0.85 ? { color: C.BIRD_BLACK, mask: 1 } : null));
  const wr = suv ? 0.37 : 0.33, wz = suv ? 1.5 : 1.42, wx = bw / 2 - 0.1;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.wheel(wr, 0.24, wx * sx, wr, wz * sz, C.TIRE, 8);
  const front = suv ? 2.4 : 2.33, back = suv ? -2.45 : -2.35, ly = suv ? 0.82 : 0.68;
  b.box(bw + 0.02, 0.16, 0.14, 0, suv ? 0.46 : 0.38, front, C.TIRE);
  b.box(bw + 0.02, 0.16, 0.14, 0, suv ? 0.46 : 0.38, back, C.TIRE);
  for (const s of [-1, 1]) {
    b.box(0.32, 0.11, 0.04, 0.6 * s, ly, front + 0.02, C.HEADLIGHT);
    b.box(0.3, 0.1, 0.04, 0.62 * s, ly + 0.04, back - 0.02, C.TAILLIGHT);
  }
  return b.build();
}

// ---------------------------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------------------------

interface InstSet {
  mesh: THREE.InstancedMesh;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  roll: Float32Array;
  tint: Float32Array;
  present: Uint8Array | null;
  hash: Float32Array | null;
  radius: number;
}

export interface PropsSystem extends LifeSystem {
  readonly plan: PropPlan;
  readonly drawCalls: number;
}

export function createProps(ctx: LifeContext, data: LifeData, opts: PropsOptions = {}): PropsSystem {
  return new Props(ctx, data, opts);
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _m = new THREE.Matrix4();

class Props implements PropsSystem {
  readonly name = 'props';
  readonly root = new THREE.Group();
  readonly plan: PropPlan;
  private sets: InstSet[] = [];
  private staticMesh: THREE.Mesh | null = null;
  private instMat: THREE.MeshStandardMaterial;
  private staticMat: THREE.MeshStandardMaterial;
  private timer = 0;
  private lastFx = Infinity;
  private lastFz = Infinity;
  private first = true;

  constructor(private ctx: LifeContext, data: LifeData, opts: PropsOptions) {
    this.plan = planProps(ctx, data, opts);
    this.instMat = createLifeMaterial('life-props-inst', false);
    this.staticMat = createLifeMaterial('life-props-static', false);
    const near = ctx.isMobile ? 280 : 450, carNear = ctx.isMobile ? 380 : 650;
    const ground = (x: number, z: number) => ctx.heightAt(x, z) + 0.04;

    this.addSet(scooterGeometry(false), 'props:scooters', this.plan.scooters.map((s) => ({ ...s, y: ground(s.x, s.z) + (s.roll < -1 ? 0.06 : 0) })), near, false);
    this.addSet(bikeGeometry(false), 'props:bikes', this.plan.bikes.map((s) => ({ ...s, y: ground(s.x, s.z) })), near, false);
    const cars = (suv: boolean) => this.plan.cars.filter((c) => c.suv === suv).map((c) => ({ ...c, roll: 0, y: ground(c.x, c.z) }));
    this.addSet(carGeometry(false), 'props:sedans', cars(false), carNear, true);
    this.addSet(carGeometry(true), 'props:suvs', cars(true), carNear, true);

    // static furniture merged into one mesh
    const out = new LowPolyBuilder();
    const bench = benchGeometry(), bin = binGeometry(), staple = stapleGeometry();
    const place = (g: THREE.BufferGeometry, x: number, z: number, yaw: number) => {
      _m.compose(_p.set(x, ground(x, z), z), _q.setFromEuler(_e.set(0, yaw, 0)), _s.set(1, 1, 1));
      out.append(g, _m);
    };
    for (const bn of this.plan.benches) place(bench, bn.x, bn.z, bn.yaw);
    for (const bi of this.plan.bins) place(bin, bi.x, bi.z, 0);
    for (const r of this.plan.racks) {
      for (let s = 0; s < r.staples; s++) {
        const [ox, oz] = rot(r.yaw, (s - (r.staples - 1) / 2) * 0.95, 0);
        place(staple, r.x + ox, r.z + oz, r.yaw);
      }
    }
    for (const c of this.plan.corrals) {
      // painted outline, 1.6 m deep
      const y = ground(c.x, c.z) + 0.005;
      const edges: [number, number, number, number][] = [[0, -0.8, c.len, 0.1], [0, 0.8, c.len, 0.1], [-c.len / 2, 0, 0.1, 1.6], [c.len / 2, 0, 0.1, 1.6]];
      for (const [lx, lz, w, d] of edges) {
        const [ox, oz] = rot(c.yaw, lx, lz);
        out.box(w, 0.02, d, c.x + ox, y, c.z + oz, LIFE_COLORS.PAINT_WHITE, { ry: c.yaw });
      }
    }
    bench.dispose(); bin.dispose(); staple.dispose();
    if (out.vertexCount > 0) {
      this.staticMesh = new THREE.Mesh(out.build(), this.staticMat);
      this.staticMesh.name = 'props:furniture';
      this.staticMesh.receiveShadow = true;
      this.staticMesh.castShadow = false;
      this.root.add(this.staticMesh);
    }
  }

  get drawCalls(): number { return this.sets.length + (this.staticMesh ? 1 : 0); }

  private addSet(geom: THREE.BufferGeometry, name: string, items: { x: number; y: number; z: number; yaw: number; roll: number; color: string; hash?: number }[], radius: number, cars: boolean): void {
    if (!items.length) { geom.dispose(); return; }
    const n = items.length;
    const mesh = makeInstanced(geom, this.instMat, n, name);
    const set: InstSet = {
      mesh, radius,
      x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n), yaw: new Float32Array(n), roll: new Float32Array(n), tint: new Float32Array(n * 3),
      present: cars ? new Uint8Array(n) : null, hash: cars ? new Float32Array(n) : null,
    };
    items.forEach((it, i) => {
      set.x[i] = it.x; set.y[i] = it.y; set.z[i] = it.z; set.yaw[i] = it.yaw; set.roll[i] = it.roll;
      writeColor(set.tint, i, it.color);
      if (set.hash) set.hash[i] = it.hash ?? 0;
    });
    const ph = mesh.geometry.attributes.aPhase as THREE.InstancedBufferAttribute;
    for (let i = 0; i < n; i++) (ph.array as Float32Array)[i] = (i * 0.618) % 1;
    this.sets.push(set);
    this.root.add(mesh);
  }

  /** Share of parking stalls in use by clock hour (weekday-ish curve). */
  private occupancy(clock: number): number {
    const h = (((clock / 3600) % 24) + 24) % 24;
    if (h >= 7 && h < 17) return 0.85;
    if (h >= 17 && h < 22) return 0.55;
    return 0.3;
  }

  update(f: LifeFrame): void {
    this.timer -= Math.max(0, f.dt);
    const moved = Math.hypot(f.focus.x - this.lastFx, f.focus.z - this.lastFz);
    if (this.timer > 0 && moved < 15) return;
    this.timer = 0.5;
    this.lastFx = f.focus.x; this.lastFz = f.focus.z;
    const occ = this.occupancy(f.clock);
    for (const s of this.sets) this.repack(s, f.focus.x, f.focus.z, occ);
    this.first = false;
  }

  private repack(s: InstSet, fx: number, fz: number, occ: number): void {
    const mesh = s.mesh, R = s.radius, R0 = R * 0.8;
    const A = mesh.geometry.attributes.aTintA as THREE.InstancedBufferAttribute;
    const arr = A.array as Float32Array;
    let n = 0;
    for (let i = 0; i < s.x.length; i++) {
      const d = Math.hypot(s.x[i] - fx, s.z[i] - fz);
      if (s.present && s.hash) {
        // cars come and go only where nobody is looking closely
        if (this.first || d > 160) s.present[i] = s.hash[i] < occ ? 1 : 0;
        if (!s.present[i]) continue;
      }
      if (d >= R) continue;
      const k = d <= R0 ? 1 : 1 - (d - R0) / (R - R0);
      const sc = Math.max(0.001, k * k * (3 - 2 * k));
      _m.compose(_p.set(s.x[i], s.y[i], s.z[i]), _q.setFromEuler(_e.set(0, s.yaw[i], s.roll[i], 'YZX')), _s.set(sc, sc, sc));
      mesh.setMatrixAt(n, _m);
      arr[n * 3] = s.tint[i * 3]; arr[n * 3 + 1] = s.tint[i * 3 + 1]; arr[n * 3 + 2] = s.tint[i * 3 + 2];
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    A.needsUpdate = true;
    const bs = mesh.boundingSphere as THREE.Sphere;
    bs.center.set(fx, this.ctx.heightAt(fx, fz), fz);
    bs.radius = R + 10;
  }

  dispose(): void {
    for (const s of this.sets) { s.mesh.geometry.dispose(); s.mesh.dispose(); }
    if (this.staticMesh) this.staticMesh.geometry.dispose();
    this.instMat.dispose();
    this.staticMat.dispose();
    this.root.clear();
  }
}
