import * as THREE from 'three';

/**
 * Low-poly vehicle and traffic signal geometry for the traffic system.
 *
 * Local frame: +X is forward (nose), +Y up, +Z is the vehicle's right side, ground at y = 0,
 * body centred on x = 0, z = 0. Geometry is non-indexed with flat normals and these attributes:
 *  - aBase  (vec3) fixed colour for trim, glass, tyres, lenses
 *  - aMat   (float) 0 fixed matte, 1 body paint (per-instance), 2 accent paint (per-instance), 3 glass
 *  - aLight (float) 0 none, 1 headlight, 2 tail/brake light, 3 destination sign
 *  - aSignUv(vec2) text atlas coordinates on the destination sign face
 * The signal geometry uses aBase plus aLamp (-1 housing, 0 red, 1 amber, 2 green).
 */

export type VehicleKind = 'sedan' | 'suv' | 'pickup' | 'compact' | 'van' | 'bus';
export const CAR_KINDS: VehicleKind[] = ['sedan', 'suv', 'pickup', 'compact', 'van'];

/** Body length in metres (used for gaps and pitch). */
export const VEHICLE_LENGTH: Record<VehicleKind, number> = { sedan: 4.85, suv: 4.9, pickup: 5.7, compact: 4.05, van: 6.0, bus: 12.3 };
/** Share of each car body type in the fleet (Arizona: plenty of SUVs and pickups). */
export const CAR_SHARE: Record<Exclude<VehicleKind, 'bus'>, number> = { sedan: 0.36, suv: 0.3, pickup: 0.13, compact: 0.14, van: 0.07 };

/**
 * Paint palette with rough real-world shares (white, black, grey and silver dominate US roads).
 * Local to traffic: these are vehicle finishes, not campus palette colours.
 */
export const CAR_PAINTS: [string, number][] = [
  ['#EDEDEA', 0.24], ['#F6F4EF', 0.03], ['#18191B', 0.13], ['#2A2C30', 0.06],
  ['#6E7276', 0.1], ['#4A4E53', 0.07], ['#A9ADB1', 0.12], ['#C4C6C6', 0.04],
  ['#8E1B1B', 0.05], ['#B3261E', 0.03], ['#1F3A66', 0.05], ['#2F5D8C', 0.03],
  ['#7A6A55', 0.02], ['#3F5240', 0.015], ['#C8B28A', 0.01], ['#D2691E', 0.005], ['#E3B505', 0.005],
];
/** Delivery vans are mostly fleet white. */
export const VAN_PAINTS: [string, number][] = [['#F2F2EE', 0.7], ['#E4E6E8', 0.1], ['#1E3F7A', 0.08], ['#6B4A2B', 0.06], ['#AAB0B5', 0.06]];
export const BUS_BODY = '#EEF0EE';

const C = {
  glass: '#1D262D', tyre: '#141414', hub: '#8C9096', trim: '#222325', grille: '#1A1B1D',
  head: '#E9ECEE', tail: '#7A0E0E', sign: '#0B0B0B', bed: '#2B2B2B', pole: '#6F7378', housing: '#1E2022',
  red: '#3A0806', amber: '#3A2404', green: '#04301A',
};

interface Style { col: THREE.Color; mat: number; light: number }
const colCache = new Map<string, THREE.Color>();
function col(hex: string): THREE.Color {
  let c = colCache.get(hex);
  if (!c) { c = new THREE.Color(hex); colCache.set(hex, c); }
  return c;
}
const S = {
  paint: (): Style => ({ col: col('#FFFFFF'), mat: 1, light: 0 }),
  accent: (): Style => ({ col: col('#FFFFFF'), mat: 2, light: 0 }),
  fixed: (hex: string, light = 0): Style => ({ col: col(hex), mat: 0, light }),
  glass: (): Style => ({ col: col(C.glass), mat: 3, light: 0 }),
};

type V3 = [number, number, number];

/** Collects flat-shaded triangles, orienting each one away from a reference point inside the solid. */
class GeoBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  base: number[] = [];
  mat: number[] = [];
  light: number[] = [];
  uv: number[] = [];
  lamp: number[] = [];
  curLamp = -1;

  tri(a: V3, b: V3, c: V3, ref: V3, st: Style, uvs?: [number, number][]): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    const cx = (a[0] + b[0] + c[0]) / 3 - ref[0], cy = (a[1] + b[1] + c[1]) / 3 - ref[1], cz = (a[2] + b[2] + c[2]) / 3 - ref[2];
    let verts: V3[] = [a, b, c];
    let uvl = uvs;
    if (nx * cx + ny * cy + nz * cz < 0) { verts = [a, c, b]; nx = -nx; ny = -ny; nz = -nz; if (uvs) uvl = [uvs[0], uvs[2], uvs[1]]; }
    for (let i = 0; i < 3; i++) {
      const v = verts[i];
      this.pos.push(v[0], v[1], v[2]);
      this.nrm.push(nx, ny, nz);
      this.base.push(st.col.r, st.col.g, st.col.b);
      this.mat.push(st.mat);
      this.light.push(st.light);
      this.lamp.push(this.curLamp);
      if (uvl) this.uv.push(uvl[i][0], uvl[i][1]); else this.uv.push(0, 0);
    }
  }

  quad(a: V3, b: V3, c: V3, d: V3, ref: V3, st: Style, uvs?: [number, number][]): void {
    this.tri(a, b, c, ref, st, uvs ? [uvs[0], uvs[1], uvs[2]] : undefined);
    this.tri(a, c, d, ref, st, uvs ? [uvs[0], uvs[2], uvs[3]] : undefined);
  }

  /** Axis-aligned box from min to max corner. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, st: Style): void {
    const ref: V3 = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    const p = (x: number, y: number, z: number): V3 => [x, y, z];
    this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0), ref, st);
    this.quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), ref, st);
    this.quad(p(x0, y0, z0), p(x0, y1, z0), p(x0, y1, z1), p(x0, y0, z1), ref, st);
    this.quad(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1), ref, st);
    this.quad(p(x0, y1, z0), p(x1, y1, z0), p(x1, y1, z1), p(x0, y1, z1), ref, st);
    this.quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), ref, st);
  }

  /** Box mirrored on both sides of the centre plane (z and -z). */
  boxPair(x0: number, y0: number, za: number, x1: number, y1: number, zb: number, st: Style): void {
    this.box(x0, y0, za, x1, y1, zb, st);
    this.box(x0, y0, -zb, x1, y1, -za, st);
  }

  /**
   * Convex side profile (x, y) extruded across the width. hw[i] is the half width at profile vertex i
   * (smaller up high gives tumblehome). edgeStyle(i) styles the face between vertex i and i + 1.
   */
  prism(profile: [number, number][], hw: number[], edgeStyle: (i: number) => Style | null, cap: Style): void {
    const n = profile.length;
    let cx = 0, cy = 0, mh = 0;
    for (let i = 0; i < n; i++) { cx += profile[i][0]; cy += profile[i][1]; mh += hw[i]; }
    cx /= n; cy /= n; mh /= n;
    const ref: V3 = [cx, cy, 0];
    for (const s of [1, -1]) {
      const centre: V3 = [cx, cy, s * mh];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.tri(centre, [profile[i][0], profile[i][1], s * hw[i]], [profile[j][0], profile[j][1], s * hw[j]], ref, cap);
      }
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const st = edgeStyle(i);
      if (!st) continue;
      this.quad([profile[i][0], profile[i][1], -hw[i]], [profile[j][0], profile[j][1], -hw[j]], [profile[j][0], profile[j][1], hw[j]], [profile[i][0], profile[i][1], hw[i]], ref, st);
    }
  }

  /** Wheel: cylinder with its axis along Z, tyre plus a lighter hub disc on the outside. */
  wheel(x: number, r: number, zc: number, w: number, segs = 8): void {
    const tyre = S.fixed(C.tyre), hub = S.fixed(C.hub);
    const z0 = zc - w / 2, z1 = zc + w / 2;
    const ref: V3 = [x, r, zc];
    const outer = zc > 0 ? z1 : z0;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2 + Math.PI / segs, a1 = ((i + 1) / segs) * Math.PI * 2 + Math.PI / segs;
      const p0x = x + Math.cos(a0) * r, p0y = r + Math.sin(a0) * r, p1x = x + Math.cos(a1) * r, p1y = r + Math.sin(a1) * r;
      this.quad([p0x, p0y, z0], [p1x, p1y, z0], [p1x, p1y, z1], [p0x, p0y, z1], ref, tyre);
      this.tri([x, r, z0], [p0x, p0y, z0], [p1x, p1y, z0], ref, tyre);
      this.tri([x, r, z1], [p0x, p0y, z1], [p1x, p1y, z1], ref, tyre);
      const hr = r * 0.55, ho = outer + (zc > 0 ? 0.01 : -0.01);
      const hubRef: V3 = [x, r, zc];
      this.tri([x, r, ho], [x + Math.cos(a0) * hr, r + Math.sin(a0) * hr, ho], [x + Math.cos(a1) * hr, r + Math.sin(a1) * hr, ho], hubRef, hub);
    }
  }

  build(withLamp = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('aBase', new THREE.Float32BufferAttribute(this.base, 3));
    if (withLamp) {
      g.setAttribute('aLamp', new THREE.Float32BufferAttribute(this.lamp, 1));
    } else {
      g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 1));
      g.setAttribute('aLight', new THREE.Float32BufferAttribute(this.light, 1));
      g.setAttribute('aSignUv', new THREE.Float32BufferAttribute(this.uv, 2));
    }
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Shared details: lamps, grille, bumpers and mirrors on a car of half width hw. */
function carDetails(b: GeoBuilder, front: number, rear: number, hw: number, headY: number, tailY: number, mirrorX: number, mirrorY: number): void {
  b.boxPair(front - 0.06, headY - 0.07, hw * 0.48, front + 0.03, headY + 0.07, hw * 0.86, S.fixed(C.head, 1));
  b.boxPair(rear - 0.03, tailY - 0.08, hw * 0.55, rear + 0.05, tailY + 0.08, hw * 0.9, S.fixed(C.tail, 2));
  b.box(front - 0.04, headY - 0.22, -hw * 0.42, front + 0.04, headY - 0.04, hw * 0.42, S.fixed(C.grille));
  b.box(front - 0.1, 0.3, -hw * 0.98, front + 0.05, 0.42, hw * 0.98, S.fixed(C.trim));
  b.box(rear - 0.05, 0.3, -hw * 0.98, rear + 0.1, 0.42, hw * 0.98, S.fixed(C.trim));
  b.boxPair(mirrorX - 0.12, mirrorY, hw + 0.02, mirrorX + 0.05, mirrorY + 0.12, hw + 0.18, S.paint());
}

function greenhouse(b: GeoBuilder, prof: [number, number][], hwBase: number, hwRoof: number): void {
  // prof: base front, base rear, roof rear, roof front. Faces: 0 base (hidden), 1 rear glass, 2 roof, 3 windshield
  b.prism(prof, [hwBase, hwBase, hwRoof, hwRoof], (i) => (i === 0 ? null : i === 2 ? S.paint() : S.glass()), S.glass());
}

function sedan(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const hw = 0.91;
  b.prism([[-2.4, 0.32], [2.4, 0.32], [2.46, 0.55], [2.32, 0.78], [0.95, 0.93], [-1.55, 0.98], [-2.34, 0.93], [-2.46, 0.58]],
    [hw, hw, hw, hw - 0.03, hw - 0.02, hw - 0.02, hw - 0.04, hw], () => S.paint(), S.paint());
  greenhouse(b, [[0.95, 0.92], [-1.55, 0.96], [-1.0, 1.42], [0.15, 1.44]], 0.85, 0.71);
  b.boxPair(-0.42, 0.97, 0.78, -0.3, 1.41, 0.84, S.paint()); // B pillar
  for (const x of [1.45, -1.45]) for (const z of [0.79, -0.79]) b.wheel(x, 0.33, z, 0.23);
  carDetails(b, 2.42, -2.44, hw, 0.68, 0.8, 0.82, 0.98);
  return b.build();
}

function suv(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const hw = 0.97;
  b.prism([[-2.4, 0.42], [2.4, 0.42], [2.46, 0.7], [2.32, 0.99], [1.15, 1.1], [-2.32, 1.13], [-2.44, 1.0], [-2.46, 0.6]],
    [hw, hw, hw, hw - 0.03, hw - 0.02, hw - 0.02, hw - 0.03, hw], () => S.paint(), S.paint());
  greenhouse(b, [[1.15, 1.09], [-2.3, 1.12], [-2.2, 1.76], [0.35, 1.78]], 0.92, 0.8);
  b.boxPair(-0.5, 1.11, 0.86, -0.36, 1.75, 0.9, S.paint());
  b.boxPair(-1.9, 1.78, 0.62, 0.1, 1.84, 0.68, S.fixed(C.trim)); // roof rails
  for (const x of [1.48, -1.5]) for (const z of [0.85, -0.85]) b.wheel(x, 0.38, z, 0.26);
  carDetails(b, 2.42, -2.45, hw, 0.84, 0.98, 1.02, 1.18);
  return b.build();
}

function pickup(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const hw = 1.0;
  b.prism([[-2.84, 0.46], [2.84, 0.46], [2.9, 0.74], [2.76, 1.08], [1.4, 1.17], [-2.84, 1.17]],
    [hw, hw, hw, hw - 0.03, hw - 0.02, hw], () => S.paint(), S.paint());
  greenhouse(b, [[1.4, 1.16], [-0.42, 1.16], [-0.42, 1.88], [0.6, 1.9]], 0.95, 0.83);
  // bed: dark floor, painted side walls and tailgate
  b.box(-2.78, 1.17, -0.88, -0.46, 1.19, 0.88, S.fixed(C.bed));
  b.boxPair(-2.84, 1.17, 0.9, -0.42, 1.46, 1.0, S.paint());
  b.box(-2.84, 1.17, -0.9, -2.74, 1.44, 0.9, S.paint());
  for (const x of [1.9, -1.82]) for (const z of [0.88, -0.88]) b.wheel(x, 0.39, z, 0.27);
  carDetails(b, 2.86, -2.86, hw, 0.9, 1.05, 1.2, 1.25);
  return b.build();
}

function compact(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const hw = 0.87;
  b.prism([[-1.98, 0.3], [1.98, 0.3], [2.04, 0.55], [1.9, 0.8], [0.75, 0.93], [-1.94, 0.98], [-2.04, 0.6]],
    [hw, hw, hw, hw - 0.03, hw - 0.02, hw - 0.02, hw], () => S.paint(), S.paint());
  greenhouse(b, [[0.75, 0.92], [-1.9, 0.97], [-1.78, 1.46], [-0.15, 1.49]], 0.82, 0.71);
  for (const x of [1.25, -1.28]) for (const z of [0.76, -0.76]) b.wheel(x, 0.3, z, 0.21);
  carDetails(b, 2.02, -2.03, hw, 0.68, 0.85, 0.65, 0.98);
  return b.build();
}

function van(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const hw = 1.01;
  const prof: [number, number][] = [[-2.98, 0.38], [2.98, 0.38], [3.02, 0.66], [2.84, 1.05], [2.0, 1.24], [1.38, 2.04], [0.95, 2.6], [-2.98, 2.6]];
  b.prism(prof, [hw, hw, hw, hw - 0.02, hw - 0.02, hw - 0.05, hw - 0.06, hw - 0.06], (i) => (i === 4 ? S.glass() : S.paint()), S.paint());
  b.boxPair(1.0, 1.3, hw - 0.04, 1.86, 1.95, hw + 0.005, S.glass()); // cab side windows
  b.box(-3.0, 1.4, -0.9, -2.97, 2.3, -0.05, S.glass()); // rear door windows
  b.box(-3.0, 1.4, 0.05, -2.97, 2.3, 0.9, S.glass());
  for (const x of [1.95, -1.85]) for (const z of [0.88, -0.88]) b.wheel(x, 0.36, z, 0.25);
  carDetails(b, 3.0, -3.0, hw, 0.85, 1.0, 1.6, 1.55);
  return b.build();
}

/** 40 ft city bus. Destination sign UVs span the front sign face (u to the viewer's right). */
function bus(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const hw = 1.275, L2 = 6.15;
  b.prism([[-L2, 0.36], [L2, 0.36], [L2 + 0.05, 0.9], [L2, 2.92], [L2 - 0.18, 3.16], [-L2 + 0.12, 3.16], [-L2, 2.96], [-L2 - 0.02, 0.5]],
    [hw, hw, hw, hw, hw - 0.05, hw - 0.05, hw, hw], () => S.paint(), S.paint());
  const o = hw + 0.012;
  b.boxPair(-5.75, 1.36, hw - 0.02, 4.45, 2.55, o, S.glass()); // passenger windows
  b.box(4.55, 0.5, hw - 0.02, 5.75, 2.6, o, S.glass()); // front door, right side
  b.boxPair(-L2, 0.96, hw - 0.02, L2, 1.24, o + 0.004, S.accent()); // livery band
  b.box(L2 - 0.02, 0.96, -hw + 0.05, L2 + 0.07, 1.24, hw - 0.05, S.accent());
  b.box(L2 - 0.02, 1.3, -hw + 0.1, L2 + 0.04, 2.6, hw - 0.1, S.glass()); // windshield
  b.box(-L2 - 0.03, 1.9, -hw + 0.2, -L2 + 0.02, 2.7, hw - 0.2, S.glass()); // rear window
  b.box(-2.6, 3.16, -0.92, 1.6, 3.46, 0.92, S.paint()); // roof HVAC pod
  // destination sign: dark housing plus an emissive face with atlas UVs
  b.box(L2 - 0.06, 2.64, -1.0, L2 + 0.02, 3.0, 1.0, S.fixed(C.sign));
  const sx = L2 + 0.03, sy0 = 2.67, sy1 = 2.97, sz = 0.96;
  b.quad([sx, sy0, sz], [sx, sy0, -sz], [sx, sy1, -sz], [sx, sy1, sz], [L2 - 1, 2.8, 0], S.fixed(C.sign, 3), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  b.boxPair(L2 - 0.02, 0.62, 0.78, L2 + 0.08, 0.82, 1.12, S.fixed(C.head, 1));
  b.boxPair(-L2 - 0.08, 0.75, 0.85, -L2 + 0.02, 1.15, 1.15, S.fixed(C.tail, 2));
  b.box(L2 - 0.05, 0.3, -hw, L2 + 0.12, 0.6, hw, S.fixed(C.trim));
  b.box(-L2 - 0.12, 0.3, -hw, -L2 + 0.05, 0.6, hw, S.fixed(C.trim));
  b.boxPair(L2 - 0.2, 2.2, hw + 0.02, L2 - 0.05, 2.45, hw + 0.3, S.fixed(C.trim)); // mirrors
  for (const x of [4.05, -3.15]) for (const z of [1.02, -1.02]) b.wheel(x, 0.5, z, 0.3, 10);
  return b.build();
}

export function buildVehicleGeometry(kind: VehicleKind): THREE.BufferGeometry {
  switch (kind) {
    case 'sedan': return sedan();
    case 'suv': return suv();
    case 'pickup': return pickup();
    case 'compact': return compact();
    case 'van': return van();
    case 'bus': return bus();
  }
}

/**
 * Mast-arm traffic signal (Arizona style). Pole at the origin; the arm runs along local +Z
 * (the approaching driver's left once placed); two three-lamp heads face local +X.
 */
export function buildSignalGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const pole = S.fixed(C.pole), housing = S.fixed(C.housing);
  // octagonal pole
  const segs = 8, r = 0.13, h = 6.6;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    b.quad([Math.cos(a0) * r, 0, Math.sin(a0) * r], [Math.cos(a1) * r, 0, Math.sin(a1) * r], [Math.cos(a1) * r, h, Math.sin(a1) * r], [Math.cos(a0) * r, h, Math.sin(a0) * r], [0, h / 2, 0], pole);
  }
  b.box(-0.18, 0, -0.18, 0.18, 0.5, 0.18, pole); // base
  b.box(-0.09, 6.12, -0.05, 0.09, 6.3, 7.4, pole); // mast arm
  b.box(-0.04, 6.3, -0.03, 0.04, 6.9, 1.2, pole); // arm brace
  for (const z of [3.6, 6.6]) {
    b.box(-0.17, 4.98, z - 0.21, 0.17, 6.06, z + 0.21, housing);
    b.box(-0.03, 6.06, z - 0.03, 0.03, 6.12, z + 0.03, housing);
    for (let k = 0; k < 3; k++) {
      const y = 5.86 - k * 0.34;
      b.curLamp = k;
      b.box(0.15, y - 0.12, z - 0.12, 0.2, y + 0.12, z + 0.12, S.fixed(k === 0 ? C.red : k === 1 ? C.amber : C.green));
      b.curLamp = -1;
      b.box(0.17, y + 0.12, z - 0.14, 0.34, y + 0.15, z + 0.14, housing); // visor
    }
  }
  return b.build(true);
}

export function triangleCount(g: THREE.BufferGeometry): number {
  return g.attributes.position.count / 3;
}
