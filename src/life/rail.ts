import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { patch } from '../engine/materials';
import type { Vec2 } from '../world/geom';
import type { LifeContext, LifeData, LifeFrame, LifeSystem, StopRecord, TransitRoute } from './types';
import {
  consistLayout, cumulative, headwayTimes, longestChain, makePath, mapDistance, placeSegments, railTopOffset, samplePath, snapShape,
  TrackIndex, TripMotion, buildTrackLines,
  type ConsistLayout, type Path3, type SnappedShape, type TrackKind, type TrackLine,
} from './railGeometry';

/**
 * Valley Metro Rail (A Line) and the Tempe Streetcar.
 *
 * Draw calls (8 at most): rails, trackbed (slab, ballast, bridge decks and piers), catenary poles
 * (instanced), contact wire, platforms (with name signs, one atlas texture), shelters (instanced),
 * train bodies (instanced), train glass and lamps (instanced, shares the body instance buffers).
 *
 * Track comes from data.rail; trains run the GTFS trips in data.routes, moved onto the right-hand
 * OSM track. Liveries are unverified: white body, dark window band, accent stripe from route.color.
 */

const DAY = 86400;
/** Reference section length the train mesh is modelled at; instances scale along z. */
const LREF = 9.1;
const WREF = 2.65;
/** Contact wire height above the rail head (metres). */
const WIRE_H = 5.6;
const LAYOVER = 240;

const col = (hex: string, k = 1): THREE.Color => new THREE.Color(hex).multiplyScalar(k);

/** Collects triangles with a vertex colour and any number of float attributes. */
class Acc {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly attrs = new Map<string, { size: number; data: number[]; cur: number[] }>();
  color = new THREE.Color(1, 1, 1);
  /** optional per-vertex hook (sets `cur` values from the position) */
  hook: ((x: number, y: number, z: number) => void) | null = null;
  constructor(defs: Record<string, number> = {}) {
    for (const [k, s] of Object.entries(defs)) this.attrs.set(k, { size: s, data: [], cur: new Array<number>(s).fill(0) });
  }
  set(name: string, ...v: number[]): this { const a = this.attrs.get(name); if (a) for (let i = 0; i < a.size; i++) a.cur[i] = v[i] ?? 0; return this; }
  c(c: THREE.Color): this { this.color.copy(c); return this; }
  v(x: number, y: number, z: number): void {
    if (this.hook) this.hook(x, y, z);
    this.pos.push(x, y, z);
    this.col.push(this.color.r, this.color.g, this.color.b);
    for (const a of this.attrs.values()) for (let i = 0; i < a.size; i++) a.data.push(a.cur[i]);
  }
  tri(a: number[], b: number[], c: number[]): void { this.v(a[0], a[1], a[2]); this.v(b[0], b[1], b[2]); this.v(c[0], c[1], c[2]); }
  quad(a: number[], b: number[], c: number[], d: number[]): void { this.tri(a, b, c); this.tri(a, c, d); }
  /** Appends any geometry transformed by m with the current colour and attributes. */
  geom(g: THREE.BufferGeometry, m: THREE.Matrix4): void {
    const ng = g.index ? g.toNonIndexed() : g;
    const p = ng.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); this.v(v.x, v.y, v.z); }
    if (ng !== g) ng.dispose();
  }
  /** Axis-aligned box from min corner to max corner. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void {
    const m = new THREE.Matrix4().makeScale(x1 - x0, y1 - y0, z1 - z0).setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    this.geom(UNIT_BOX, m);
  }
  /** A box of cross-section w x h stretched from a to b. */
  beam(a: THREE.Vector3, b: THREE.Vector3, w: number, h: number): void {
    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len < 1e-4) return;
    const z = dir.divideScalar(len);
    const x = new THREE.Vector3().crossVectors(Math.abs(z.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), z).normalize();
    const y = new THREE.Vector3().crossVectors(z, x).normalize();
    const m = new THREE.Matrix4().makeBasis(x.multiplyScalar(w), y.multiplyScalar(h), z.multiplyScalar(len)).setPosition(a.clone().add(b).multiplyScalar(0.5));
    this.geom(UNIT_BOX, m);
  }
  get count(): number { return this.pos.length / 3; }
  build(): THREE.BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    for (const [k, a] of this.attrs) g.setAttribute(k, new THREE.Float32BufferAttribute(a.data, a.size));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

function standard(p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide, flatShading: true, ...p });
}

/* ------------------------------------------------------------------ train mesh */

/** Nose shaping applied to front-end vertices of cab sections (windshield rake and side taper). */
function noseDelta(x: number, y: number): [number, number, number] {
  const t = Math.min(1, Math.max(0, (y - 0.5) / 2.95));
  const s = t * t * (3 - 2 * t);
  return [-Math.sign(x) * 0.18 * s, 0, -(0.08 + 0.95 * s * s)];
}

const PROFILE: Vec2[] = [[1.22, 0.3], [1.325, 0.55], [1.325, 0.95], [1.325, 1.3], [1.325, 1.85], [1.325, 2.4], [1.325, 2.95], [1.12, 3.38], [0, 3.45]];

function buildTrainGeometry(): { body: THREE.BufferGeometry; glass: THREE.BufferGeometry } {
  const L = LREF, zf = L / 2, zr = -L / 2;
  const white = col(EXTENDED.WHITE_TRIM, 1.05), skirt = col(EXTENDED.ASPHALT, 0.55), roof = col(EXTENDED.WHITE_TRIM, 0.78), dark = col(PALETTE.ARCADE_SHADOW, 0.45);
  const b = new Acc({ aAccent: 1, aNose: 3, aGate: 1 });
  let noseOn = true;
  b.hook = (x, y, z) => {
    if (noseOn && z > zf - 0.06) { const d = noseDelta(x, y); b.set('aNose', d[0], d[1], d[2]); } else b.set('aNose', 0, 0, 0);
  };
  const bandColor = (k: number): void => {
    b.set('aAccent', k === 1 ? 1 : 0);
    b.c(k === 0 ? skirt : k === PROFILE.length - 2 ? roof : white);
  };
  // side and roof skin, three rings: rear, start of nose, front
  const rings = [zr, zf - 1.4, zf];
  for (const side of [1, -1]) {
    for (let k = 0; k + 1 < PROFILE.length; k++) {
      bandColor(k);
      const p = PROFILE[k], q = PROFILE[k + 1];
      for (let r = 0; r + 1 < rings.length; r++) {
        b.quad([p[0] * side, p[1], rings[r]], [q[0] * side, q[1], rings[r]], [q[0] * side, q[1], rings[r + 1]], [p[0] * side, p[1], rings[r + 1]]);
      }
    }
  }
  // underside
  b.c(skirt).set('aAccent', 0);
  b.quad([-1.22, 0.3, zr], [1.22, 0.3, zr], [1.22, 0.3, zf], [-1.22, 0.3, zf]);
  // end caps as horizontal bands so colours follow the bands and the nose morph stays planar per band
  for (const z of [zf, zr]) {
    for (let k = 0; k + 1 < PROFILE.length; k++) {
      bandColor(k);
      const p = PROFILE[k], q = PROFILE[k + 1];
      b.quad([-p[0], p[1], z], [p[0], p[1], z], [q[0], q[1], z], [-q[0], q[1], z]);
    }
  }
  noseOn = false;
  b.set('aAccent', 0);
  // bogie under the middle, roof equipment pod
  b.c(dark); b.box(-1.0, 0.04, -1.2, 1.0, 0.31, 1.2);
  b.c(roof); b.box(-0.72, 3.44, -2.6, 0.72, 3.74, 1.9);
  // articulation bellows behind the section (gate 2)
  b.set('aGate', 2); b.c(dark); b.box(-1.17, 0.45, zr - 0.36, 1.17, 3.25, zr);
  // pantograph (gate 1): base, lower arm, upper arm, pan head that touches the contact wire
  b.set('aGate', 1); b.c(dark);
  b.box(-0.55, 3.74, -0.7, 0.55, 3.86, 0.7);
  for (const sx of [-0.35, 0.35]) {
    b.beam(new THREE.Vector3(sx, 3.86, -0.55), new THREE.Vector3(sx * 0.6, 4.72, 0.35), 0.06, 0.06);
    b.beam(new THREE.Vector3(sx * 0.6, 4.72, 0.35), new THREE.Vector3(sx * 0.4, 5.52, -0.22), 0.05, 0.05);
  }
  b.box(-0.85, 5.52, -0.3, 0.85, 5.58, -0.16);
  b.set('aGate', 0);

  // glass, doors, windshield, lamps, destination sign. aKind: 0 window, 1 windshield, 2 lamp, 3 door, 4 destination sign
  const g = new Acc({ aKind: 1, aNose: 3 });
  g.hook = (x, y, z) => {
    if (z > zf - 0.06) { const d = noseDelta(x, y); g.set('aNose', d[0], d[1], d[2]); } else g.set('aNose', 0, 0, 0);
  };
  const doorZ = -0.6, doorHalf = 0.66;
  for (const side of [1, -1]) {
    const x = side * 1.34;
    g.set('aKind', 0);
    for (const [z0, z1] of [[zr + 0.35, doorZ - doorHalf - 0.12], [doorZ + doorHalf + 0.12, zf - 1.55]]) {
      g.quad([x, 1.22, z0], [x, 1.22, z1], [x, 2.62, z1], [x, 2.62, z0]);
    }
    g.set('aKind', 3);
    g.quad([x, 0.42, doorZ - doorHalf], [x, 0.42, doorZ + doorHalf], [x, 2.58, doorZ + doorHalf], [x, 2.58, doorZ - doorHalf]);
  }
  const zg = zf + 0.025;
  g.set('aKind', 1);
  const ws = [1.3, 1.85, 2.4, 2.95];
  for (let k = 0; k + 1 < ws.length; k++) g.quad([-1.02, ws[k], zg], [1.02, ws[k], zg], [1.02, ws[k + 1], zg], [-1.02, ws[k + 1], zg]);
  g.set('aKind', 2);
  for (const sx of [-1, 1]) g.quad([sx * 0.78, 0.63, zg + 0.01], [sx * 1.08, 0.63, zg + 0.01], [sx * 1.08, 0.84, zg + 0.01], [sx * 0.78, 0.84, zg + 0.01]);
  g.set('aKind', 4);
  g.quad([-0.7, 3.0, zg], [0.7, 3.0, zg], [0.7, 3.28, zg], [-0.7, 3.28, zg]);

  return { body: b.build()!, glass: g.build()! };
}

/* ------------------------------------------------------------------ station sign atlas */

const ROW_H = 64, ATLAS_W = 512;

function buildAtlas(names: string[]): { tex: THREE.CanvasTexture | null; rowOf: Map<string, number>; height: number } {
  const rowOf = new Map<string, number>();
  const maxRows = 2048 / ROW_H - 2;
  names.slice(0, maxRows).forEach((n, i) => rowOf.set(n, i));
  let height = 128;
  while (height < (rowOf.size + 2) * ROW_H) height *= 2;
  if (typeof document === 'undefined') return { tex: null, rowOf, height };
  const cv = document.createElement('canvas');
  cv.width = ATLAS_W; cv.height = height;
  const cx = cv.getContext('2d');
  if (!cx) return { tex: null, rowOf, height };
  cx.fillStyle = EXTENDED.EYE_WHITE;
  cx.fillRect(0, 0, ATLAS_W, height);
  cx.fillStyle = new THREE.Color(1, 1, 1).getStyle(); // neutral white: multiplies non-sign surfaces by 1
  cx.fillRect(0, 0, ATLAS_W, ROW_H * 2);
  for (const [name, i] of rowOf) {
    const y0 = (i + 2) * ROW_H;
    cx.fillStyle = EXTENDED.MAP_BG;
    cx.fillRect(0, y0, ATLAS_W, ROW_H);
    cx.fillStyle = EXTENDED.EYE_WHITE;
    let size = 36;
    cx.font = `600 ${size}px Inter, system-ui, sans-serif`;
    const w = cx.measureText(name).width;
    if (w > ATLAS_W - 24) { size = Math.max(14, Math.floor((size * (ATLAS_W - 24)) / w)); cx.font = `600 ${size}px Inter, system-ui, sans-serif`; }
    cx.textAlign = 'center';
    cx.textBaseline = 'middle';
    cx.fillText(name, ATLAS_W / 2, y0 + ROW_H / 2 + 1);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, rowOf, height };
}

/* ------------------------------------------------------------------ services */

interface Trip { t0: number; motion: TripMotion }
interface Service {
  kind: 'light_rail' | 'tram';
  shape: SnappedShape;
  layout: ConsistLayout;
  accent: THREE.Color;
  trips: Trip[];
  sStart: number;
  sEnd: number;
  pre: number;
  post: number;
  startEdge: boolean;
  endEdge: boolean;
  cruise: number;
}

const isHex = (s: string): boolean => /^#?[0-9a-f]{6}$/i.test(s);

function accentFor(route: TransitRoute): THREE.Color {
  const fallback = col(EXTENDED.GLASS_DARK);
  if (!route.color || !isHex(route.color)) return fallback;
  const c = new THREE.Color(route.color.startsWith('#') ? route.color : `#${route.color}`);
  // a white or near-white route colour would vanish on the white body
  return c.r + c.g + c.b > 2.6 ? fallback : c;
}

function projectAlong(pts: Vec2[], x: number, z: number): { s: number; d: number } {
  let best = { s: 0, d: Infinity }, acc = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz, l = Math.sqrt(l2);
    const u = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0;
    const d = Math.hypot(a[0] + dx * u - x, a[1] + dz * u - z);
    if (d < best.d) best = { s: acc + u * l, d };
    acc += l;
  }
  return best;
}

/**
 * DERIVED SERVICE. Used only when data.routes has no rail routes: one longest connected
 * light_rail polyline gets a train every 12 min each way and one tram polyline every 15 min,
 * 05:00 to 24:00, cruising 11 m/s (light rail) or 7 m/s (streetcar) with 25 s / 20 s dwells at the
 * stops found near the line. Headways follow the research notes; hours and speeds are assumptions.
 */
function derivedRoutes(lines: TrackLine[], stops: StopRecord[]): TransitRoute[] {
  const out: TransitRoute[] = [];
  for (const kind of ['light_rail', 'tram'] as const) {
    const chain = longestChain(lines.filter((l) => l.kind === kind));
    if (!chain || chain.length < 2) continue;
    const L = cumulative(chain)[chain.length - 1];
    if (L < 150) continue;
    const dists = stops.filter((s) => s.mode === kind).map((s) => projectAlong(chain, s.x, s.z)).filter((p) => p.d < 30).map((p) => p.s);
    const speed = kind === 'light_rail' ? 11 : 7, dwell = kind === 'light_rail' ? 25 : 20, headway = kind === 'light_rail' ? 720 : 900;
    const route: TransitRoute = { id: `derived-${kind}`, mode: kind, short: kind === 'light_rail' ? 'A' : 'S', name: 'derived headway service', color: '', textColor: '', shapes: [], trips: [], source: 'osm' };
    for (const dir of [0, 1] as const) {
      const pts = dir === 0 ? chain : chain.slice().reverse();
      const { pts: sp, times } = headwayTimes(pts, dists.map((s) => (dir === 0 ? s : L - s)), speed, dwell);
      route.shapes.push({ dir, pts: sp, stopIds: [] });
      for (let t0 = 5 * 3600 + dir * (headway / 2); t0 < 24 * 3600; t0 += headway) route.trips.push({ dir, t0, times });
    }
    out.push(route);
  }
  return out;
}

/* ------------------------------------------------------------------ factory */

export function createRail(ctx: LifeContext, data: LifeData): LifeSystem {
  const root = new THREE.Group();
  root.name = 'rail';
  const b = ctx.bounds;
  const inBounds = (x: number, z: number, m = 0): boolean => x >= b.minX - m && x <= b.maxX + m && z >= b.minZ - m && z <= b.maxZ + m;

  const records = (data.rail ?? []).filter((r) => r.pts.length >= 2);
  const lines = buildTrackLines(records, ctx.heightAt, 4);
  const index = new TrackIndex(lines);
  const electric = (l: TrackLine): boolean => l.kind !== 'rail';
  const disposables: { dispose(): void }[] = [];
  const addMesh = (m: THREE.Mesh, g: THREE.BufferGeometry, mat: THREE.Material): void => { root.add(m); disposables.push(g, mat); };

  /* ---------------- track: rails and trackbed */
  const rails = new Acc();
  const bed = new Acc({ aTrack: 2, aTie: 1 });
  const wire = new Acc();
  const steelTop = col(EXTENDED.WHITE_TRIM, 0.72), steelSide = col(PALETTE.ARCADE_SHADOW, 0.55);
  const slabLR = col(PALETTE.CONCRETE_WALK, 0.86), slabTram = col(EXTENDED.ASPHALT, 1.02), ballast = col(PALETTE.DESERT_GRAVEL, 0.62), deck = col(PALETTE.CONCRETE_WALK, 0.92), slabSide = col(PALETTE.CONCRETE_WALK, 0.62);
  const wireCol = col(PALETTE.ARCADE_SHADOW, 0.35);

  for (const l of lines) {
    const n = l.pts.length;
    // mitred right-hand normals per vertex
    const rx = new Float64Array(n), rz = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const a = l.pts[Math.max(0, k - 1)], c = l.pts[Math.min(n - 1, k + 1)];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz) || 1;
      rx[k] = -dz / len; rz[k] = dx / len;
    }
    const P = (k: number, off: number, y: number): number[] => [l.pts[k][0] + rx[k] * off, y, l.pts[k][1] + rz[k] * off];
    const top = railTopOffset(l.kind);
    const half = l.bridge ? 2.1 : l.kind === 'light_rail' ? 1.6 : l.kind === 'tram' ? 1.35 : 1.5;
    const bedTop = l.kind === 'light_rail' ? 0.12 : l.kind === 'tram' ? 0.06 : 0.3;
    const bedC = l.bridge ? deck : l.kind === 'light_rail' ? slabLR : l.kind === 'tram' ? slabTram : ballast;
    bed.set('aTie', l.kind === 'rail' && !l.bridge ? 1 : 0);
    let pierNext = 12;
    for (let k = 0; k + 1 < n; k++) {
      const mx = (l.pts[k][0] + l.pts[k + 1][0]) / 2, mz = (l.pts[k][1] + l.pts[k + 1][1]) / 2;
      if (!inBounds(mx, mz)) continue;
      const y0 = l.ys[k], y1 = l.ys[k + 1];
      // rails: head 72 mm wide, centred 753.5 mm off the centreline (1435 mm gauge)
      for (const off of [-0.7535, 0.7535]) {
        const a = off - 0.036, c = off + 0.036;
        const t0 = y0 + top, t1 = y1 + top, d0 = t0 - 0.07, d1 = t1 - 0.07;
        rails.c(steelTop).quad(P(k, a, t0), P(k, c, t0), P(k + 1, c, t1), P(k + 1, a, t1));
        rails.c(steelSide);
        rails.quad(P(k, a, d0), P(k, a, t0), P(k + 1, a, t1), P(k + 1, a, d1));
        rails.quad(P(k, c, d0), P(k, c, t0), P(k + 1, c, t1), P(k + 1, c, d1));
      }
      // trackbed: flat top, skirts down below the ground so slopes never show a gap
      const bt0 = y0 + bedTop, bt1 = y1 + bedTop;
      const depth = l.bridge ? 1.3 : l.kind === 'rail' ? 0.55 : 0.4;
      const halfTop = l.kind === 'rail' && !l.bridge ? 1.5 : half, halfBot = l.kind === 'rail' && !l.bridge ? 2.3 : half;
      bed.c(bedC);
      const v0 = P(k, -halfTop, bt0), v1 = P(k, halfTop, bt0), v2 = P(k + 1, halfTop, bt1), v3 = P(k + 1, -halfTop, bt1);
      // attributes are taken at emit time, so the top is emitted vertex by vertex with its track coordinates
      const emit = (p: number[], along: number, lat: number): void => { bed.set('aTrack', along, lat); bed.v(p[0], p[1], p[2]); };
      emit(v0, l.cum[k], -halfTop); emit(v1, l.cum[k], halfTop); emit(v2, l.cum[k + 1], halfTop);
      emit(v0, l.cum[k], -halfTop); emit(v2, l.cum[k + 1], halfTop); emit(v3, l.cum[k + 1], -halfTop);
      bed.c(l.bridge ? deck : slabSide).set('aTrack', 0, 9);
      for (const s of [-1, 1]) {
        bed.quad(P(k, s * halfTop, bt0), P(k + 1, s * halfTop, bt1), P(k + 1, s * halfBot, y1 + bedTop - depth), P(k, s * halfBot, y0 + bedTop - depth));
      }
      if (l.bridge) {
        // parapets and piers
        for (const s of [-1, 1]) {
          bed.quad(P(k, s * half, bt0), P(k + 1, s * half, bt1), P(k + 1, s * half, bt1 + 0.85), P(k, s * half, bt0 + 0.85));
          bed.quad(P(k, s * (half - 0.2), bt0 + 0.85), P(k + 1, s * (half - 0.2), bt1 + 0.85), P(k + 1, s * half, bt1 + 0.85), P(k, s * half, bt0 + 0.85));
        }
        if (l.cum[k + 1] >= pierNext && l.cum[k + 1] < l.length - 8) {
          pierNext += 24;
          const px = l.pts[k + 1][0], pz = l.pts[k + 1][1];
          const g = ctx.heightAt(px, pz), under = y1 + bedTop - depth;
          if (under - g > 0.6) {
            const yaw = Math.atan2(rx[k + 1], rz[k + 1]);
            const m = new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(1.3, under - g + 0.6, 2.4)).setPosition(px, (under + g - 0.6) / 2, pz);
            bed.c(deck).set('aTrack', 0, 9);
            bed.geom(UNIT_BOX, m);
          }
        }
      }
      // contact wire: cross-shaped thin strip with a zig-zag stagger of +-0.2 m between poles
      if (electric(l)) {
        const st = (d: number): number => 0.2 * (1 - 4 * Math.abs(((d / 80) % 1) - 0.5));
        const w0 = y0 + top + WIRE_H, w1 = y1 + top + WIRE_H;
        const s0 = st(l.cum[k]), s1 = st(l.cum[k + 1]);
        wire.c(wireCol);
        wire.quad(P(k, s0 - 0.022, w0), P(k, s0 + 0.022, w0), P(k + 1, s1 + 0.022, w1), P(k + 1, s1 - 0.022, w1));
        wire.quad(P(k, s0, w0 - 0.022), P(k, s0, w0 + 0.022), P(k + 1, s1, w1 + 0.022), P(k + 1, s1, w1 - 0.022));
      }
    }
  }

  const railsGeo = rails.build();
  if (railsGeo) {
    const mat = standard({ vertexColors: true, roughness: 0.34, metalness: 0.65, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -8 });
    patch(mat, { key: 'rail-steel' });
    const m = new THREE.Mesh(railsGeo, mat);
    m.name = 'rail:rails'; m.receiveShadow = true;
    addMesh(m, railsGeo, mat);
  }
  const bedGeo = bed.build();
  if (bedGeo) {
    // biased a little more than the road overlays so embedded track reads on top of the street
    const mat = standard({ vertexColors: true, roughness: 0.94, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6 });
    patch(mat, {
      key: 'rail-bed',
      uniforms: { uTieColor: { value: col(PALETTE.ARCADE_SHADOW, 0.8) } },
      vertexDecl: 'attribute vec2 aTrack;\nattribute float aTie;\nvarying vec2 vTrack;\nvarying float vTie;',
      vertexMain: 'vTrack = aTrack; vTie = aTie;',
      fragmentDecl: 'uniform vec3 uTieColor;\nvarying vec2 vTrack;\nvarying float vTie;',
      diffuse: /* glsl */ `
      {
        float grain = asuNoise(vWPos.xz * 7.0) * 0.6 + asuNoise(vWPos.xz * 21.0) * 0.4;
        diffuseColor.rgb *= 0.86 + grain * 0.28 * mix(0.4, 1.0, vTie);
        // concrete sleepers every 0.61 m on ballasted track
        float tie = step(0.62, fract(vTrack.x / 0.61)) * step(abs(vTrack.y), 1.3) * vTie;
        diffuseColor.rgb = mix(diffuseColor.rgb, uTieColor, tie * 0.85);
        // embedded track: a darker worn strip between the rails
        float worn = (1.0 - vTie) * smoothstep(0.9, 0.6, abs(vTrack.y)) * step(abs(vTrack.y), 5.0);
        diffuseColor.rgb *= 1.0 - worn * 0.12;
      }`,
    });
    const m = new THREE.Mesh(bedGeo, mat);
    m.name = 'rail:trackbed'; m.receiveShadow = true;
    addMesh(m, bedGeo, mat);
  }
  const wireGeo = wire.build();
  if (wireGeo) {
    const mat = standard({ vertexColors: true, roughness: 0.5, metalness: 0.55 });
    patch(mat, { key: 'rail-wire' });
    const m = new THREE.Mesh(wireGeo, mat);
    m.name = 'rail:wire';
    addMesh(m, wireGeo, mat);
  }

  /* ---------------- catenary poles (instanced) */
  const ARM = 2.4;
  {
    const pa = new Acc();
    const galv = col(EXTENDED.WHITE_TRIM, 0.5), base = col(PALETTE.CONCRETE_WALK, 0.75), insul = col(PALETTE.ARCADE_SHADOW, 0.5);
    pa.c(base); pa.box(-0.35, -1.5, -0.35, 0.35, 0.25, 0.35);
    pa.c(galv);
    const cyl = new THREE.CylinderGeometry(0.11, 0.15, 8.4, 8);
    pa.geom(cyl, new THREE.Matrix4().makeTranslation(0, -1.5 + 4.2, 0));
    cyl.dispose();
    pa.beam(new THREE.Vector3(0, 6.0, 0), new THREE.Vector3(ARM, 6.0, 0), 0.08, 0.08);
    pa.beam(new THREE.Vector3(0, 6.75, 0), new THREE.Vector3(ARM * 0.72, 6.04, 0), 0.05, 0.05);
    pa.c(insul); pa.box(ARM - 0.05, WIRE_H + 0.02, -0.03, ARM + 0.03, 6.0, 0.03);
    pa.box(0.25, 5.93, -0.06, 0.45, 6.07, 0.06);
    const poleGeo = pa.build()!;

    const spacing = ctx.isMobile ? 60 : 40;
    const mats: THREE.Matrix4[] = [];
    const tmp = [0, 0, 0], tmp2 = [0, 0, 0];
    const addPole = (x: number, y: number, z: number, ax: number, az: number, arm: number): void => {
      if (!inBounds(x, z)) return;
      const sx = Math.max(0.55, arm / ARM);
      const X = new THREE.Vector3(ax, 0, az).multiplyScalar(sx), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(-az, 0, ax);
      mats.push(new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(x, y, z));
    };
    lines.forEach((l, li) => {
      if (!electric(l)) return;
      const path = makePath(l.pts, l.ys);
      const phase = (Math.abs(l.id) * 7.31) % spacing;
      for (let d = phase; d < l.length; d += spacing) {
        samplePath(path, d - 0.5, tmp); samplePath(path, d + 0.5, tmp2);
        let tx = tmp2[0] - tmp[0], tz = tmp2[2] - tmp[2];
        const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const px = (tmp[0] + tmp2[0]) / 2, pz = (tmp[2] + tmp2[2]) / 2;
        const py = (tmp[1] + tmp2[1]) / 2 + railTopOffset(l.kind);
        const rxv = -tz, rzv = tx;
        const other = index.query(px, pz, 8, tx, tz, ['light_rail', 'tram']).find((c) => c.line !== li && Math.abs(c.lat) >= 2.5);
        if (other) {
          if (li > other.line) continue; // the other track's pass places this shared centre pole
          const h = other.lat / 2, cx = px + rxv * h, cz = pz + rzv * h, s = Math.sign(other.lat);
          addPole(cx, py, cz, -rxv * s, -rzv * s, Math.abs(h));
          addPole(cx, py, cz, rxv * s, rzv * s, Math.abs(h));
        } else {
          addPole(px + rxv * 3.0, py, pz + rzv * 3.0, -rxv, -rzv, 3.0);
        }
      }
    });
    if (mats.length) {
      const mat = standard({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
      patch(mat, { key: 'rail-pole' });
      const im = new THREE.InstancedMesh(poleGeo, mat, mats.length);
      mats.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.name = 'rail:poles';
      addMesh(im, poleGeo, mat);
    } else poleGeo.dispose();
  }

  /* ---------------- stations: platforms, name signs, shelters */
  interface Platform { x: number; z: number; tx: number; tz: number; len: number; width: number; edges: number[]; name: string; mode: 'light_rail' | 'tram' }
  const platforms: Platform[] = [];
  for (const s of data.stops ?? []) {
    if (s.mode !== 'light_rail' && s.mode !== 'tram') continue;
    if (!inBounds(s.x, s.z)) continue;
    const kinds: TrackKind[] = s.mode === 'tram' ? ['tram', 'light_rail'] : ['light_rail', 'tram'];
    const c1 = index.query(s.x, s.z, 25, 0, 0, [kinds[0]])[0] ?? index.query(s.x, s.z, 25, 0, 0, kinds)[0];
    if (!c1) continue;
    const tx = c1.tx, tz = c1.tz, rxv = -tz, rzv = tx;
    const sl = -c1.lat; // stop's offset from the track, to the right of the track tangent
    const others = index.query(c1.x, c1.z, 14, tx, tz, kinds).filter((c) => c.line !== c1.line && Math.abs(c.lat) >= 2.5);
    const sameSide = Math.abs(sl) > 0.5 ? others.filter((c) => Math.sign(c.lat) === Math.sign(sl)) : others;
    const other = sameSide[0] ?? null;
    const len = s.mode === 'light_rail' ? 90 : 25;
    let lat: number, width: number, edges: number[];
    if (other && Math.abs(other.lat) >= 5.6) {
      lat = other.lat / 2; width = Math.min(9, Math.max(2.5, Math.abs(other.lat) - 2.9)); edges = [-1, 1];
    } else {
      const side = Math.abs(sl) > 0.5 ? Math.sign(sl) : others[0] ? -Math.sign(others[0].lat) : 1;
      width = 3.2; lat = side * (1.45 + width / 2); edges = [-side];
    }
    const x = c1.x + rxv * lat, z = c1.z + rzv * lat;
    // one centre platform often carries a GTFS stop per direction; side platforms stay separate
    if (platforms.some((p) => p.mode === s.mode && Math.hypot(p.x - x, p.z - z) < (edges.length === 2 && p.edges.length === 2 ? 20 : 4))) continue;
    platforms.push({ x, z, tx, tz, len, width, edges, name: s.name, mode: s.mode });
  }

  const atlas = buildAtlas([...new Set(platforms.map((p) => p.name))].sort());
  if (atlas.tex) disposables.push(atlas.tex);
  const whiteUv = [0.5, 1 - ROW_H / atlas.height];
  const shelterMats: THREE.Matrix4[] = [];
  if (platforms.length) {
    const pa = new Acc({ uv: 2, aSign: 1 });
    const top = col(PALETTE.CONCRETE_WALK, 1.02), side = col(PALETTE.CONCRETE_WALK, 0.74), tactile = col(PALETTE.ASU_GOLD, 0.95), post = col(PALETTE.ARCADE_SHADOW, 0.55), panel = col(EXTENDED.EYE_WHITE);
    pa.set('uv', whiteUv[0], whiteUv[1]);
    const railY = (x: number, z: number): number => index.query(x, z, 8)[0]?.y ?? ctx.heightAt(x, z) + 0.12;
    for (const p of platforms) {
      const rxv = -p.tz, rzv = p.tx, hw = p.width / 2, hl = p.len / 2;
      const W = (a: number, l: number, y: number): number[] => [p.x + p.tx * a + rxv * l, y, p.z + p.tz * a + rzv * l];
      const stations = [-hl, -hl + 3];
      const inner = 6;
      for (let i = 1; i < inner; i++) stations.push(-hl + 3 + ((p.len - 6) * i) / inner);
      stations.push(hl - 3, hl);
      const ys = stations.map((a, i) => {
        const tr = railY(p.x + p.tx * a, p.z + p.tz * a);
        return i === 0 || i === stations.length - 1 ? tr + 0.02 : tr + 0.28;
      });
      const gs = stations.map((a) => {
        const l = W(a, -hw, 0), r = W(a, hw, 0);
        return Math.min(ctx.heightAt(l[0], l[2]), ctx.heightAt(r[0], r[2])) - 0.25;
      });
      for (let i = 0; i + 1 < stations.length; i++) {
        const a0 = stations[i], a1 = stations[i + 1], y0 = ys[i], y1 = ys[i + 1];
        pa.c(top).quad(W(a0, -hw, y0), W(a0, hw, y0), W(a1, hw, y1), W(a1, -hw, y1));
        pa.c(side);
        for (const s of [-1, 1]) pa.quad(W(a0, s * hw, gs[i]), W(a1, s * hw, gs[i + 1]), W(a1, s * hw, y1), W(a0, s * hw, y0));
        if (i > 0 && i < stations.length - 2) {
          pa.c(tactile);
          for (const e of p.edges) {
            const l0 = e * hw, l1 = e * (hw - 0.6);
            pa.quad(W(a0, l0, y0 + 0.006), W(a0, l1, y0 + 0.006), W(a1, l1, y1 + 0.006), W(a1, l0, y1 + 0.006));
          }
        }
      }
      pa.c(side);
      for (const [a, y, g] of [[-hl, ys[0], gs[0]], [hl, ys[ys.length - 1], gs[gs.length - 1]]]) pa.quad(W(a, -hw, g), W(a, hw, g), W(a, hw, y), W(a, -hw, y));

      // name signs: a post with a two-sided panel facing the tracks
      const row = atlas.rowOf.get(p.name);
      const v0 = row === undefined ? whiteUv[1] : 1 - ((row + 2) * ROW_H + ROW_H) / atlas.height;
      const v1 = row === undefined ? whiteUv[1] : 1 - ((row + 2) * ROW_H) / atlas.height;
      const signAt = p.mode === 'light_rail' ? [-(hl - 9), hl - 9] : [hl - 6];
      for (const a of signAt) {
        const i = Math.max(1, Math.min(stations.length - 2, stations.findIndex((s) => s >= a)));
        const y = ys[i];
        pa.c(post);
        for (const off of [-1.35, 1.35]) {
          const c = W(a + off, 0, 0);
          pa.box(c[0] - 0.06, y, c[2] - 0.06, c[0] + 0.06, y + 2.85, c[2] + 0.06);
        }
        pa.c(post); // panel frame
        pa.quad(W(a - 1.65, -0.07, y + 2.25), W(a + 1.65, -0.07, y + 2.25), W(a + 1.65, 0.07, y + 2.25), W(a - 1.65, 0.07, y + 2.25));
        pa.quad(W(a - 1.65, -0.07, y + 2.85), W(a + 1.65, -0.07, y + 2.85), W(a + 1.65, 0.07, y + 2.85), W(a - 1.65, 0.07, y + 2.85));
        pa.c(panel).set('aSign', 1);
        for (const face of [1, -1]) {
          const l = face * 0.075;
          const aL = a - face * 1.6, aR = a + face * 1.6; // u runs left to right for a viewer on that side
          const verts: [number[], number, number][] = [[W(aL, l, y + 2.3), 0, v0], [W(aR, l, y + 2.3), 1, v0], [W(aR, l, y + 2.8), 1, v1], [W(aL, l, y + 2.8), 0, v1]];
          for (const k of [0, 1, 2, 0, 2, 3]) { const [q, u, v] = verts[k]; pa.set('uv', u, v); pa.v(q[0], q[1], q[2]); }
        }
        pa.set('aSign', 0).set('uv', whiteUv[0], whiteUv[1]);
      }

      // shelters along the platform
      const offs = p.mode === 'light_rail' ? (ctx.isMobile ? [-15, 15] : [-24, 0, 24]) : [0];
      const shift = p.edges.length === 2 ? 0 : -p.edges[0] * 0.3;
      const sx = Math.min(1.4, Math.max(0.6, (p.width - 0.6) / 3.6));
      for (const a of offs) {
        const i = Math.max(1, Math.min(stations.length - 2, stations.findIndex((s) => s >= a)));
        const c = W(a, shift, ys[i]);
        const X = new THREE.Vector3(rxv, 0, rzv).multiplyScalar(sx), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(-rzv, 0, rxv);
        shelterMats.push(new THREE.Matrix4().makeBasis(X, Y, Z).setPosition(c[0], c[1], c[2]));
      }
    }
    const platGeo = pa.build()!;
    const mat = standard({ vertexColors: true, roughness: 0.88, map: atlas.tex ?? null });
    patch(mat, {
      key: 'rail-platform',
      vertexDecl: 'attribute float aSign;\nvarying float vSign;',
      vertexMain: 'vSign = aSign;',
      fragmentDecl: 'varying float vSign;',
      diffuse: '{ float n = asuFbm(vWPos.xz * 0.6); diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.12 * uDetail * (1.0 - vSign); }',
      emissive: 'totalEmissiveRadiance += diffuseColor.rgb * vSign * (0.08 + uNight * 0.85);',
    });
    const m = new THREE.Mesh(platGeo, mat);
    m.name = 'rail:platforms'; m.receiveShadow = true;
    addMesh(m, platGeo, mat);
  }
  if (shelterMats.length) {
    const sa = new Acc({ aGlow: 1 });
    const mast = col(PALETTE.ARCADE_SHADOW, 0.7), sail = col(EXTENDED.WHITE_TRIM, 1.0), bench = col(PALETTE.ARCADE_SHADOW, 0.85), lamp = col(EXTENDED.LAMP_GLOW), machine = col(EXTENDED.ASPHALT, 0.8);
    sa.c(mast);
    for (const z of [-3.2, 3.2]) {
      const cyl = new THREE.CylinderGeometry(0.08, 0.1, 4.4, 8);
      sa.geom(cyl, new THREE.Matrix4().makeTranslation(0, 2.2, z));
      cyl.dispose();
    }
    // a twisted "sail" (hyperbolic paraboloid) shade canopy
    const c00 = [-1.9, 3.1, -4.6], c10 = [1.9, 3.95, -4.6], c11 = [1.9, 3.1, 4.6], c01 = [-1.9, 3.95, 4.6];
    const bil = (u: number, v: number): number[] => [0, 1, 2].map((i) => (c00[i] * (1 - u) + c10[i] * u) * (1 - v) + (c01[i] * (1 - u) + c11[i] * u) * v);
    sa.c(sail).set('aGlow', 0.22);
    const N = 4;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) sa.quad(bil(i / N, j / N), bil((i + 1) / N, j / N), bil((i + 1) / N, (j + 1) / N), bil(i / N, (j + 1) / N));
    sa.set('aGlow', 1).c(lamp);
    for (const z of [-1.6, 1.6]) sa.box(-0.3, 3.3, z - 0.12, 0.3, 3.38, z + 0.12);
    sa.set('aGlow', 0).c(bench);
    sa.box(-0.28, 0.0, -1.3, 0.28, 0.46, 1.3);
    sa.c(machine);
    sa.box(-0.25, 0.0, -4.25, 0.25, 1.75, -3.85);
    const shGeo = sa.build()!;
    const mat = standard({ vertexColors: true, roughness: 0.8 });
    patch(mat, {
      key: 'rail-shelter',
      uniforms: { uLamp: { value: col(EXTENDED.LAMP_GLOW) } },
      vertexDecl: 'attribute float aGlow;\nvarying float vGlow;',
      vertexMain: 'vGlow = aGlow;',
      fragmentDecl: 'uniform vec3 uLamp;\nvarying float vGlow;',
      emissive: 'totalEmissiveRadiance += uLamp * vGlow * uNight * 1.5;',
    });
    const im = new THREE.InstancedMesh(shGeo, mat, shelterMats.length);
    shelterMats.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = true; im.receiveShadow = true;
    im.name = 'rail:shelters';
    addMesh(im, shGeo, mat);
  }

  /* ---------------- services and trains */
  let railRoutes = (data.routes ?? []).filter((r) => r.mode === 'light_rail' || r.mode === 'tram');
  const derived = !railRoutes.length;
  if (derived) railRoutes = derivedRoutes(lines.filter((l) => l.kind !== 'rail'), data.stops ?? []);

  const services: Service[] = [];
  for (const r of railRoutes) {
    const kind = r.mode === 'tram' ? 'tram' : 'light_rail';
    const kinds: TrackKind[] = kind === 'tram' ? ['tram', 'light_rail'] : ['light_rail'];
    const layout = consistLayout(kind);
    const accent = accentFor(r);
    for (const sh of r.shapes) {
      if (sh.pts.length < 2) continue;
      const snapped = snapShape(sh.pts, index, ctx.heightAt, kinds, 4, 8);
      if (!snapped) continue;
      const cum = cumulative(sh.pts);
      const first = sh.pts[0], last = sh.pts[sh.pts.length - 1];
      const edge = (p: Vec2): boolean => p[0] - b.minX < 40 || b.maxX - p[0] < 40 || p[1] - b.minZ < 40 || b.maxZ - p[1] < 40;
      const startEdge = edge(first), endEdge = edge(last);
      const trips: Trip[] = [];
      for (const t of r.trips) {
        if (t.dir !== sh.dir || t.times.length !== sh.pts.length) continue;
        trips.push({ t0: t.t0, motion: new TripMotion(t.times, cum, true, startEdge, endEdge) });
      }
      if (!trips.length) continue;
      const cruise = kind === 'light_rail' ? 11 : 7;
      services.push({
        kind, shape: snapped, layout, accent, trips,
        sStart: cum[0], sEnd: cum[cum.length - 1],
        pre: startEdge ? (layout.length + 30) / cruise : LAYOVER,
        post: endEdge ? (layout.length + 30) / cruise : LAYOVER,
        startEdge, endEdge, cruise,
      });
    }
  }

  /** Seconds since the trip's t0 if it is on screen at clock c (also checks after-midnight trips), else NaN. */
  const tripActive = (sv: Service, tr: Trip, c: number): number => {
    let rel = c - tr.t0;
    if (rel >= tr.motion.start - sv.pre && rel <= tr.motion.end + sv.post) return rel;
    rel += DAY;
    if (rel >= tr.motion.start - sv.pre && rel <= tr.motion.end + sv.post) return rel;
    return NaN;
  };

  // instance capacity: the busiest moment of the day
  let capacity = 0;
  for (const sv of services) {
    let peak = 0;
    for (let c = 0; c < DAY; c += 30) {
      let k = 0;
      for (const tr of sv.trips) if (!Number.isNaN(tripActive(sv, tr, c))) k++;
      if (k > peak) peak = k;
    }
    capacity += (peak + 1) * sv.layout.segs.length;
  }

  let bodyMesh: THREE.InstancedMesh | null = null, glassMesh: THREE.InstancedMesh | null = null;
  let aSeg: THREE.InstancedBufferAttribute | null = null, aAcc: THREE.InstancedBufferAttribute | null = null;
  if (capacity > 0) {
    const { body, glass } = buildTrainGeometry();
    aSeg = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    aAcc = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    aSeg.setUsage(THREE.DynamicDrawUsage); aAcc.setUsage(THREE.DynamicDrawUsage);
    body.setAttribute('aSeg', aSeg); body.setAttribute('aAccentCol', aAcc);
    glass.setAttribute('aSeg', aSeg);
    const morph = 'transformed += aNose * aSeg.x;\nif (aGate > 0.5 && aGate < 1.5) transformed *= aSeg.z;\nif (aGate > 1.5) transformed *= aSeg.w;';
    const bodyMat = standard({ vertexColors: true, roughness: 0.42, metalness: 0.22, envMapIntensity: 0.9 });
    patch(bodyMat, {
      key: 'rail-train-body',
      vertexDecl: 'attribute vec4 aSeg;\nattribute vec3 aAccentCol;\nattribute float aAccent;\nattribute vec3 aNose;\nattribute float aGate;\nvarying vec3 vAccentCol;\nvarying float vAccent;',
      vertexPre: `${morph}\nvAccentCol = aAccentCol; vAccent = aAccent;`,
      fragmentDecl: 'varying vec3 vAccentCol;\nvarying float vAccent;',
      diffuse: 'diffuseColor.rgb = mix(diffuseColor.rgb, vAccentCol, vAccent);',
    });
    const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    patch(depthMat, { key: 'rail-train-depth', vertexDecl: 'attribute vec4 aSeg;\nattribute vec3 aNose;\nattribute float aGate;', vertexPre: morph });
    const glassMat = standard({ color: col(EXTENDED.GLASS_DARK), roughness: 0.12, metalness: 0.4, envMapIntensity: 1.25 });
    patch(glassMat, {
      key: 'rail-train-glass',
      uniforms: { uHead: { value: col(EXTENDED.LAMP_GLOW) }, uTail: { value: col(PALETTE.ASU_MAROON, 1.6) }, uCabin: { value: col(EXTENDED.LAMP_GLOW) }, uDest: { value: col(EXTENDED.WINDOW_GLOW) } },
      vertexDecl: 'attribute vec4 aSeg;\nattribute float aKind;\nattribute vec3 aNose;\nvarying float vKind;\nvarying float vLight;',
      vertexPre: /* glsl */ `
        transformed += aNose * aSeg.x;
        float keep = 1.0;
        if (aKind > 0.5 && aKind < 1.5) keep = aSeg.x;
        else if (aKind > 1.5 && aKind < 2.5) keep = aSeg.x * step(0.5, aSeg.y);
        else if (aKind > 3.5) keep = aSeg.x * step(0.5, aSeg.y) * step(aSeg.y, 1.5);
        transformed *= keep;
        vKind = aKind; vLight = aSeg.y;`,
      fragmentDecl: 'uniform vec3 uHead;\nuniform vec3 uTail;\nuniform vec3 uCabin;\nuniform vec3 uDest;\nvarying float vKind;\nvarying float vLight;',
      diffuse: /* glsl */ `
        if (vKind > 1.5 && vKind < 2.5) diffuseColor.rgb = vLight < 1.5 ? uHead : uTail;
        else if (vKind > 2.5 && vKind < 3.5) diffuseColor.rgb *= 1.3;
        else if (vKind > 3.5) diffuseColor.rgb = uDest * 0.4;`,
      emissive: /* glsl */ `
        if (vKind < 0.5 || (vKind > 2.5 && vKind < 3.5)) totalEmissiveRadiance += uCabin * uNight * 0.95;
        else if (vKind < 1.5) totalEmissiveRadiance += uCabin * uNight * 0.18;
        else if (vKind < 2.5) totalEmissiveRadiance += (vLight < 1.5 ? uHead * (0.7 + uNight * 2.4) : uTail * (0.6 + uNight * 1.6));
        else totalEmissiveRadiance += uDest * (0.5 + uNight * 0.9);`,
    });
    bodyMesh = new THREE.InstancedMesh(body, bodyMat, capacity);
    bodyMesh.customDepthMaterial = depthMat;
    bodyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
    bodyMesh.count = 0;
    bodyMesh.name = 'rail:train-bodies';
    glassMesh = new THREE.InstancedMesh(glass, glassMat, capacity);
    glassMesh.instanceMatrix = bodyMesh.instanceMatrix;
    glassMesh.count = 0;
    glassMesh.name = 'rail:train-glass';
    root.add(bodyMesh, glassMesh);
    disposables.push(body, glass, bodyMat, depthMat, glassMat);
  }

  // scratch, allocated once
  const maxSegs = 6;
  const seg = new Float64Array(maxSegs * 6);
  const m4 = new THREE.Matrix4();
  const pathOf = (sv: Service): Path3 => sv.shape.path;

  function update(f: LifeFrame): void {
    if (!bodyMesh || !glassMesh || !aSeg || !aAcc) return;
    const c = ((f.clock % DAY) + DAY) % DAY;
    const segArr = aSeg.array as Float32Array, accArr = aAcc.array as Float32Array;
    let n = 0;
    for (let si = 0; si < services.length; si++) {
      const sv = services[si];
      const lay = sv.layout;
      for (let ti = 0; ti < sv.trips.length; ti++) {
        const tr = sv.trips[ti];
        const rel = tripActive(sv, tr, c);
        if (Number.isNaN(rel)) continue;
        if (n + lay.segs.length > capacity) break;
        const mo = tr.motion;
        let s: number;
        if (rel < mo.start) s = sv.startEdge ? sv.sStart - mo.startSpeed(sv.cruise) * (mo.start - rel) : sv.sStart;
        else if (rel > mo.end) s = sv.endEdge ? sv.sEnd + mo.endSpeed(sv.cruise) * (rel - mo.end) : sv.sEnd;
        else s = mo.distanceAt(rel);
        // the schedule position is the train's middle, so it stops centred on the platform
        const head = mapDistance(sv.shape, s) + lay.length / 2;
        placeSegments(pathOf(sv), head, lay, seg);
        for (let k = 0; k < lay.segs.length; k++) {
          const sp = lay.segs[k];
          const fx = seg[k * 6], fy = seg[k * 6 + 1], fz = seg[k * 6 + 2], bx = seg[k * 6 + 3], by = seg[k * 6 + 4], bz = seg[k * 6 + 5];
          const mx = (fx + bx) / 2, mz = (fz + bz) / 2;
          if (!inBounds(mx, mz)) continue;
          let zx = fx - bx, zy = fy - by, zz = fz - bz;
          const zl = Math.hypot(zx, zy, zz) || 1;
          zx /= zl; zy /= zl; zz /= zl;
          if (sp.flip) { zx = -zx; zy = -zy; zz = -zz; }
          // x = up cross z, y = z cross x
          let xx = zz, xz = -zx;
          const xl = Math.hypot(xx, xz) || 1; xx /= xl; xz /= xl;
          const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
          const sx = lay.width / WREF, sz = sp.len / LREF;
          m4.set(
            xx * sx, yx, zx * sz, mx,
            0, yy, zy * sz, (fy + by) / 2,
            xz * sx, yz, zz * sz, mz,
            0, 0, 0, 1,
          );
          bodyMesh.setMatrixAt(n, m4);
          segArr[n * 4] = sp.cab; segArr[n * 4 + 1] = sp.light; segArr[n * 4 + 2] = sp.panto; segArr[n * 4 + 3] = sp.bellows;
          accArr[n * 3] = sv.accent.r; accArr[n * 3 + 1] = sv.accent.g; accArr[n * 3 + 2] = sv.accent.b;
          n++;
        }
      }
    }
    bodyMesh.count = n;
    glassMesh.count = n;
    bodyMesh.instanceMatrix.needsUpdate = true;
    aSeg.needsUpdate = true;
    aAcc.needsUpdate = true;
    if (n > 0) {
      bodyMesh.computeBoundingSphere();
      glassMesh.boundingSphere = bodyMesh.boundingSphere;
    }
  }

  return {
    name: 'rail',
    root,
    update,
    dispose() {
      root.removeFromParent();
      for (const d of disposables) d.dispose();
      bodyMesh?.dispose();
      glassMesh?.dispose();
    },
  };
}

/** Exposed for the integrator's credits/debug overlay. */
export function railUsesDerivedService(data: LifeData): boolean {
  return !(data.routes ?? []).some((r) => r.mode === 'light_rail' || r.mode === 'tram') && (data.rail ?? []).some((r) => r.kind !== 'rail');
}
