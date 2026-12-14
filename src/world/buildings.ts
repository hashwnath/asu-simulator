import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { LANDMARKS, type LandmarkDef, type LandmarkId } from '../config/landmarks';
import { PBR_GLASS_LAYER, pbrAtlasMaterial, pbrLayer, type PbrKey } from '../engine/textures';
import { centroid, pointInPolygon, polygonArea, polyAABB, rng, type Poly } from './geom';
import { toLocal } from './projection';
import type { CollisionWorld } from '../player/collision';

export interface BuildingRecord {
  id: string;
  name: string | null;
  h: number;
  kind: 'generic' | 'brick' | 'stucco';
  landmark: LandmarkId | null;
  poly: Poly;
}

export interface ResolvedLandmark extends LandmarkDef {
  x: number;
  z: number;
  /** true when the position came from a matching OSM footprint */
  fromOsm: boolean;
}

/** Use real OSM centroids for landmarks when the baked data matched them by name. */
export function resolveLandmarkCentroids(buildings: BuildingRecord[]): ResolvedLandmark[] {
  return LANDMARKS.map((l) => {
    const matches = buildings.filter((b) => b.landmark === l.id);
    if (matches.length && l.id !== 'palmWalk') {
      const biggest = matches.reduce((a, b) => (Math.abs(polygonArea(b.poly)) > Math.abs(polygonArea(a.poly)) ? b : a));
      const [x, z] = centroid(biggest.poly);
      return { ...l, x, z, fromOsm: true };
    }
    const p = toLocal(l.lat, l.lon);
    return { ...l, x: p.x, z: p.z, fromOsm: false };
  });
}

/**
 * Mapped structures that a landmark module models by hand and that sit outside its clear radius: the open
 * "SkySpace Ramada" (Turrell's Air Apparent) in the Biodesign garden is an 11 m default-height box in OSM.
 */
const HAND_MODELLED = /\bsky\s?space\b/i;

/** Generic buildings that a hero landmark module replaces. */
export function isReplacedByLandmark(b: BuildingRecord, landmarks: ResolvedLandmark[]): boolean {
  if (b.landmark && b.landmark !== 'palmWalk') return true;
  if (b.name && HAND_MODELLED.test(b.name)) return true;
  const [cx, cz] = centroid(b.poly);
  return landmarks.some((l) => l.clearRadius > 0 && Math.hypot(cx - l.x, cz - l.z) < l.clearRadius);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------------------------
// Facade styles
// ---------------------------------------------------------------------------------------------

/**
 * brick: ASU red brick with vertical recessed window columns (1950s-60s campus core).
 * stucco / concrete: tan stucco or precast, pilasters and recessed ribbon windows, sunshades on S and W faces.
 * glass: metal-and-glass curtain wall with vertical fins (newer large labs, towers, hotels).
 * parking: open horizontal decks with spandrel barriers, columns and a dark interior.
 */
export type FacadeStyleId = 'brick' | 'stucco' | 'concrete' | 'glass' | 'parking';

const RX_PARKING = /parking|garage|\bstructure\b/i;
const RX_GLASS = /biodesign|\bistb\b|interdisciplinary science|walton center|marina heights|novus|777 tower|\btowers?\b|westin|omni|hotel|\binn\b|moxy|mirabella|union tempe|graduate by|the marshall|vertex|centerpoint|hayden ferry lakeside|bridgeview|edgewater|sports performance|college avenue commons|mullett|engineering research center|urban systems/i;
const RX_BRICK = /old main|matthews|danforth|moeur|west hall|wilson hall|irish|anderson|engineering center|physical science|life sciences|fulton|psychology|music building|art building|neeb|social sciences|education|payne|farmer|murdock|schwada|armstrong|durham|lyceum|piper|chapel|church|methodist|lutheran|congregational|newman|harrington|elias|\bhouse\b|hayden flour mill|business administration|noble science|mcclintock|university club|coor hall|sch\. human/i;
const RX_CONCRETE = /stadium|arena|central plant|chiller|heat & power|gymnastics|wrestling|fitness|aquatic|nelson fine arts|stauffer|student services|student pavilion|goldwater|wexler|ross-blakley|performing|silos|police|post office|city hall|transportation center/i;

/** Deterministic facade style: OSM name / kind first, then id hash and footprint size. */
export function facadeStyleFor(b: BuildingRecord): FacadeStyleId {
  const name = b.name ?? '';
  if (RX_PARKING.test(name)) return 'parking';
  if (b.kind === 'brick') return 'brick';
  if (RX_BRICK.test(name)) return 'brick';
  if (RX_GLASS.test(name)) return 'glass';
  if (RX_CONCRETE.test(name)) return 'concrete';
  if (b.kind === 'stucco') return 'stucco';
  const area = Math.abs(polygonArea(b.poly));
  const r = hash(`${b.id}:style`);
  if (b.h >= 28 && area > 1200) return r < 0.55 ? 'glass' : 'concrete';
  if (area < 160) return 'stucco';
  if (area > 4000 && b.h >= 15) return r < 0.3 ? 'glass' : r < 0.65 ? 'concrete' : 'stucco';
  return r < 0.24 ? 'brick' : r < 0.74 ? 'stucco' : 'concrete';
}

interface StyleDef {
  layout: 'columns' | 'ribbon' | 'curtain' | 'parking';
  wall: PbrKey;
  /** average albedo candidates (sRGB) */
  walls: string[];
  trim: PbrKey;
  trimColor: string;
  glass: string[];
  floorH: number;
  /** target bay width (m) */
  bay: number;
  /** horizontal sunshades over south- and west-facing windows */
  fins: boolean;
}

const SPANDREL_DARK = '#40372f';
const STYLES: Record<FacadeStyleId, StyleDef> = {
  brick: { layout: 'columns', wall: 'brick', walls: ['#8a5243', '#80493b', '#915a48', '#7a4638', '#875445'], trim: 'concrete', trimColor: '#cdc2b0', glass: [EXTENDED.GLASS_DARK, '#44525a'], floorH: 3.8, bay: 4.0, fins: false },
  stucco: { layout: 'ribbon', wall: 'stucco', walls: [PALETTE.ADOBE_STUCCO, PALETTE.SANDSTONE_BASE, '#dccaa9', '#e3d3ba', '#d3bd9b'], trim: 'concrete', trimColor: '#c9c0b1', glass: [EXTENDED.GLASS_DARK, '#4a5a62'], floorH: 3.8, bay: 7.2, fins: true },
  concrete: { layout: 'ribbon', wall: 'concrete', walls: ['#cbc3b4', '#c2b8a6', '#d2cabb', '#bdb3a2'], trim: 'aggregate', trimColor: '#b3aa9b', glass: [EXTENDED.GLASS_DARK, '#3d4c55'], floorH: 3.8, bay: 7.5, fins: true },
  glass: { layout: 'curtain', wall: 'metal', walls: ['#6a7074', '#5c6266', '#7a7f80', '#8a6b52'], trim: 'metal', trimColor: '#8d9295', glass: ['#4f6e63', '#4b6170', '#55697a', '#3f5866'], floorH: 3.8, bay: 3.0, fins: false },
  parking: { layout: 'parking', wall: 'concrete', walls: ['#c3bcae', '#bbb3a5', '#cac3b6'], trim: 'concrete', trimColor: '#b4ad9f', glass: [EXTENDED.GLASS_DARK], floorH: 3.2, bay: 8.5, fins: false },
};
const ROOF_COLORS = ['#b9b4ab', '#a9a297', '#c3bfb6', '#a49d92'];

// ---------------------------------------------------------------------------------------------
// Geometry writer: indexed quads with aPbr (layer A, layer B, mix, glass seed) and aFacade
// ---------------------------------------------------------------------------------------------

type V3 = [number, number, number];
interface GlassUV { seed: number; fu: number; fv: number }

/** Growable typed array (amortised doubling): avoids JS number[] -> typed copies for ~1.4M vertices. */
class Grow<T extends Float32Array | Int8Array | Uint8Array | Uint32Array> {
  a: T;
  n = 0;
  constructor(private readonly make: (len: number) => T, cap = 1024) { this.a = make(cap); }
  reserve(k: number): void {
    if (this.n + k <= this.a.length) return;
    const b = this.make(Math.max(this.a.length * 2, this.n + k));
    b.set(this.a);
    this.a = b;
  }
  get view(): T { return this.a.subarray(0, this.n) as T; }
}

export class FacadeWriter {
  private P = new Grow((l) => new Float32Array(l));
  private N = new Grow((l) => new Int8Array(l));
  private C = new Grow((l) => new Uint8Array(l));
  private B = new Grow((l) => new Uint8Array(l));
  private F = new Grow((l) => new Float32Array(l));
  private I = new Grow((l) => new Uint32Array(l));
  private n = 0;

  get vertexCount(): number { return this.n; }
  get triangleCount(): number { return this.I.n / 3; }
  /** Read-only views (positions xyz, normals xyz in -127..127, colour rgb 0..255, aPbr, aFacade, indices). */
  get pos(): Float32Array { return this.P.view; }
  get nor(): Int8Array { return this.N.view; }
  get col(): Uint8Array { return this.C.view; }
  get pbr(): Uint8Array { return this.B.view; }
  get fac(): Float32Array { return this.F.view; }
  get idx(): Uint32Array { return this.I.view; }

  private vert(p: V3, n: V3, c: THREE.Color, layer: number, seed: number, fu: number, fv: number): void {
    const P = this.P, N = this.N, C = this.C, B = this.B, F = this.F;
    P.reserve(3); N.reserve(3); C.reserve(3); B.reserve(4); F.reserve(2);
    P.a[P.n++] = p[0]; P.a[P.n++] = p[1]; P.a[P.n++] = p[2];
    N.a[N.n++] = Math.round(n[0] * 127); N.a[N.n++] = Math.round(n[1] * 127); N.a[N.n++] = Math.round(n[2] * 127);
    C.a[C.n++] = Math.round(Math.min(1, c.r) * 255); C.a[C.n++] = Math.round(Math.min(1, c.g) * 255); C.a[C.n++] = Math.round(Math.min(1, c.b) * 255);
    B.a[B.n++] = layer; B.a[B.n++] = layer; B.a[B.n++] = 0; B.a[B.n++] = seed;
    F.a[F.n++] = fu; F.a[F.n++] = fv;
    this.n++;
  }

  private index(...ids: number[]): void {
    const I = this.I;
    I.reserve(ids.length);
    for (const i of ids) I.a[I.n++] = i;
  }

  /** Quad a-b-c-d (a, b along the bottom). Winding is fixed up from the normal. */
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, color: THREE.Color, layer: number, glass?: GlassUV): void {
    const ex0 = b[0] - a[0], ex1 = b[1] - a[1], ex2 = b[2] - a[2], ey0 = d[0] - a[0], ey1 = d[1] - a[1], ey2 = d[2] - a[2];
    const cx = ex1 * ey2 - ex2 * ey1, cy = ex2 * ey0 - ex0 * ey2, cz = ex0 * ey1 - ex1 * ey0;
    if (cx * cx + cy * cy + cz * cz < 1e-10) return;
    const front = cx * n[0] + cy * n[1] + cz * n[2] > 0;
    const i = this.n, seed = glass?.seed ?? 0, fu = glass?.fu ?? 0, fv = glass?.fv ?? 0;
    this.vert(a, n, color, layer, seed, 0, 0);
    this.vert(b, n, color, layer, seed, fu, 0);
    this.vert(c, n, color, layer, seed, fu, fv);
    this.vert(d, n, color, layer, seed, 0, fv);
    if (front) this.index(i, i + 1, i + 2, i, i + 2, i + 3);
    else this.index(i, i + 2, i + 1, i, i + 3, i + 2);
  }

  tri(a: V3, b: V3, c: V3, n: V3, color: THREE.Color, layer: number): void {
    const ex0 = b[0] - a[0], ex1 = b[1] - a[1], ex2 = b[2] - a[2], ey0 = c[0] - a[0], ey1 = c[1] - a[1], ey2 = c[2] - a[2];
    const d = (ex1 * ey2 - ex2 * ey1) * n[0] + (ex2 * ey0 - ex0 * ey2) * n[1] + (ex0 * ey1 - ex1 * ey0) * n[2];
    const i = this.n;
    this.vert(a, n, color, layer, 0, 0, 0);
    this.vert(b, n, color, layer, 0, 0, 0);
    this.vert(c, n, color, layer, 0, 0, 0);
    if (d >= 0) this.index(i, i + 1, i + 2); else this.index(i, i + 2, i + 1);
  }

  toGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(), 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(), 3, true));
    g.setAttribute('aPbr', new THREE.BufferAttribute(this.pbr.slice(), 4));
    g.setAttribute('aFacade', new THREE.BufferAttribute(this.fac.slice(), 2));
    g.setIndex(new THREE.BufferAttribute(this.n > 65535 ? this.idx.slice() : Uint16Array.from(this.idx), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** A wall-aligned frame: origin a, unit u along the wall, unit n outward (horizontal). P(s, y, d). */
export interface Frame { ax: number; az: number; ux: number; uz: number; nx: number; nz: number; len: number }
const P = (f: Frame, s: number, y: number, d: number): V3 => [f.ax + f.ux * s + f.nx * d, y, f.az + f.uz * s + f.nz * d];
const UP: V3 = [0, 1, 0], DOWN: V3 = [0, -1, 0];

class WallKit {
  constructor(readonly w: FacadeWriter) {}
  front(f: Frame, s0: number, s1: number, y0: number, y1: number, d: number, c: THREE.Color, layer: number, glass?: GlassUV): void {
    if (s1 - s0 < 1e-3 || y1 - y0 < 1e-3) return;
    this.w.quad(P(f, s0, y0, d), P(f, s1, y0, d), P(f, s1, y1, d), P(f, s0, y1, d), [f.nx, 0, f.nz], c, layer, glass);
  }
  back(f: Frame, s0: number, s1: number, y0: number, y1: number, d: number, c: THREE.Color, layer: number): void {
    if (s1 - s0 < 1e-3 || y1 - y0 < 1e-3) return;
    this.w.quad(P(f, s1, y0, d), P(f, s0, y0, d), P(f, s0, y1, d), P(f, s1, y1, d), [-f.nx, 0, -f.nz], c, layer);
  }
  top(f: Frame, s0: number, s1: number, d0: number, d1: number, y: number, c: THREE.Color, layer: number): void {
    if (s1 - s0 < 1e-3 || d1 - d0 < 1e-3) return;
    this.w.quad(P(f, s0, y, d1), P(f, s1, y, d1), P(f, s1, y, d0), P(f, s0, y, d0), UP, c, layer);
  }
  bottom(f: Frame, s0: number, s1: number, d0: number, d1: number, y: number, c: THREE.Color, layer: number): void {
    if (s1 - s0 < 1e-3 || d1 - d0 < 1e-3) return;
    this.w.quad(P(f, s0, y, d0), P(f, s1, y, d0), P(f, s1, y, d1), P(f, s0, y, d1), DOWN, c, layer);
  }
  /** Side face at s; dir +1 faces +u, -1 faces -u. */
  side(f: Frame, s: number, y0: number, y1: number, d0: number, d1: number, dir: 1 | -1, c: THREE.Color, layer: number): void {
    if (y1 - y0 < 1e-3 || d1 - d0 < 1e-3) return;
    this.w.quad(P(f, s, y0, d0), P(f, s, y0, d1), P(f, s, y1, d1), P(f, s, y1, d0), [f.ux * dir, 0, f.uz * dir], c, layer);
  }
  /** Box in the frame; faces: f(ront, +n) b(ack, -n) t(op) u(nder) l(eft, -u) r(ight, +u). */
  box(f: Frame, s0: number, s1: number, y0: number, y1: number, d0: number, d1: number, faces: string, c: THREE.Color, layer: number): void {
    if (faces.includes('f')) this.front(f, s0, s1, y0, y1, d1, c, layer);
    if (faces.includes('b')) this.back(f, s0, s1, y0, y1, d0, c, layer);
    if (faces.includes('t')) this.top(f, s0, s1, d0, d1, y1, c, layer);
    if (faces.includes('u')) this.bottom(f, s0, s1, d0, d1, y0, c, layer);
    if (faces.includes('l')) this.side(f, s0, y0, y1, d0, d1, -1, c, layer);
    if (faces.includes('r')) this.side(f, s1, y0, y1, d0, d1, 1, c, layer);
  }
}

// ---------------------------------------------------------------------------------------------
// One building
// ---------------------------------------------------------------------------------------------

/** Depth of window glass behind the wall face (m). */
export const WINDOW_INSET = 0.25;
/** Parapet height above the flat roof (m) for buildings 5 m and taller. */
export const PARAPET = 0.9;
const COPING = 0.15;

export interface BuildingGeometryInfo {
  style: FacadeStyleId;
  detail: Detail;
  /** ground line (lowest terrain under the footprint) */
  ground: number;
  roofY: number;
  top: number;
  floors: number;
}

function lin(hex: string, mul = 1): THREE.Color { return new THREE.Color(hex).multiplyScalar(mul); }

/** Wall frames of a footprint with outward normals. */
export function edgeFrames(poly: Poly): Frame[] {
  const out: Frame[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    let nx = uz, nz = -ux;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    const e = Math.min(0.05, len * 0.1);
    if (pointInPolygon(mx + nx * e, mz + nz * e, poly) && !pointInPolygon(mx - nx * e, mz - nz * e, poly)) { nx = -nx; nz = -nz; }
    out.push({ ax, az, ux, uz, nx, nz, len });
  }
  return out;
}

/** Distribute bays over [a, b]: returns the n+1 boundaries. */
function bays(a: number, b: number, target: number, min = 1): number[] {
  const n = Math.max(min, Math.round((b - a) / target));
  return Array.from({ length: n + 1 }, (_, k) => a + ((b - a) * k) / n);
}

/**
 * Write one OSM footprint as architecture into `w`. Returns what was built (for tests and stats).
 * detail: full = recessed bays, sunshades, roof kit, entrance; medium = the same with wider bays and no
 * sunshades or roof screens (outer campus); simple = flush window bands (tiny or far-off footprints).
 */
export function writeBuilding(w: FacadeWriter, b: BuildingRecord, heightAt: (x: number, z: number) => number, detail: Detail = 'full', styleOverride?: FacadeStyleId): BuildingGeometryInfo {
  const style = styleOverride ?? facadeStyleFor(b);
  const S = STYLES[style];
  const kit = new WallKit(w);
  const r = rng(Math.floor(hash(b.id) * 2 ** 31));
  const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length) % a.length];
  const poly = b.poly;

  let ground = Infinity;
  for (const [x, z] of poly) ground = Math.min(ground, heightAt(x, z));
  const base = ground - 0.8;
  const h = Math.max(3, b.h);
  const top = ground + h;
  const roofY = top - (style === 'parking' ? 1.1 : h >= 5 ? PARAPET : 0.45);
  const floors = Math.max(1, Math.round((roofY - ground) / S.floorH));
  const fh = (roofY - ground) / floors;
  const fy = (f: number) => ground + f * fh;

  const L = { wall: pbrLayer(S.wall), trim: pbrLayer(S.trim), metal: pbrLayer('metal'), roof: pbrLayer('roofGravel'), concrete: pbrLayer('concrete'), glass: PBR_GLASS_LAYER };
  const wallC = lin(pick(S.walls));
  const groundC = wallC.clone().multiplyScalar(0.8);
  const trimC = lin(S.trimColor);
  const plinthC = lin('#8f877c');
  const glassC = lin(pick(S.glass));
  const spandC = lin(SPANDREL_DARK);
  const metalC = lin(style === 'glass' ? pick(S.walls) : '#6f7376');
  const roofC = lin(style === 'parking' ? '#8d8a85' : pick(ROOF_COLORS));
  const darkC = lin('#2a2725');
  const soffitC = lin('#6d6a65');
  let winIdx = 0;
  const seed = () => Math.floor(hash(`${b.id}:w${winIdx++}`) * 255);
  const glassUV = (width: number, paneW: number, panesY = 1): GlassUV => ({ seed: seed(), fu: 1.6 * Math.max(1, Math.round(width / paneW)), fv: 2.2 * panesY });

  const frames = edgeFrames(poly);
  if (!frames.length) return { style, detail, ground, roofY, top, floors };
  const wallTop = top - COPING;
  const longest = frames.reduce((a, f) => (f.len > a.len ? f : a), frames[0]);
  const D = -WINDOW_INSET;
  const bayMul = detail === 'medium' ? 1.8 : 1;

  for (const f of frames) {
    const plinthTop = ground + (style === 'brick' ? 0.9 : 0.45);
    kit.front(f, 0, f.len, base, plinthTop, 0.02, plinthC, L.concrete);

    if (detail === 'simple' || f.len < 4.5) {
      // flush wall with one glass band per floor
      kit.front(f, 0, f.len, plinthTop, wallTop, 0, wallC, L.wall);
      if (f.len >= 4.5 && style !== 'parking') {
        for (let k = 0; k < floors; k++) {
          const y0 = fy(k) + (k === 0 ? 0.7 : 0.95), y1 = Math.min(y0 + (k === 0 ? 2.2 : 1.9), fy(k + 1) - 0.3);
          kit.front(f, 0.9, f.len - 0.9, y0, y1, 0.03, glassC, L.glass, glassUV(f.len - 1.8, 1.6));
        }
      }
    } else if (S.layout === 'columns') {
      // vertical recessed window columns between brick piers; dark spandrels between floors
      const sill = 0.9, winH = 2.1;
      const yc0 = fy(0) + sill, yc1 = Math.min(roofY - 0.25, fy(floors - 1) + sill + winH);
      const edges = bays(1.2, f.len - 1.2, S.bay * (detail === 'medium' ? 1.3 : 1));
      const bw = edges[1] - edges[0];
      const ow = Math.min(1.9, bw * 0.55);
      kit.front(f, 0, f.len, plinthTop, yc0, 0, wallC, L.wall);
      kit.front(f, 0, f.len, yc1, wallTop, 0, wallC, L.wall);
      let prev = 0;
      for (let k = 0; k + 1 < edges.length; k++) {
        const sa = (edges[k] + edges[k + 1]) / 2 - ow / 2, sb = sa + ow;
        kit.front(f, prev, sa, yc0, yc1, 0, wallC, L.wall);
        prev = sb;
        kit.side(f, sa, yc0, yc1, D, 0, 1, wallC, L.wall);
        kit.side(f, sb, yc0, yc1, D, 0, -1, wallC, L.wall);
        kit.bottom(f, sa, sb, D, 0, yc1, wallC, L.wall);
        kit.box(f, sa - 0.08, sb + 0.08, yc0 - 0.08, yc0, D, 0.07, 'ft', trimC, L.trim); // precast sill
        for (let fl = 0; fl < floors; fl++) {
          const g0 = Math.max(yc0, fy(fl) + sill), g1 = Math.min(yc1, fy(fl) + sill + winH);
          if (g1 - g0 > 0.5) kit.front(f, sa, sb, g0, g1, D, glassC, L.glass, { seed: seed(), fu: 1.6, fv: 2.2 * 2 });
          const n1 = fl + 1 < floors ? Math.min(yc1, fy(fl + 1) + sill) : yc1;
          kit.front(f, sa, sb, Math.max(g0, g1), n1, D, spandC, L.metal);
        }
      }
      kit.front(f, prev, f.len, yc0, yc1, 0, wallC, L.wall);
      kit.box(f, 0, f.len, roofY - 0.1, roofY + 0.35, 0, 0.12, 'fu', trimC, L.trim); // precast cornice
    } else if (S.layout === 'ribbon') {
      // pilasters + a recessed ribbon window per bay per floor; sunshades on the hot (south, west) faces
      const sunny = S.fins && detail === 'full' && (f.nz > 0.45 || f.nx < -0.45);
      const pw = 0.55, corner = 0.9;
      const edges = bays(0, f.len, S.bay * bayMul);
      const nb = edges.length - 1;
      for (let k = 1; k < nb; k++) kit.box(f, edges[k] - pw / 2, edges[k] + pw / 2, plinthTop, wallTop, 0, 0.35, 'flr', trimC, L.trim);
      let ySp = plinthTop;
      for (let fl = 0; fl < floors; fl++) {
        const sill = fl === 0 ? 0.55 : 0.95, winH = fl === 0 ? 2.5 : 1.9;
        const y0 = fy(fl) + sill, y1 = Math.min(y0 + winH, fy(fl + 1) - 0.4);
        const wc = fl === 0 ? groundC : wallC;
        if (fl > 0) {
          kit.front(f, 0, f.len, ySp, fy(fl), 0, fl === 1 ? groundC : wallC, L.wall);
          kit.front(f, 0, f.len, fy(fl), y0, 0, wc, L.wall);
        } else kit.front(f, 0, f.len, ySp, y0, 0, wc, L.wall);
        ySp = y1;
        let prev = 0;
        for (let k = 0; k < nb; k++) {
          const sa = edges[k] + (k === 0 ? corner : pw / 2), sb = edges[k + 1] - (k === nb - 1 ? corner : pw / 2);
          if (sb - sa < 0.8) continue;
          if (k === 0 || sa - prev > pw + 0.01) kit.front(f, prev, sa, y0, y1, 0, wc, L.wall); // pier not hidden by a pilaster
          prev = sb;
          kit.front(f, sa, sb, y0, y1, D, glassC, L.glass, glassUV(sb - sa, 1.5));
          kit.side(f, sa, y0, y1, D, 0, 1, wc, L.wall);
          kit.side(f, sb, y0, y1, D, 0, -1, wc, L.wall);
          kit.bottom(f, sa, sb, D, 0, y1, wc, L.wall);
          kit.top(f, sa, sb, D, 0, y0, trimC, L.trim);
          if (sunny) kit.box(f, sa - 0.1, sb + 0.1, y1 + 0.12, y1 + 0.24, 0, 0.95, 'ftu', metalC, L.metal);
        }
        kit.front(f, prev, f.len, y0, y1, 0, wc, L.wall);
      }
      kit.front(f, 0, f.len, ySp, wallTop, 0, wallC, L.wall);
    } else if (S.layout === 'curtain') {
      // flush glass between metal corner posts; metal spandrel band per floor; vertical fins
      const corner = 0.6;
      kit.box(f, 0, corner, plinthTop, wallTop, -0.05, 0.05, 'fr', metalC, L.metal);
      kit.box(f, f.len - corner, f.len, plinthTop, wallTop, -0.05, 0.05, 'fl', metalC, L.metal);
      for (let fl = 0; fl < floors; fl++) {
        const y0 = fl === 0 ? plinthTop : fy(fl) + 0.35, y1 = fy(fl + 1) - 0.55;
        kit.front(f, corner, f.len - corner, y0, y1, 0, fl === 0 ? glassC.clone().multiplyScalar(0.85) : glassC, L.glass, glassUV(f.len - 2 * corner, 1.5));
        kit.box(f, corner, f.len - corner, y1, fy(fl + 1) + 0.35, 0, 0.08, 'ftu', metalC, L.metal);
      }
      kit.front(f, corner, f.len - corner, roofY + 0.35, wallTop, 0, metalC, L.metal);
      const fins = bays(corner, f.len - corner, S.bay * bayMul);
      for (let k = 1; k < fins.length - 1; k++) kit.box(f, fins[k] - 0.05, fins[k] + 0.05, fy(1) - 0.1, wallTop, 0, 0.32, 'flr', metalC, L.metal);
    } else {
      // parking: open decks behind spandrel barriers, columns, dark interior
      const back = -2.2;
      kit.front(f, 0, f.len, plinthTop, roofY + 0.1, back, darkC, L.concrete);
      const cols = bays(0, f.len, S.bay * bayMul);
      for (let k = 0; k < cols.length; k++) {
        const s0 = Math.max(0, cols[k] - 0.3), s1 = Math.min(f.len, cols[k] + 0.3);
        kit.box(f, s0, s1, plinthTop, roofY, -0.6, -0.05, k === 0 ? 'fr' : k === cols.length - 1 ? 'fl' : 'flr', wallC, L.wall);
      }
      for (let fl = 1; fl <= floors; fl++) {
        const y = fy(fl);
        const yb = fl === floors ? wallTop : y + 1.05;
        kit.box(f, 0, f.len, y - 0.3, yb, -0.25, 0, fl === floors ? 'fu' : 'fut', wallC, L.wall);
        kit.bottom(f, 0, f.len, back, -0.25, y - 0.3, soffitC, L.concrete);
        if (fl < floors) kit.top(f, 0, f.len, back, -0.25, y, wallC, L.wall);
      }
    }

    // parapet: inner face and coping (top + outward lip)
    kit.back(f, 0, f.len, roofY, top, -0.3, wallC, L.wall);
    kit.box(f, 0, f.len, wallTop, top, -0.3, 0.06, 'ft', style === 'glass' ? metalC : trimC, style === 'glass' ? L.metal : L.trim);
  }

  // roof slab
  const contour = poly.map(([x, z]) => new THREE.Vector2(x, z));
  for (const [i0, i1, i2] of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const A = poly[i0], B = poly[i1], C = poly[i2];
    w.tri([A[0], roofY, A[1]], [B[0], roofY, B[1]], [C[0], roofY, C[1]], UP, roofC, style === 'parking' ? L.concrete : L.roof);
  }

  if (detail !== 'simple') {
    writeRoofKit(kit, b, longest, roofY, style, r, L.metal, L.wall, wallC, detail === 'full');
    if (style !== 'parking' && longest.len >= 10) writeEntrance(kit, longest, ground, fh, glassC, metalC, L.metal, seed());
  }
  return { style, detail, ground, roofY, top, floors };
}

/** Rooftop mechanical units, a screened equipment yard and a stair penthouse on larger flat roofs. */
function writeRoofKit(kit: WallKit, b: BuildingRecord, longest: Frame, roofY: number, style: FacadeStyleId, r: () => number, metal: number, wall: number, wallC: THREE.Color, screens: boolean): void {
  const poly = b.poly;
  const area = Math.abs(polygonArea(poly));
  if (area < 600 || style === 'parking') return;
  const { ux, uz } = longest;
  const nx = -uz, nz = ux;
  const bb = polyAABB(poly);
  const clearance = (x: number, z: number): number => {
    if (!pointInPolygon(x, z, poly)) return -1;
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
    }
    return best;
  };
  const taken: [number, number, number][] = [];
  const place = (half: number): [number, number] | null => {
    for (let t = 0; t < 40; t++) {
      const x = bb.minX + r() * (bb.maxX - bb.minX), z = bb.minZ + r() * (bb.maxZ - bb.minZ);
      if (clearance(x, z) > half + 1.5 && taken.every(([tx, tz, th]) => Math.hypot(x - tx, z - tz) > half + th + 1)) {
        taken.push([x, z, half]);
        return [x, z];
      }
    }
    return null;
  };
  const unitC = [lin('#b9bdc0'), lin('#a3a9ad'), lin('#c8c6c0')];
  const at0 = (x: number, z: number): Frame => ({ ax: x, az: z, ux, uz, nx, nz, len: 0 });
  if (screens && area > 2500) {
    const sw = 8 + r() * 6, sd = 6 + r() * 4, sh = 2.6, t = 0.12;
    const at = place(Math.hypot(sw, sd) / 2);
    if (at) {
      const f = at0(at[0], at[1]);
      const sc = lin('#c4bfb5');
      kit.box(f, -sw / 2, sw / 2, roofY, roofY + sh, sd / 2 - t, sd / 2, 'fbt', sc, metal);
      kit.box(f, -sw / 2, sw / 2, roofY, roofY + sh, -sd / 2, -sd / 2 + t, 'fbt', sc, metal);
      kit.box(f, -sw / 2, -sw / 2 + t, roofY, roofY + sh, -sd / 2 + t, sd / 2 - t, 'lrt', sc, metal);
      kit.box(f, sw / 2 - t, sw / 2, roofY, roofY + sh, -sd / 2 + t, sd / 2 - t, 'lrt', sc, metal);
      kit.box(f, -sw / 2 + 0.8, -0.4, roofY, roofY + 1.9, -sd / 2 + 0.8, sd / 2 - 0.8, 'fblrt', unitC[0], metal);
      kit.box(f, 0.4, sw / 2 - 0.8, roofY, roofY + 1.5, -sd / 2 + 0.8, sd / 4, 'fblrt', unitC[1], metal);
    }
  }
  const units = Math.min(5, 1 + Math.floor(area / 1800));
  for (let i = 0; i < units; i++) {
    const uw = 2.5 + r() * 3.5, ud = 2 + r() * 1.6, uh = 1.3 + r() * 1.1;
    const at = place(Math.hypot(uw, ud) / 2);
    if (at) kit.box(at0(at[0], at[1]), -uw / 2, uw / 2, roofY, roofY + uh, -ud / 2, ud / 2, 'fblrt', unitC[i % unitC.length], metal);
  }
  if (area > 1200 && b.h > 10) {
    const pw = 4 + r() * 3, pd = 3.5 + r() * 2;
    const at = place(Math.hypot(pw, pd) / 2);
    if (at) kit.box(at0(at[0], at[1]), -pw / 2, pw / 2, roofY, roofY + 3.4, -pd / 2, pd / 2, 'fblrt', wallC.clone().multiplyScalar(0.95), wall);
  }
}

/** Entrance on the longest side: glass double doors under a cantilevered metal canopy on two posts. */
function writeEntrance(kit: WallKit, f: Frame, ground: number, fh: number, glassC: THREE.Color, metalC: THREE.Color, metal: number, seed: number): void {
  const mid = f.len / 2, half = Math.min(3.2, f.len / 2 - 1.5);
  if (half < 1.2) return;
  const doorTop = ground + Math.min(2.9, fh - 0.5);
  kit.front(f, mid - 1.4, mid + 1.4, ground, doorTop, 0.04, glassC.clone().multiplyScalar(0.7), PBR_GLASS_LAYER, { seed, fu: 1.6 * 2, fv: 2.2 });
  kit.box(f, mid - 1.55, mid + 1.55, doorTop, doorTop + 0.25, 0, 0.08, 'fu', metalC, metal);
  const cy = ground + Math.min(3.4, fh - 0.2);
  kit.box(f, mid - half, mid + half, cy, cy + 0.3, 0, 2.6, 'ftulr', metalC, metal);
  for (const s of [mid - half + 0.3, mid + half - 0.3]) kit.box(f, s - 0.08, s + 0.08, ground, cy, 2.25, 2.41, 'fblr', metalC, metal);
}

export type Detail = 'full' | 'medium' | 'simple';

/** Distance (m from Old Main) out to which buildings get full / medium detail. */
export const DETAIL_RINGS = { full: 850, medium: 1400 } as const;

/** Full architectural detail on the campus core, medium on the outer campus, simple bands for tiny or far-off footprints. */
export function detailFor(b: BuildingRecord): Detail {
  const area = Math.abs(polygonArea(b.poly));
  const [cx, cz] = centroid(b.poly);
  const d = Math.hypot(cx, cz);
  if (area < 140 || d > DETAIL_RINGS.medium) return 'simple';
  return d > DETAIL_RINGS.full ? 'medium' : 'full';
}

/** Side of the square spatial tiles the merged building meshes are grouped into (m). */
export const BUILDING_TILE = 300;

/** Write every kept footprint into per-tile writers (exposed for tests and budgets). */
export function buildBuildingTiles(records: BuildingRecord[], heightAt: (x: number, z: number) => number, keep: (b: BuildingRecord) => boolean = () => true): Map<string, FacadeWriter> {
  const tiles = new Map<string, FacadeWriter>();
  for (const b of records) {
    if (b.poly.length < 3 || !keep(b)) continue;
    const [cx, cz] = centroid(b.poly);
    const key = `${Math.floor(cx / BUILDING_TILE)},${Math.floor(cz / BUILDING_TILE)}`;
    let w = tiles.get(key);
    if (!w) { w = new FacadeWriter(); tiles.set(key, w); }
    writeBuilding(w, b, heightAt, detailFor(b));
  }
  return tiles;
}

/**
 * Every generic OSM footprint as architecture, merged into ONE mesh per ~300 m tile (brick, stucco,
 * concrete, metal, roof gravel and night-lit glass share one atlas material), so frustum culling works
 * and the whole campus costs one draw call per visible tile.
 */
export function buildBuildings(
  records: BuildingRecord[],
  landmarks: ResolvedLandmark[],
  heightAt: (x: number, z: number) => number,
  collisions: CollisionWorld,
): { group: THREE.Group; kept: BuildingRecord[] } {
  const kept: BuildingRecord[] = [];
  const tiles = buildBuildingTiles(records, heightAt, (b) => {
    if (isReplacedByLandmark(b, landmarks)) return false;
    kept.push(b);
    collisions.add(b.poly);
    return true;
  });
  const group = new THREE.Group();
  group.name = 'buildings';
  const material = buildingMaterial();
  for (const [key, w] of tiles) {
    if (!w.triangleCount) continue;
    const g = w.toGeometry();
    for (const name of Object.keys(g.attributes)) (g.attributes[name] as THREE.BufferAttribute).onUpload(releaseArray);
    g.index?.onUpload(releaseArray);
    const mesh = new THREE.Mesh(g, material);
    mesh.name = `buildings:tile:${key}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group, kept };
}

/** Frees the CPU copy once three has uploaded it (bounding volumes are computed before). */
function releaseArray(this: { array: unknown }): void {
  this.array = null;
}

let sharedMaterial: THREE.MeshStandardMaterial | null = null;
/** The one atlas material every building tile uses (brick / stucco / concrete / metal / gravel + glass). */
export function buildingMaterial(): THREE.MeshStandardMaterial {
  sharedMaterial ??= pbrAtlasMaterial({ glass: true, key: 'buildings' });
  return sharedMaterial;
}
