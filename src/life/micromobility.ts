import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { patch } from '../engine/materials';
import { rng, type Vec2 } from '../world/geom';
import { Polyline } from './polyline';
import type { LifeContext, LifeData, LifeFrame, LifeSystem } from './types';

/**
 * Micromobility: Starship-style delivery robots on footways, plus e-scooter riders and cyclists.
 * Three InstancedMesh draw calls (robots, scooter riders, cyclists), all agents on the campus path graph.
 *
 * Starship note: in May 2026 Starship announced it is leaving US campuses; campus delivery continues
 * "through the 2026-27 back-to-school season" and ASU's end date is unconfirmed. The robots are behind the
 * `robots` option (default true) so they can be switched off once the service ends.
 *
 * ASU walk-only zones (cfo.asu.edu/walk-only-zones): Mon-Fri 8:00-17:00 no riding on campus footways except
 * shared paths (Forest Mall, Goldwater Mall). During that window riders are kept on cycleways and roads.
 */

/** Colours the style guide does not name yet (candidates for EXTENDED in styleGuide.ts). */
export const LIFE_COLORS = {
  ROBOT_WHITE: '#ECEBE6',
  ROBOT_LID: '#DEDDD8',
  ROBOT_BLACK: '#1E1F21',
  FLAG_ORANGE: '#F26A1B',
  BIRD_BLACK: '#232426',
  BIRD_ORANGE: '#EE7A24',
  TIRE: '#19191A',
  METAL: '#8E9194',
  DARK_METAL: '#3A3B3D',
  HEADLIGHT: '#FFF4DC',
  TAILLIGHT: '#E0281E',
  AMBER: '#FFB347',
  DENIM: '#3D4E6B',
  HAIR: '#2A1F1A',
  SHOE: '#2B2B2E',
  BIN: '#4A564C',
  BIN_LID: '#6B766D',
  CAR_GLASS: '#26323A',
  PAINT_WHITE: EXTENDED.WHITE_TRIM,
} as const;

export const SHIRT_COLORS = [PALETTE.ASU_MAROON, PALETTE.ASU_GOLD, EXTENDED.WHITE_TRIM, '#2F4F7F', '#5A6B4A', '#B8B2A6', '#1F1F22', '#C8553D', '#6C8EAD'];
export const SKIN_COLORS = ['#F1C9A5', '#E0AC80', '#C68E62', '#8D5A3B', '#5C3A27'];
export const BIKE_COLORS = ['#1E1F21', '#C7372F', '#2F5C8A', '#D9D9D4', PALETTE.ASU_MAROON, '#3F6E4E', '#7E8A93'];

// ---------------------------------------------------------------------------------------------
// Low-poly geometry builder (vertex colours + per-vertex tint mask / glow / sway)
// ---------------------------------------------------------------------------------------------

/** mask: 0 keep vertex colour, 1 tint A (vehicle), 2 tint B (shirt), 3 tint C (skin). glow: emissive weight. */
export interface PartOpts {
  mask?: number;
  glow?: number;
  sway?: number | ((x: number, y: number, z: number) => number);
  rx?: number;
  ry?: number;
  rz?: number;
}
export type Num3 = [number, number, number];
type FaceStyle = (nx: number, ny: number, nz: number) => { color: string; mask: number } | null;

const _bm = new THREE.Matrix4();
const _bq = new THREE.Quaternion();
const _be = new THREE.Euler();
const _bv = new THREE.Vector3();
const _bs = new THREE.Vector3();
const _bc = new THREE.Color();
const _bn = new THREE.Matrix3();
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const COS8 = Math.cos(Math.PI / 8);

/** Collects primitives into one non-indexed geometry with the attributes the life material reads. */
export class LowPolyBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private mask: number[] = [];
  private glow: number[] = [];
  private sway: number[] = [];

  private xf(x: number, y: number, z: number, sx: number, sy: number, sz: number, o: PartOpts): THREE.Matrix4 {
    return _bm.compose(_bv.set(x, y, z), _bq.setFromEuler(_be.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0)), _bs.set(sx, sy, sz));
  }

  add(geom: THREE.BufferGeometry, matrix: THREE.Matrix4, color: string, o: PartOpts = {}, face?: FaceStyle): this {
    const g = geom.index ? geom.toNonIndexed() : geom.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.applyMatrix4(matrix);
    g.computeVertexNormals();
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    _bc.set(color);
    const baseR = _bc.r, baseG = _bc.g, baseB = _bc.b;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
      let r = baseR, gg = baseG, b = baseB, mk = o.mask ?? 0;
      if (face) {
        const st = face(nx, ny, nz);
        if (st) { _bc.set(st.color); r = _bc.r; gg = _bc.g; b = _bc.b; mk = st.mask; }
      }
      this.pos.push(x, y, z);
      this.nor.push(nx, ny, nz);
      this.col.push(r, gg, b);
      this.mask.push(mk);
      this.glow.push(o.glow ?? 0);
      this.sway.push(typeof o.sway === 'function' ? o.sway(x, y, z) : (o.sway ?? 0));
    }
    g.dispose();
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, color: string, o: PartOpts = {}): this {
    return this.add(UNIT_BOX, this.xf(x, y, z, w, h, d, o), color, o);
  }

  /** Octagonal prism fitted to a w x d footprint: a box with chamfered vertical edges. taper < 1 narrows the top. */
  prism(w: number, h: number, d: number, x: number, y: number, z: number, color: string, o: PartOpts & { taper?: number } = {}): this {
    const g = new THREE.CylinderGeometry(o.taper ?? 1, 1, 1, 8, 1, false, Math.PI / 8);
    this.add(g, this.xf(x, y, z, w / 2 / COS8, h, d / 2 / COS8, o), color, o);
    g.dispose();
    return this;
  }

  /** Cylinder with its axis along Y. */
  cyl(r: number, h: number, seg: number, x: number, y: number, z: number, color: string, o: PartOpts = {}): this {
    const g = new THREE.CylinderGeometry(1, 1, 1, seg);
    this.add(g, this.xf(x, y, z, r, h, r, o), color, o);
    g.dispose();
    return this;
  }

  /** Solid wheel with its axle along X. */
  wheel(r: number, w: number, x: number, y: number, z: number, color: string, seg = 8): this {
    const g = new THREE.CylinderGeometry(1, 1, 1, seg);
    this.add(g, this.xf(x, y, z, r, w, r, { rz: Math.PI / 2 }), color);
    g.dispose();
    return this;
  }

  /** Thin ring (bicycle tyre) with its axle along X. */
  ring(r: number, tube: number, x: number, y: number, z: number, color: string): this {
    const g = new THREE.TorusGeometry(r, tube, 3, 12);
    this.add(g, this.xf(x, y, z, 1, 1, 1, { ry: Math.PI / 2 }), color);
    g.dispose();
    return this;
  }

  /** A w x h box stretched from a to b (limbs, frame tubes, poles). */
  seg(a: Num3, b: Num3, w: number, h: number, color: string, o: PartOpts = {}): this {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) return this;
    const zx = dx / len, zy = dy / len, zz = dz / len;
    // x = up cross z
    let xx = zz, xy = 0, xz = -zx;
    let xl = Math.hypot(xx, xz);
    if (xl < 1e-5) { xx = 1; xz = 0; xl = 1; }
    xx /= xl; xz /= xl;
    // y = z cross x
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(xx, xy, xz), new THREE.Vector3(yx, yy, yz), new THREE.Vector3(zx, zy, zz));
    m.scale(new THREE.Vector3(w, h, len));
    m.setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    return this.add(UNIT_BOX, m, color, o);
  }

  /** Side profile (forward along +Z, points as [z, y]) extruded across X to the given width. */
  profile(pts: [number, number][], width: number, color: string, o: PartOpts = {}, face?: FaceStyle): this {
    const shape = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, steps: 1 });
    g.translate(0, 0, -width / 2);
    g.rotateY(-Math.PI / 2);
    this.add(g, _bm.identity(), color, o, face);
    g.dispose();
    return this;
  }

  /** Append an already built geometry (from build()) transformed by m. */
  append(src: THREE.BufferGeometry, m: THREE.Matrix4): this {
    _bn.getNormalMatrix(m);
    const p = src.attributes.position as THREE.BufferAttribute;
    const n = src.attributes.normal as THREE.BufferAttribute;
    const c = src.attributes.color as THREE.BufferAttribute;
    const mk = src.attributes.aMask as THREE.BufferAttribute;
    const gl = src.attributes.aGlow as THREE.BufferAttribute;
    const sw = src.attributes.aSway as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      _bv.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(_bv.x, _bv.y, _bv.z);
      _bv.fromBufferAttribute(n, i).applyMatrix3(_bn).normalize();
      this.nor.push(_bv.x, _bv.y, _bv.z);
      this.col.push(c.getX(i), c.getY(i), c.getZ(i));
      this.mask.push(mk.getX(i));
      this.glow.push(gl.getX(i));
      this.sway.push(sw.getX(i));
    }
    return this;
  }

  get vertexCount(): number { return this.pos.length / 3; }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMask', new THREE.Float32BufferAttribute(this.mask, 1));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 1));
    g.setAttribute('aSway', new THREE.Float32BufferAttribute(this.sway, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/**
 * Shared life material: vertex colours, per-instance tints (aTintA/B/C chosen by the per-vertex mask),
 * emissive lights scaled by uNight, flag flutter and a tiny body bob when animated. Goes through patch()
 * so it gets the campus height fog and detail noise.
 */
export function createLifeMaterial(key: string, animated: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74, metalness: 0.04, envMapIntensity: 0.5 });
  patch(mat, {
    key,
    uniforms: { uGlowDay: { value: animated ? 0.12 : 0 }, uBob: { value: animated ? 1 : 0 } },
    vertexDecl: /* glsl */ `
attribute float aMask;
attribute float aGlow;
attribute float aSway;
uniform float uTime;
uniform float uBob;
#ifdef USE_INSTANCING
attribute vec3 aTintA;
attribute vec3 aTintB;
attribute vec3 aTintC;
attribute float aPhase;
#endif
varying vec3 vTint;
varying float vTintMix;
varying float vGlow;`,
    vertexPre: /* glsl */ `
#ifdef USE_INSTANCING
{
  float ph = aPhase * 6.2831;
  transformed.x += aSway * 0.35 * sin(uTime * 7.5 + ph - aSway * 14.0) * uBob;
  transformed.y += sin(uTime * 13.0 + ph * 3.0) * 0.004 * uBob;
}
#endif`,
    vertexMain: /* glsl */ `
vGlow = aGlow;
#ifdef USE_INSTANCING
vTintMix = step(0.5, aMask);
vTint = aMask < 1.5 ? aTintA : (aMask < 2.5 ? aTintB : aTintC);
#else
vTintMix = 0.0;
vTint = vec3(0.0);
#endif`,
    fragmentDecl: 'uniform float uGlowDay;\nvarying vec3 vTint;\nvarying float vTintMix;\nvarying float vGlow;',
    diffuse: /* glsl */ `
diffuseColor.rgb = mix(diffuseColor.rgb, vTint, vTintMix);
diffuseColor.rgb *= 1.0 + (asuNoise(vWPos.xz * 3.1 + vWPos.y) - 0.5) * 0.05 * uDetail;`,
    emissive: 'totalEmissiveRadiance += vColor.rgb * vGlow * (uGlowDay + uNight * 1.6);',
  });
  return mat;
}

/** InstancedMesh with the per-instance tint/phase attributes allocated, count 0, no shadows. */
export function makeInstanced(geom: THREE.BufferGeometry, mat: THREE.Material, max: number, name: string): THREE.InstancedMesh {
  const cap = Math.max(1, max);
  geom.setAttribute('aTintA', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
  geom.setAttribute('aTintB', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
  geom.setAttribute('aTintC', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
  geom.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(cap), 1));
  const mesh = new THREE.InstancedMesh(geom, mat, cap);
  mesh.name = name;
  mesh.count = 0;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  return mesh;
}

/** Writes colour hex into a vec3 attribute slot (build time or when slots are repacked). */
export function writeColor(arr: Float32Array, i: number, hex: string): void {
  _bc.set(hex);
  arr[i * 3] = _bc.r; arr[i * 3 + 1] = _bc.g; arr[i * 3 + 2] = _bc.b;
}

// ---------------------------------------------------------------------------------------------
// Vehicle and figure templates (metres, local +Z forward, origin on the ground)
// ---------------------------------------------------------------------------------------------

/** Starship-style robot: 0.70 m long, 0.57 m wide, 0.55 m tall body, six wheels, orange flag on a thin pole. */
export function robotGeometry(): THREE.BufferGeometry {
  const C = LIFE_COLORS;
  const b = new LowPolyBuilder();
  for (const x of [-0.255, 0.255]) for (const z of [-0.24, 0, 0.24]) b.wheel(0.1, 0.07, x, 0.1, z, C.TIRE, 8);
  b.prism(0.55, 0.12, 0.68, 0, 0.22, 0, C.ROBOT_BLACK);
  b.prism(0.57, 0.2, 0.7, 0, 0.38, 0, C.ROBOT_WHITE);
  b.prism(0.57, 0.07, 0.7, 0, 0.515, 0, C.ROBOT_LID, { taper: 0.9 });
  b.box(0.3, 0.035, 0.012, 0, 0.43, 0.352, C.HEADLIGHT, { glow: 1 });
  b.box(0.07, 0.03, 0.012, 0.17, 0.42, -0.352, C.TAILLIGHT, { glow: 1 });
  b.box(0.07, 0.03, 0.012, -0.17, 0.42, -0.352, C.TAILLIGHT, { glow: 1 });
  // flag pole from the rear-left corner of the lid, about 1.6 m above the ground
  const px = 0.2, pz = -0.27;
  b.seg([px, 0.54, pz], [px, 1.6, pz], 0.014, 0.014, C.DARK_METAL);
  b.box(0.03, 0.03, 0.03, px, 1.615, pz, C.FLAG_ORANGE, { glow: 0.8 });
  // pennant streams backwards and flutters (sway weight = distance from the pole)
  b.box(0.006, 0.16, 0.26, px, 1.5, pz - 0.13, C.FLAG_ORANGE, { sway: (_x, _y, z) => Math.max(0, pz - z), glow: 0.15 });
  return b.build();
}

/** Bird-style e-scooter. Deck, stem and fender take tint A. */
export function addScooter(b: LowPolyBuilder, withLights: boolean): void {
  const C = LIFE_COLORS;
  const glow = withLights ? 1 : 0;
  b.box(0.17, 0.06, 0.74, 0, 0.13, 0, C.BIRD_BLACK, { mask: 1 });
  b.box(0.1, 0.03, 0.22, 0, 0.27, -0.42, C.BIRD_BLACK, { mask: 1 });
  b.wheel(0.125, 0.06, 0, 0.125, 0.43, C.TIRE, 10);
  b.wheel(0.125, 0.06, 0, 0.125, -0.43, C.TIRE, 10);
  b.seg([0, 0.14, 0.42], [0, 1.08, 0.33], 0.05, 0.05, C.BIRD_BLACK, { mask: 1 });
  b.box(0.52, 0.035, 0.035, 0, 1.08, 0.33, C.DARK_METAL);
  b.box(0.06, 0.045, 0.025, 0, 0.92, 0.385, C.HEADLIGHT, { glow });
  b.box(0.07, 0.025, 0.02, 0, 0.27, -0.54, C.TAILLIGHT, { glow });
}

export function scooterGeometry(withLights = false): THREE.BufferGeometry {
  const b = new LowPolyBuilder();
  addScooter(b, withLights);
  return b.build();
}

/** Standing scooter rider: shirt = tint B, skin = tint C, about 1.78 m tall including the deck. */
export function scooterRiderGeometry(): THREE.BufferGeometry {
  const C = LIFE_COLORS;
  const b = new LowPolyBuilder();
  addScooter(b, true);
  const footF: Num3 = [0.05, 0.17, 0.14], footB: Num3 = [-0.05, 0.17, -0.16];
  const hipL: Num3 = [0.09, 1.0, -0.02], hipR: Num3 = [-0.09, 1.0, -0.02];
  b.box(0.1, 0.07, 0.24, footF[0], 0.19, footF[2] + 0.04, C.SHOE);
  b.box(0.1, 0.07, 0.24, footB[0], 0.19, footB[2] + 0.04, C.SHOE);
  b.seg([footF[0], 0.2, footF[2]], [0.08, 0.6, 0.06], 0.12, 0.13, C.DENIM);
  b.seg([0.08, 0.6, 0.06], hipL, 0.14, 0.15, C.DENIM);
  b.seg([footB[0], 0.2, footB[2]], [-0.08, 0.6, -0.06], 0.12, 0.13, C.DENIM);
  b.seg([-0.08, 0.6, -0.06], hipR, 0.14, 0.15, C.DENIM);
  b.box(0.32, 0.16, 0.2, 0, 1.0, -0.02, C.DENIM);
  b.seg([0, 1.0, -0.02], [0, 1.5, 0.06], 0.36, 0.22, C.HAIR, { mask: 2 });
  b.box(0.3, 0.36, 0.14, 0, 1.3, -0.17, C.SHOE); // backpack
  b.prism(0.18, 0.22, 0.2, 0, 1.66, 0.08, C.HAIR, { mask: 3 });
  b.prism(0.19, 0.06, 0.21, 0, 1.79, 0.07, C.HAIR);
  for (const s of [1, -1]) {
    const sh: Num3 = [0.2 * s, 1.46, 0.06], el: Num3 = [0.23 * s, 1.22, 0.18], gr: Num3 = [0.24 * s, 1.08, 0.33];
    b.seg(sh, el, 0.09, 0.09, C.HAIR, { mask: 2 });
    b.seg(el, gr, 0.075, 0.075, C.HAIR, { mask: 3 });
  }
  return b.build();
}

/** City bike, frame = tint A. Wheels are thin rings so the silhouette reads as a bicycle. */
export function addBike(b: LowPolyBuilder, withLights: boolean): void {
  const C = LIFE_COLORS;
  const R: Num3 = [0, 0.34, -0.52], F: Num3 = [0, 0.34, 0.52], B: Num3 = [0, 0.3, -0.02];
  const S: Num3 = [0, 0.9, -0.2], T: Num3 = [0, 0.84, -0.17], H1: Num3 = [0, 0.86, 0.36], H0: Num3 = [0, 0.7, 0.4];
  b.ring(0.33, 0.022, R[0], R[1], R[2], C.TIRE);
  b.ring(0.33, 0.022, F[0], F[1], F[2], C.TIRE);
  const t = 0.035;
  b.seg(B, S, t, t, C.BIRD_BLACK, { mask: 1 });
  b.seg(T, H1, t, t, C.BIRD_BLACK, { mask: 1 });
  b.seg(B, H0, t, t, C.BIRD_BLACK, { mask: 1 });
  b.seg(R, B, 0.025, 0.025, C.BIRD_BLACK, { mask: 1 });
  b.seg(R, T, 0.025, 0.025, C.BIRD_BLACK, { mask: 1 });
  b.seg(H0, H1, 0.045, 0.045, C.BIRD_BLACK, { mask: 1 });
  b.seg(H0, F, 0.03, 0.03, C.METAL);
  b.seg(H1, [0, 0.99, 0.33], 0.03, 0.03, C.METAL);
  b.box(0.52, 0.03, 0.03, 0, 0.99, 0.33, C.DARK_METAL);
  b.box(0.13, 0.045, 0.26, 0, 0.93, -0.22, C.SHOE);
  b.seg([0.09, 0.2, 0.1], [-0.09, 0.4, -0.14], 0.03, 0.03, C.DARK_METAL); // crank line
  const glow = withLights ? 1 : 0;
  b.box(0.06, 0.05, 0.03, 0, 0.88, 0.42, C.HEADLIGHT, { glow });
  b.box(0.05, 0.04, 0.02, 0, 0.82, -0.32, C.TAILLIGHT, { glow });
}

export function bikeGeometry(withLights = false): THREE.BufferGeometry {
  const b = new LowPolyBuilder();
  addBike(b, withLights);
  return b.build();
}

/** Seated cyclist in a static pedalling pose (one pedal down, one up), leaning forward. */
export function cyclistGeometry(): THREE.BufferGeometry {
  const C = LIFE_COLORS;
  const b = new LowPolyBuilder();
  addBike(b, true);
  const hipL: Num3 = [0.09, 0.98, -0.18], hipR: Num3 = [-0.09, 0.98, -0.18];
  const kneeL: Num3 = [0.11, 0.62, 0.14], kneeR: Num3 = [-0.11, 0.8, 0.08];
  const pedL: Num3 = [0.11, 0.22, 0.12], pedR: Num3 = [-0.11, 0.4, -0.15];
  b.seg(hipL, kneeL, 0.14, 0.15, C.DENIM);
  b.seg(kneeL, pedL, 0.12, 0.12, C.DENIM);
  b.seg(hipR, kneeR, 0.14, 0.15, C.DENIM);
  b.seg(kneeR, pedR, 0.12, 0.12, C.DENIM);
  b.box(0.1, 0.07, 0.24, pedL[0], pedL[1], pedL[2] + 0.04, C.SHOE);
  b.box(0.1, 0.07, 0.24, pedR[0], pedR[1], pedR[2] + 0.04, C.SHOE);
  b.box(0.32, 0.16, 0.22, 0, 0.98, -0.18, C.DENIM);
  b.seg([0, 0.98, -0.18], [0, 1.44, 0.06], 0.36, 0.22, C.HAIR, { mask: 2 });
  b.box(0.3, 0.34, 0.14, 0, 1.26, -0.24, C.SHOE, { rx: -0.45 }); // backpack
  b.prism(0.18, 0.22, 0.2, 0, 1.58, 0.17, C.HAIR, { mask: 3 });
  b.prism(0.19, 0.06, 0.21, 0, 1.71, 0.16, C.HAIR);
  for (const s of [1, -1]) {
    const sh: Num3 = [0.19 * s, 1.41, 0.05], el: Num3 = [0.22 * s, 1.18, 0.2], gr: Num3 = [0.24 * s, 0.99, 0.33];
    b.seg(sh, el, 0.09, 0.09, C.HAIR, { mask: 2 });
    b.seg(el, gr, 0.075, 0.075, C.HAIR, { mask: 3 });
  }
  return b.build();
}

// ---------------------------------------------------------------------------------------------
// Path graph
// ---------------------------------------------------------------------------------------------

export const ROBOT_KINDS: ReadonlySet<string> = new Set(['footway', 'pedestrian', 'path', 'palmwalk']);
export const ROAD_KINDS: ReadonlySet<string> = new Set(['primary', 'secondary', 'tertiary', 'residential', 'service', 'unclassified', 'living_street']);
/** Named campus malls that stay shared (bikes and scooters allowed) during walk-only hours. */
const SHARED_NAMES = /forest mall|goldwater mall/i;
export const CLS_FOOT = 0, CLS_CYCLE = 1, CLS_ROAD = 2;

const LIFT: Record<string, number> = { palmwalk: 0.2, pedestrian: 0.16, footway: 0.13, path: 0.13, cycleway: 0.13 };

/** True during ASU walk-only hours: Monday-Friday (day 1..5, 0 = Sunday), 8:00 to 17:00 clock time. */
export function isWalkOnly(clock: number, day: number): boolean {
  const c = ((clock % 86400) + 86400) % 86400;
  return day >= 1 && day <= 5 && c >= 8 * 3600 && c < 17 * 3600;
}

export interface Net {
  n: number;
  nx: Float64Array;
  nz: Float64Array;
  e: number;
  ea: Int32Array;
  eb: Int32Array;
  elen: Float64Array;
  eline: Polyline[];
  ekind: string[];
  ename: (string | null)[];
  ewidth: Float32Array;
  ecls: Uint8Array;
  eshared: Uint8Array;
  elift: Float32Array;
  /** start tangent (x, z), end tangent (x, z) per edge, in forward direction */
  et: Float32Array;
  /** edge midpoints */
  emx: Float32Array;
  emz: Float32Array;
  adjStart: Int32Array;
  adj: Int32Array;
  comp: Int32Array;
}

function classify(kind: string): number {
  if (kind === 'cycleway') return CLS_CYCLE;
  if (ROAD_KINDS.has(kind)) return CLS_ROAD;
  return CLS_FOOT;
}

/**
 * OSM sidewalks often stop a metre short of the next way, or meet it in the middle of a segment.
 * Dangling run ends are snapped to the nearest vertex of another run within tol, otherwise onto the
 * nearest segment interior (which gets a new shared vertex). Never mutates the source point arrays.
 */
function snapRuns(runs: { pts: Vec2[] }[], tol: number): void {
  const cell = 8;
  const ci = (v: number) => Math.floor(v / cell) + 32768;
  const key = (p: Vec2) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
  const countUses = () => {
    const uses = new Map<string, number>();
    for (const r of runs) for (const p of r.pts) uses.set(key(p), (uses.get(key(p)) ?? 0) + 1);
    return uses;
  };
  // pass 1: dangling end -> nearest vertex of another run
  const verts = new Map<number, number[]>();
  runs.forEach((r, ri) => r.pts.forEach((p, pi) => {
    const k = ci(p[0]) * 65536 + ci(p[1]);
    let l = verts.get(k);
    if (!l) { l = []; verts.set(k, l); }
    l.push(ri, pi);
  }));
  let uses = countUses();
  runs.forEach((r, ri) => {
    for (const end of [0, r.pts.length - 1]) {
      const p = r.pts[end];
      if ((uses.get(key(p)) ?? 0) > 1) continue;
      let best: Vec2 | null = null, bd = tol;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const l = verts.get((ci(p[0]) + dx) * 65536 + ci(p[1]) + dz);
        if (!l) continue;
        for (let i = 0; i < l.length; i += 2) {
          if (l[i] === ri) continue;
          const q = runs[l[i]].pts[l[i + 1]];
          const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (d < bd && d > 1e-6) { bd = d; best = q; }
        }
      }
      if (best) r.pts[end] = [best[0], best[1]];
    }
  });
  // pass 2: still dangling end -> projection onto another run's segment (T-junction)
  uses = countUses();
  const segs = new Map<number, number[]>();
  runs.forEach((r, ri) => {
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      const x0 = ci(Math.min(ax, bx) - tol), x1 = ci(Math.max(ax, bx) + tol);
      const z0 = ci(Math.min(az, bz) - tol), z1 = ci(Math.max(az, bz) + tol);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 2500) continue;
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const k = x * 65536 + z;
        let l = segs.get(k);
        if (!l) { l = []; segs.set(k, l); }
        l.push(ri, i);
      }
    }
  });
  const inserts = new Map<number, { seg: number; t: number; p: Vec2 }[]>();
  runs.forEach((r, ri) => {
    for (const end of [0, r.pts.length - 1]) {
      const p = r.pts[end];
      if ((uses.get(key(p)) ?? 0) > 1) continue;
      const l = segs.get(ci(p[0]) * 65536 + ci(p[1]));
      if (!l) continue;
      let bd = tol, hit: { run: number; seg: number; t: number; p: Vec2 } | null = null;
      for (let i = 0; i < l.length; i += 2) {
        if (l[i] === ri) continue;
        const pts = runs[l[i]].pts, s = l[i + 1];
        const [ax, az] = pts[s], [bx, bz] = pts[s + 1];
        const sx = bx - ax, sz = bz - az, l2 = sx * sx + sz * sz;
        if (l2 < 1e-6) continue;
        const t = ((p[0] - ax) * sx + (p[1] - az) * sz) / l2;
        if (t <= 0.001 || t >= 0.999) continue;
        const qx = ax + sx * t, qz = az + sz * t;
        const d = Math.hypot(qx - p[0], qz - p[1]);
        if (d < bd) { bd = d; hit = { run: l[i], seg: s, t, p: [Math.round(qx * 10) / 10, Math.round(qz * 10) / 10] }; }
      }
      if (!hit) continue;
      r.pts[end] = [hit.p[0], hit.p[1]];
      let list = inserts.get(hit.run);
      if (!list) { list = []; inserts.set(hit.run, list); }
      list.push({ seg: hit.seg, t: hit.t, p: hit.p });
    }
  });
  for (const [ri, list] of inserts) {
    list.sort((a, b) => a.seg - b.seg || a.t - b.t);
    const src = runs[ri].pts, out: Vec2[] = [];
    let k = 0;
    for (let i = 0; i < src.length; i++) {
      out.push(src[i]);
      while (k < list.length && list[k].seg === i) out.push(list[k++].p);
    }
    runs[ri].pts = out;
  }
}

/** Splits accepted ways at shared vertices into a node/edge graph, clipped to the world bounds. */
export function buildNet(paths: LifeContext['paths'], accept: (kind: string) => boolean, bounds: LifeContext['bounds'], margin = 3): Net {
  const inB = (p: Vec2) => p[0] > bounds.minX + margin && p[0] < bounds.maxX - margin && p[1] > bounds.minZ + margin && p[1] < bounds.maxZ - margin;
  const runs: { pts: Vec2[]; kind: string; name: string | null; width: number }[] = [];
  for (const p of paths) {
    if (!accept(p.kind) || p.pts.length < 2) continue;
    let cur: Vec2[] = [];
    for (const q of p.pts) {
      if (inB(q)) cur.push(q);
      else { if (cur.length >= 2) runs.push({ pts: cur, kind: p.kind, name: p.name, width: p.width }); cur = []; }
    }
    if (cur.length >= 2) runs.push({ pts: cur, kind: p.kind, name: p.name, width: p.width });
  }
  snapRuns(runs, 2.0);
  const key = (p: Vec2) => `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
  const uses = new Map<string, number>();
  for (const r of runs) {
    for (let i = 0; i < r.pts.length; i++) {
      const k = key(r.pts[i]);
      uses.set(k, (uses.get(k) ?? 0) + (i === 0 || i === r.pts.length - 1 ? 2 : 1));
    }
  }
  const ids = new Map<string, number>();
  const nxs: number[] = [], nzs: number[] = [];
  const nodeOf = (p: Vec2) => {
    const k = key(p);
    let id = ids.get(k);
    if (id === undefined) { id = nxs.length; ids.set(k, id); nxs.push(p[0]); nzs.push(p[1]); }
    return id;
  };
  const ea: number[] = [], eb: number[] = [], lines: Polyline[] = [], kinds: string[] = [], names: (string | null)[] = [], widths: number[] = [];
  for (const r of runs) {
    let start = 0;
    for (let i = 1; i < r.pts.length; i++) {
      if (i !== r.pts.length - 1 && (uses.get(key(r.pts[i])) ?? 0) <= 1) continue;
      const seg: Vec2[] = [];
      for (let k = start; k <= i; k++) {
        const q = r.pts[k];
        const last = seg[seg.length - 1];
        if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 0.05) seg.push(q);
      }
      start = i;
      if (seg.length < 2) continue;
      const line = new Polyline(seg);
      if (line.length < 0.3) continue;
      ea.push(nodeOf(seg[0])); eb.push(nodeOf(seg[seg.length - 1]));
      lines.push(line); kinds.push(r.kind); names.push(r.name); widths.push(r.width);
    }
  }
  const N = nxs.length, E = ea.length;
  const net: Net = {
    n: N, nx: Float64Array.from(nxs), nz: Float64Array.from(nzs), e: E,
    ea: Int32Array.from(ea), eb: Int32Array.from(eb), elen: new Float64Array(E), eline: lines, ekind: kinds, ename: names,
    ewidth: Float32Array.from(widths), ecls: new Uint8Array(E), eshared: new Uint8Array(E), elift: new Float32Array(E),
    et: new Float32Array(E * 4), emx: new Float32Array(E), emz: new Float32Array(E),
    adjStart: new Int32Array(N + 1), adj: new Int32Array(E * 2), comp: new Int32Array(N).fill(-1),
  };
  const s = new Float64Array(4);
  for (let e = 0; e < E; e++) {
    const l = lines[e];
    net.elen[e] = l.length;
    net.ecls[e] = classify(kinds[e]);
    net.eshared[e] = net.ecls[e] !== CLS_FOOT || (names[e] !== null && SHARED_NAMES.test(names[e] as string)) ? 1 : 0;
    net.elift[e] = LIFT[kinds[e]] ?? 0.12;
    l.sample(0, s); net.et[e * 4] = s[2]; net.et[e * 4 + 1] = s[3];
    l.sample(l.length, s); net.et[e * 4 + 2] = s[2]; net.et[e * 4 + 3] = s[3];
    l.sample(l.length / 2, s); net.emx[e] = s[0]; net.emz[e] = s[1];
  }
  const deg = new Int32Array(N);
  for (let e = 0; e < E; e++) { deg[net.ea[e]]++; deg[net.eb[e]]++; }
  for (let i = 0; i < N; i++) net.adjStart[i + 1] = net.adjStart[i] + deg[i];
  const fill = net.adjStart.slice(0, N);
  for (let e = 0; e < E; e++) { net.adj[fill[net.ea[e]]++] = e; net.adj[fill[net.eb[e]]++] = e; }
  // connected components
  let c = 0;
  const stack: number[] = [];
  for (let i = 0; i < N; i++) {
    if (net.comp[i] >= 0) continue;
    net.comp[i] = c; stack.push(i);
    while (stack.length) {
      const u = stack.pop() as number;
      for (let k = net.adjStart[u]; k < net.adjStart[u + 1]; k++) {
        const e = net.adj[k];
        const v = net.ea[e] === u ? net.eb[e] : net.ea[e];
        if (net.comp[v] < 0) { net.comp[v] = c; stack.push(v); }
      }
    }
    c++;
  }
  return net;
}

/** A* on the net with preallocated typed arrays (no allocation per route). */
export class Router {
  private g: Float64Array;
  private came: Int32Array;
  private seen: Int32Array;
  private done: Int32Array;
  private hn: Int32Array;
  private hk: Float64Array;
  private hs = 0;
  private stamp = 0;
  constructor(private net: Net) {
    const N = Math.max(1, net.n), cap = net.e * 2 + N + 16;
    this.g = new Float64Array(N); this.came = new Int32Array(N); this.seen = new Int32Array(N); this.done = new Int32Array(N);
    this.hn = new Int32Array(cap); this.hk = new Float64Array(cap);
  }
  private push(n: number, k: number): boolean {
    if (this.hs >= this.hn.length) return false;
    let i = this.hs++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.hk[p] <= k) break;
      this.hn[i] = this.hn[p]; this.hk[i] = this.hk[p]; i = p;
    }
    this.hn[i] = n; this.hk[i] = k;
    return true;
  }
  private pop(): number {
    const top = this.hn[0];
    const n = this.hn[--this.hs], k = this.hk[this.hs];
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= this.hs) break;
      if (c + 1 < this.hs && this.hk[c + 1] < this.hk[c]) c++;
      if (this.hk[c] >= k) break;
      this.hn[i] = this.hn[c]; this.hk[i] = this.hk[c]; i = c;
    }
    this.hn[i] = n; this.hk[i] = k;
    return top;
  }
  /** Fills outE/outD with the edge sequence from s to t. Returns the number of edges, or -1. */
  route(s: number, t: number, outE: Int32Array, outD: Int8Array): number {
    const net = this.net;
    if (s === t || s < 0 || t < 0 || net.comp[s] !== net.comp[t]) return -1;
    const st = ++this.stamp;
    this.hs = 0;
    const tx = net.nx[t], tz = net.nz[t];
    this.g[s] = 0; this.seen[s] = st; this.came[s] = -1;
    this.push(s, Math.hypot(net.nx[s] - tx, net.nz[s] - tz));
    while (this.hs > 0) {
      const u = this.pop();
      if (this.done[u] === st) continue;
      this.done[u] = st;
      if (u === t) break;
      for (let k = net.adjStart[u]; k < net.adjStart[u + 1]; k++) {
        const e = net.adj[k];
        const v = net.ea[e] === u ? net.eb[e] : net.ea[e];
        if (v === u || this.done[v] === st) continue;
        const ng = this.g[u] + net.elen[e];
        if (this.seen[v] !== st || ng < this.g[v]) {
          this.seen[v] = st; this.g[v] = ng; this.came[v] = e;
          if (!this.push(v, ng + Math.hypot(net.nx[v] - tx, net.nz[v] - tz))) return -1;
        }
      }
    }
    if (this.done[t] !== st) return -1;
    let n = 0, v = t;
    while (v !== s) {
      if (n >= outE.length) return -1;
      const e = this.came[v];
      const u = net.ea[e] === v ? net.eb[e] : net.ea[e];
      outE[n] = e; outD[n] = net.ea[e] === u ? 1 : -1;
      n++; v = u;
    }
    for (let i = 0, j = n - 1; i < j; i++, j--) {
      const te = outE[i]; outE[i] = outE[j]; outE[j] = te;
      const td = outD[i]; outD[i] = outD[j]; outD[j] = td;
    }
    return n;
  }
}

// ---------------------------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------------------------

interface Mover {
  active: boolean;
  edge: number;
  dir: number;
  d: number;
  next: number;
  nextDir: number;
  speed: number;
  vmax: number;
  lat: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  roll: number;
  vis: number;
  slot: number;
  phase: number;
}
interface Robot extends Mover {
  route: Int32Array;
  routeDir: Int8Array;
  routeLen: number;
  routeIdx: number;
  dwell: number;
  node: number;
  toFood: boolean;
}
interface Rider extends Mover {
  bike: boolean;
  stuck: boolean;
}

function newMover(): Mover {
  return { active: false, edge: -1, dir: 1, d: 0, next: -1, nextDir: 1, speed: 0, vmax: 5, lat: 0, x: 0, y: 0, z: 0, yaw: 0, roll: 0, vis: 0, slot: -1, phase: 0 };
}

export interface MicromobilityOptions {
  /** Starship robots on/off (default true). */
  robots?: boolean;
  robotCount?: number;
  riderCount?: number;
  seed?: number;
  /** Day of week at clock start, 0 = Sunday .. 6 = Saturday (default 3, Wednesday). Advances when the clock wraps. */
  day?: number;
}

export interface AgentProbe { x: number; z: number; kind: string; shared: boolean; edge: number; bike?: boolean }

export interface MicromobilitySystem extends LifeSystem {
  readonly robotsNet: Net;
  readonly ridersNet: Net;
  readonly debug: { robots(): AgentProbe[]; riders(): AgentProbe[]; day(): number; walkOnly(): boolean };
}

const MAX_ROUTE = 768;
const FOOD_KINDS = new Set(['restaurant', 'cafe', 'fast_food', 'food_court', 'ice_cream']);

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _scl = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _pv = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _sph = new THREE.Sphere();

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function createMicromobility(ctx: LifeContext, data: LifeData, opts: MicromobilityOptions = {}): MicromobilitySystem {
  return new Micromobility(ctx, data, opts);
}

class Micromobility implements MicromobilitySystem {
  readonly name = 'micromobility';
  readonly root = new THREE.Group();
  readonly robotsNet: Net;
  readonly ridersNet: Net;
  private rand: () => number;
  private router: Router;
  private robots: Robot[] = [];
  private scooters: Rider[] = [];
  private bikes: Rider[] = [];
  private robotMesh: THREE.InstancedMesh | null = null;
  private scooterMesh: THREE.InstancedMesh;
  private bikeMesh: THREE.InstancedMesh;
  private material: THREE.MeshStandardMaterial;
  private foodNodes: number[] = [];
  private doorNodes: number[] = [];
  private scooterTints: Float32Array;
  private bikeTints: Float32Array;
  private s4 = new Float64Array(4);
  private a4 = new Float64Array(4);
  private started = false;
  private walkOnlyNow = false;
  private dayOfWeek: number;
  private lastClock = -1;
  private frameNo = 0;
  private spawnTimer = 0;
  private focusX = 0;
  private focusZ = 0;
  private readonly spawnMax: number;
  private readonly despawn: number;

  constructor(private ctx: LifeContext, data: LifeData, opts: MicromobilityOptions) {
    this.rand = rng((opts.seed ?? 20260904) >>> 0);
    this.dayOfWeek = ((opts.day ?? 3) % 7 + 7) % 7;
    this.spawnMax = ctx.isMobile ? 190 : 260;
    this.despawn = ctx.isMobile ? 230 : 320;
    this.robotsNet = buildNet(ctx.paths, (k) => ROBOT_KINDS.has(k), ctx.bounds);
    this.ridersNet = buildNet(ctx.paths, (k) => ROBOT_KINDS.has(k) || k === 'cycleway' || ROAD_KINDS.has(k), ctx.bounds);
    this.router = new Router(this.robotsNet);
    this.material = createLifeMaterial('life-micromobility', true);

    const half = ctx.isMobile ? 0.5 : 1;
    const nRobots = opts.robots === false || this.robotsNet.e === 0 ? 0 : Math.round(Math.min(15, Math.max(4, opts.robotCount ?? 12)) * half);
    const nRiders = this.ridersNet.e === 0 ? 0 : Math.round(Math.min(30, Math.max(4, opts.riderCount ?? 24)) * half);
    const nScoot = Math.ceil(nRiders / 2), nBike = nRiders - nScoot;

    this.scooterTints = new Float32Array(Math.max(1, nScoot) * 10);
    this.bikeTints = new Float32Array(Math.max(1, nBike) * 10);

    if (nRobots > 0) {
      this.robotMesh = makeInstanced(robotGeometry(), this.material, nRobots, 'life:robots');
      this.root.add(this.robotMesh);
      for (let i = 0; i < nRobots; i++) {
        const m = newMover() as Robot;
        m.route = new Int32Array(MAX_ROUTE); m.routeDir = new Int8Array(MAX_ROUTE); m.routeLen = 0; m.routeIdx = 0;
        m.dwell = 0; m.node = -1; m.toFood = false; m.vmax = 1.4 + this.rand() * 0.2; m.phase = this.rand();
        this.robots.push(m);
      }
      this.pickRobotTargets(data);
    }
    this.scooterMesh = makeInstanced(scooterRiderGeometry(), this.material, nScoot, 'life:scooterRiders');
    this.bikeMesh = makeInstanced(cyclistGeometry(), this.material, nBike, 'life:cyclists');
    this.root.add(this.scooterMesh, this.bikeMesh);
    for (let i = 0; i < nScoot; i++) this.scooters.push(this.newRider(false, i));
    for (let i = 0; i < nBike; i++) this.bikes.push(this.newRider(true, i));
  }

  /** Rider colours live in a per-agent table (10 floats: tint A rgb, B rgb, C rgb, phase) and follow the agent when slots repack. */
  private newRider(bike: boolean, i: number): Rider {
    const r = newMover() as Rider;
    r.bike = bike; r.stuck = false;
    r.vmax = bike ? 4.5 + this.rand() * 1.5 : 4.2 + this.rand() * 1.6;
    r.phase = this.rand();
    const t = bike ? this.bikeTints : this.scooterTints;
    const pick = <T>(a: readonly T[]) => a[Math.floor(this.rand() * a.length) % a.length];
    const base = i * 10;
    const tmp = new Float32Array(3);
    writeColor(tmp, 0, bike ? pick(BIKE_COLORS) : (this.rand() < 0.55 ? LIFE_COLORS.BIRD_BLACK : LIFE_COLORS.BIRD_ORANGE));
    t.set(tmp, base);
    writeColor(tmp, 0, pick(SHIRT_COLORS)); t.set(tmp, base + 3);
    writeColor(tmp, 0, pick(SKIN_COLORS)); t.set(tmp, base + 6);
    t[base + 9] = r.phase;
    return r;
  }

  private pickRobotTargets(data: LifeData): void {
    const net = this.robotsNet;
    const nearest = (x: number, z: number, maxD: number) => {
      let best = -1, bd = maxD * maxD;
      for (let i = 0; i < net.n; i++) {
        const dx = net.nx[i] - x, dz = net.nz[i] - z, d2 = dx * dx + dz * dz;
        if (d2 < bd) { bd = d2; best = i; }
      }
      return best;
    };
    const food = new Set<number>();
    for (const a of data.amenities) {
      if (!FOOD_KINDS.has(a.kind)) continue;
      const n = nearest(a.x, a.z, 70);
      if (n >= 0) food.add(n);
    }
    const doors = new Set<number>();
    const stride = Math.max(1, Math.floor(net.n / 3000));
    for (let i = 0; i < net.n; i += stride) {
      const x = net.nx[i], z = net.nz[i];
      if (this.ctx.blocked(x, z, 10) && !this.ctx.blocked(x, z, 1.5)) doors.add(i);
      if (doors.size > 800) break;
    }
    // fallbacks: well connected junctions stand in for missing data
    const junctions: number[] = [];
    for (let i = 0; i < net.n; i++) if (net.adjStart[i + 1] - net.adjStart[i] >= 3) junctions.push(i);
    // keep every endpoint on the largest connected footway component so any pair can be routed
    const size = new Map<number, number>();
    for (let i = 0; i < net.n; i++) size.set(net.comp[i], (size.get(net.comp[i]) ?? 0) + 1);
    let main = -1, mainSize = 0;
    for (const [c, n] of size) if (n > mainSize) { main = c; mainSize = n; }
    const onMain = (l: Iterable<number>) => [...l].filter((n) => net.comp[n] === main);
    const mainJunctions = onMain(junctions);
    this.foodNodes = onMain(food);
    this.doorNodes = onMain(doors);
    if (this.foodNodes.length < 2) this.foodNodes = mainJunctions.filter((_, i) => i % 3 === 0);
    if (this.doorNodes.length < 2) this.doorNodes = mainJunctions;
    if (this.foodNodes.length < 2) this.foodNodes = this.doorNodes;
  }

  // ----------------------------------------------------------------- per frame

  update(f: LifeFrame): void {
    const dt = Math.min(0.1, Math.max(0, f.dt));
    if (this.lastClock >= 0 && f.clock < this.lastClock - 43200) this.dayOfWeek = (this.dayOfWeek + 1) % 7;
    this.lastClock = f.clock;
    this.walkOnlyNow = isWalkOnly(f.clock, this.dayOfWeek);
    this.focusX = f.focus.x; this.focusZ = f.focus.z;
    const cam = this.ctx.camera;
    _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.frameNo++;

    if (!this.started) {
      this.started = true;
      for (const r of this.robots) this.placeRobot(r, true);
      const target = this.riderTarget(f.clock);
      for (let i = 0; i < this.scooters.length; i++) if (i < Math.ceil(target * this.scooters.length)) this.spawnRider(this.scooters[i], true);
      for (let i = 0; i < this.bikes.length; i++) if (i < Math.ceil(target * this.bikes.length)) this.spawnRider(this.bikes[i], true);
    }

    for (const r of this.robots) this.stepRobot(r, dt);
    this.manageRiders(this.scooters, f.clock, dt);
    this.manageRiders(this.bikes, f.clock, dt);

    if (this.robotMesh) this.writeMesh(this.robotMesh, this.robots, null, 0);
    this.writeMesh(this.scooterMesh, this.scooters, this.scooterTints, 10);
    this.writeMesh(this.bikeMesh, this.bikes, this.bikeTints, 10);
  }

  private inView(x: number, y: number, z: number, r: number): boolean {
    _sph.center.set(x, y, z); _sph.radius = r;
    return _frustum.intersectsSphere(_sph);
  }

  private riderTarget(clock: number): number {
    const h = (((clock / 3600) % 24) + 24) % 24;
    if (h < 6) return 0.25;
    if (h < 7.5) return 0.55;
    if (h < 17.5) return 1;
    if (h < 21) return 0.75;
    return 0.4;
  }

  /** Position (with lateral offset) and travel tangent at distance d along edge e in direction dir. */
  private sampleOn(net: Net, e: number, dir: number, d: number, lat: number, out: Float64Array): void {
    const len = net.elen[e];
    const dd = d < 0 ? 0 : d > len ? len : d;
    if (dir > 0) net.eline[e].sample(dd, out);
    else { net.eline[e].sample(len - dd, out); out[2] = -out[2]; out[3] = -out[3]; }
    out[0] += -out[3] * lat;
    out[1] += out[2] * lat;
  }

  private endNode(net: Net, e: number, dir: number): number { return dir > 0 ? net.eb[e] : net.ea[e]; }

  /** cos of the turn between the end of (e, dir) and the start of (f, fdir). */
  private turnCos(net: Net, e: number, dir: number, f: number, fdir: number): number {
    const ex = dir > 0 ? net.et[e * 4 + 2] : -net.et[e * 4], ez = dir > 0 ? net.et[e * 4 + 3] : -net.et[e * 4 + 1];
    const sx = fdir > 0 ? net.et[f * 4] : -net.et[f * 4 + 2], sz = fdir > 0 ? net.et[f * 4 + 1] : -net.et[f * 4 + 3];
    return ex * sx + ez * sz;
  }

  private latTarget(net: Net, e: number, robot: boolean): number {
    const w = net.ewidth[e];
    if (robot) return Math.min(0.55, w * 0.2);
    const c = net.ecls[e];
    if (c === CLS_ROAD) return Math.max(0.7, w / 2 - 1.0);
    return Math.min(0.65, w * 0.24);
  }

  /** Moves m along its edge chain; returns true when it ran out of edges (end of route / dead end). */
  private move(net: Net, m: Mover, dt: number, accel: number, brake: number, robot: boolean, onEdge: (m: Mover) => void): boolean {
    let len = net.elen[m.edge];
    // speed target: slow for sharp turns and for the end of the chain
    let vTurn = 0;
    if (m.next >= 0) {
      const c = this.turnCos(net, m.edge, m.dir, m.next, m.nextDir);
      vTurn = c > 0.9 ? m.vmax : Math.max(robot ? 0.6 : 1.8, m.vmax * Math.max(0, (c + 0.2) / 1.1));
    }
    const remain = Math.max(0, len - m.d);
    let vmax = m.vmax;
    if (!robot && net.ecls[m.edge] === CLS_FOOT) vmax = Math.min(vmax, 4.0);
    const target = Math.min(vmax, Math.sqrt(vTurn * vTurn + 2 * brake * remain));
    if (m.speed < target) m.speed = Math.min(target, m.speed + accel * dt);
    else m.speed = Math.max(target, m.speed - brake * dt);
    m.d += m.speed * dt;
    let ended = false;
    let guard = 0;
    while (m.d >= len && guard++ < 8) {
      if (m.next < 0) { m.d = len; m.speed = 0; ended = true; break; }
      m.d -= len;
      m.edge = m.next; m.dir = m.nextDir;
      onEdge(m);
      len = net.elen[m.edge];
    }
    // lateral offset eases between edges of different widths
    const lt = this.latTarget(net, m.edge, robot);
    m.lat += (lt - m.lat) * Math.min(1, dt * 1.6);
    // pose
    const s = this.s4, a = this.a4;
    this.sampleOn(net, m.edge, m.dir, m.d, m.lat, s);
    const look = robot ? 1.2 : 2.6;
    if (m.d + look <= len || m.next < 0) this.sampleOn(net, m.edge, m.dir, m.d + look, m.lat, a);
    else this.sampleOn(net, m.next, m.nextDir, m.d + look - len, this.latTarget(net, m.next, robot), a);
    m.x = s[0]; m.z = s[1];
    const ty = this.ctx.heightAt(m.x, m.z) + net.elift[m.edge];
    m.y = m.y === 0 ? ty : m.y + (ty - m.y) * Math.min(1, dt * 8);
    const dx = a[0] - m.x, dz = a[1] - m.z;
    if (dx * dx + dz * dz > 0.01) {
      const want = Math.atan2(dx, dz);
      const dy = wrapAngle(want - m.yaw);
      const step = dy * Math.min(1, dt * (robot ? 5 : 7));
      m.yaw = wrapAngle(m.yaw + step);
      if (!robot && dt > 0) {
        const rollT = Math.max(-0.38, Math.min(0.38, -(step / dt) * m.speed / 9.81));
        m.roll += (rollT - m.roll) * Math.min(1, dt * 4);
      }
    }
    return ended;
  }

  // ----------------------------------------------------------------- robots

  private robotOnEdge = (m: Mover): void => {
    const r = m as Robot;
    r.routeIdx++;
    const ni = r.routeIdx + 1;
    if (ni < r.routeLen) { r.next = r.route[ni]; r.nextDir = r.routeDir[ni]; } else r.next = -1;
  };

  private nodeDist(n: number): number {
    return Math.hypot(this.robotsNet.nx[n] - this.focusX, this.robotsNet.nz[n] - this.focusZ);
  }

  /** Picks a destination and routes to it. Prefers trips that stay within ~450 m of the focus. */
  private planTrip(r: Robot): boolean {
    const net = this.robotsNet;
    const list = r.toFood ? this.foodNodes : this.doorNodes;
    if (!list.length || r.node < 0) return false;
    for (let attempt = 0; attempt < 24; attempt++) {
      const t = list[Math.floor(this.rand() * list.length) % list.length];
      if (t === r.node || net.comp[t] !== net.comp[r.node]) continue;
      const span = Math.hypot(net.nx[t] - net.nx[r.node], net.nz[t] - net.nz[r.node]);
      if (attempt < 16 && (span < 60 || span > 650 || this.nodeDist(t) > 480)) continue;
      const n = this.router.route(r.node, t, r.route, r.routeDir);
      if (n <= 0) continue;
      r.routeLen = n; r.routeIdx = 0;
      r.edge = r.route[0]; r.dir = r.routeDir[0]; r.d = 0;
      if (n > 1) { r.next = r.route[1]; r.nextDir = r.routeDir[1]; } else r.next = -1;
      r.speed = 0;
      return true;
    }
    return false;
  }

  /** Puts a robot at a food place or door near the focus (out of view unless initial) and starts a trip. */
  private placeRobot(r: Robot, initial: boolean): void {
    const net = this.robotsNet;
    const pool = this.rand() < 0.6 ? this.foodNodes : this.doorNodes;
    if (!pool.length) { r.active = false; r.dwell = 30; return; }
    let chosen = -1;
    for (let tries = 0; tries < 40 && chosen < 0; tries++) {
      const n = pool[Math.floor(this.rand() * pool.length) % pool.length];
      const d = this.nodeDist(n);
      if (d > (initial ? 380 : 360) || (!initial && d < 60)) continue;
      if (!initial && this.inView(net.nx[n], this.ctx.heightAt(net.nx[n], net.nz[n]) + 0.5, net.nz[n], 1.5)) continue;
      chosen = n;
    }
    if (chosen < 0) chosen = pool[Math.floor(this.rand() * pool.length) % pool.length];
    r.node = chosen;
    r.toFood = pool !== this.foodNodes;
    r.active = true;
    r.vis = initial ? 1 : 0;
    r.y = 0;
    if (!this.planTrip(r)) { r.toFood = !r.toFood; if (!this.planTrip(r)) { r.active = false; r.dwell = 5; return; } }
    r.lat = this.latTarget(net, r.edge, true);
    if (initial) {
      // spread the fleet: some mid-trip, some waiting at the kerb
      const skip = Math.floor(this.rand() * r.routeLen * 0.8);
      for (let k = 0; k < skip; k++) this.robotOnEdge(r);
      r.edge = r.route[r.routeIdx]; r.dir = r.routeDir[r.routeIdx];
      r.d = this.rand() * net.elen[r.edge];
      r.dwell = this.rand() < 0.25 ? this.rand() * 20 : 0;
    }
    this.sampleOn(net, r.edge, r.dir, r.d, r.lat, this.s4);
    r.x = this.s4[0]; r.z = this.s4[1];
    r.yaw = Math.atan2(this.s4[2], this.s4[3]);
  }

  private stepRobot(r: Robot, dt: number): void {
    if (!r.active) {
      // placement failed (no routable target): retry every few seconds
      r.dwell -= dt;
      if (r.dwell <= 0) { this.placeRobot(r, false); if (!r.active) r.dwell = 5; }
      return;
    }
    const net = this.robotsNet;
    if (r.vis < 1) r.vis = Math.min(1, r.vis + dt * 1.5);
    const far = Math.hypot(r.x - this.focusX, r.z - this.focusZ);
    if (far > (this.ctx.isMobile ? 600 : 800) && !this.inView(r.x, r.y + 0.5, r.z, 1.5)) { this.placeRobot(r, false); return; }
    if (r.dwell > 0) {
      r.dwell -= dt;
      if (r.dwell <= 0 && r.routeIdx >= r.routeLen - 1 && r.next < 0 && r.d >= net.elen[r.edge] - 1e-6) {
        r.node = this.endNode(net, r.edge, r.dir);
        if (!this.planTrip(r)) r.dwell = 8;
      }
      return;
    }
    const ended = this.move(net, r, dt, 0.6, 1.2, true, this.robotOnEdge);
    if (ended) {
      r.dwell = 15 + this.rand() * 30; // handing over the order
      r.toFood = !r.toFood;
    }
  }

  // ----------------------------------------------------------------- riders

  private allowed(e: number): boolean {
    return !this.walkOnlyNow || this.ridersNet.eshared[e] === 1;
  }

  private prefer(e: number, bike: boolean): number {
    const c = this.ridersNet.ecls[e];
    if (c === CLS_CYCLE) return bike ? 1.7 : 1.4;
    if (c === CLS_ROAD) return this.ridersNet.ekind[e] === 'service' ? 0.6 : bike ? 1.2 : 1.0;
    return bike ? 0.45 : 0.9;
  }

  private chooseNext(r: Rider): void {
    const net = this.ridersNet;
    const node = this.endNode(net, r.edge, r.dir);
    let best = -1, bestDir = 1, bestScore = -1;
    const deg = net.adjStart[node + 1] - net.adjStart[node];
    for (let k = net.adjStart[node]; k < net.adjStart[node + 1]; k++) {
      const f = net.adj[k];
      if (f === r.edge && deg > 1) continue;
      if (!this.allowed(f)) continue;
      const fdir = net.ea[f] === node ? 1 : -1;
      const score = (this.turnCos(net, r.edge, r.dir, f, fdir) + 1.3) * this.prefer(f, r.bike) * (0.35 + this.rand());
      if (score > bestScore) { bestScore = score; best = f; bestDir = fdir; }
    }
    if (best < 0 && this.allowed(r.edge)) { best = r.edge; bestDir = -r.dir; }
    r.next = best; r.nextDir = bestDir;
  }

  private riderOnEdge = (m: Mover): void => { this.chooseNext(m as Rider); };

  private spawnRider(r: Rider, initial: boolean): boolean {
    const net = this.ridersNet;
    const minR = initial ? 5 : 50, maxR = initial ? 220 : this.spawnMax;
    let e = -1;
    for (let tries = 0; tries < 60 && e < 0; tries++) {
      const c = Math.floor(this.rand() * net.e) % net.e;
      if (!this.allowed(c) || net.elen[c] < 4) continue;
      const d = Math.hypot(net.emx[c] - this.focusX, net.emz[c] - this.focusZ);
      if (d < minR || d > maxR) continue;
      if (!initial && this.inView(net.emx[c], this.ctx.heightAt(net.emx[c], net.emz[c]) + 1, net.emz[c], 3)) continue;
      e = c;
    }
    if (e < 0) {
      // scan from a random start for any allowed edge reasonably near, then any allowed edge at all
      const start = Math.floor(this.rand() * net.e) % net.e;
      let fallback = -1;
      for (let k = 0; k < net.e; k++) {
        const c = (start + k) % net.e;
        if (!this.allowed(c) || net.elen[c] < 2) continue;
        if (fallback < 0) fallback = c;
        if (Math.hypot(net.emx[c] - this.focusX, net.emz[c] - this.focusZ) < maxR * 1.5) { e = c; break; }
      }
      if (e < 0) e = fallback;
    }
    if (e < 0) { r.active = false; return false; }
    r.active = true; r.stuck = false;
    r.edge = e; r.dir = this.rand() < 0.5 ? 1 : -1;
    r.d = this.rand() * net.elen[e] * 0.8;
    this.chooseNext(r);
    r.speed = r.vmax * 0.8;
    r.lat = this.latTarget(net, e, false);
    r.vis = initial ? 1 : 0;
    r.roll = 0;
    r.y = 0;
    this.sampleOn(net, e, r.dir, r.d, r.lat, this.s4);
    r.x = this.s4[0]; r.z = this.s4[1];
    r.yaw = Math.atan2(this.s4[2], this.s4[3]);
    return true;
  }

  private manageRiders(list: Rider[], clock: number, dt: number): void {
    if (!list.length) return;
    const net = this.ridersNet;
    const target = Math.max(1, Math.round(this.riderTarget(clock) * list.length));
    let active = 0;
    for (const r of list) if (r.active) active++;
    this.spawnTimer -= dt;
    if (active < target && this.spawnTimer <= 0) {
      for (const r of list) if (!r.active) { if (this.spawnRider(r, false)) active++; break; }
      this.spawnTimer = 0.3;
    }
    for (const r of list) {
      if (!r.active) continue;
      // during walk-only hours a rider caught on a footway fades out and is recycled onto a road or cycleway
      const leaving = !this.allowed(r.edge) || r.stuck;
      r.vis = leaving ? Math.max(0, r.vis - dt * 2.5) : Math.min(1, r.vis + dt * 1.2);
      if (leaving && r.vis <= 0) {
        if (active > target) { r.active = false; active--; } else this.spawnRider(r, false);
        continue;
      }
      const ended = this.move(net, r, dt, 1.4, 2.6, false, this.riderOnEdge);
      if (ended) r.stuck = true;
      const dist = Math.hypot(r.x - this.focusX, r.z - this.focusZ);
      if (dist > this.despawn) {
        const seen = this.inView(r.x, r.y + 1, r.z, 2);
        if (!seen || dist > this.despawn * 1.5) {
          if (active > target) { r.active = false; active--; } else this.spawnRider(r, false);
        }
      }
    }
  }

  // ----------------------------------------------------------------- instances

  private writeMesh(mesh: THREE.InstancedMesh, list: Mover[], tints: Float32Array | null, stride: number): void {
    let n = 0, tintDirty = false;
    let cx = 0, cz = 0, cy = 0;
    const A = mesh.geometry.attributes.aTintA as THREE.InstancedBufferAttribute;
    const B = mesh.geometry.attributes.aTintB as THREE.InstancedBufferAttribute;
    const C = mesh.geometry.attributes.aTintC as THREE.InstancedBufferAttribute;
    const P = mesh.geometry.attributes.aPhase as THREE.InstancedBufferAttribute;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m.active) { m.slot = -1; continue; }
      if (m.slot !== n) {
        m.slot = n; tintDirty = true;
        if (tints) {
          const base = i * stride;
          (A.array as Float32Array).set(tints.subarray(base, base + 3), n * 3);
          (B.array as Float32Array).set(tints.subarray(base + 3, base + 6), n * 3);
          (C.array as Float32Array).set(tints.subarray(base + 6, base + 9), n * 3);
          (P.array as Float32Array)[n] = tints[base + 9];
        } else (P.array as Float32Array)[n] = m.phase;
      }
      _pos.set(m.x, m.y, m.z);
      _quat.setFromEuler(_eul.set(0, m.yaw, m.roll, 'YZX'));
      _scl.setScalar(Math.max(0.001, m.vis));
      mesh.setMatrixAt(n, _mat.compose(_pos, _quat, _scl));
      cx += m.x; cy += m.y; cz += m.z;
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (tintDirty) { A.needsUpdate = true; B.needsUpdate = true; C.needsUpdate = true; P.needsUpdate = true; }
    if (n > 0 && (this.frameNo % 15 === 1 || tintDirty)) {
      cx /= n; cy /= n; cz /= n;
      let r2 = 0;
      for (const m of list) if (m.active) r2 = Math.max(r2, (m.x - cx) ** 2 + (m.z - cz) ** 2);
      const bs = mesh.boundingSphere as THREE.Sphere;
      bs.center.set(cx, cy, cz);
      bs.radius = Math.sqrt(r2) + 12;
    }
  }

  readonly debug = {
    robots: (): AgentProbe[] => this.robots.filter((r) => r.active).map((r) => ({ x: r.x, z: r.z, kind: this.robotsNet.ekind[r.edge], shared: false, edge: r.edge })),
    riders: (): AgentProbe[] => [...this.scooters, ...this.bikes].filter((r) => r.active).map((r) => ({
      x: r.x, z: r.z, kind: this.ridersNet.ekind[r.edge], shared: this.ridersNet.eshared[r.edge] === 1, edge: r.edge, bike: r.bike,
    })),
    day: (): number => this.dayOfWeek,
    walkOnly: (): boolean => this.walkOnlyNow,
  };

  dispose(): void {
    for (const m of [this.robotMesh, this.scooterMesh, this.bikeMesh]) if (m) { m.geometry.dispose(); m.dispose(); }
    this.material.dispose();
    this.root.clear();
  }
}
