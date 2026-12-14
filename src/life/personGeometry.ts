import * as THREE from 'three';
import { PALETTE } from '../config/styleGuide';

/**
 * Low-poly pedestrian geometry for the instanced crowd.
 *
 * Local frame: feet at y = 0, facing +Z, about 1.72 m tall at height scale 1.
 * Every vertex carries `aPart = (colour class, limb)`:
 *  - colour class picks one of the per-instance colours in the vertex shader (see PART)
 *  - limb drives the walk / sit animation (see LIMB)
 * Geometry is non-indexed so flat shading gives the faceted low-poly look.
 */
export const PART = { SKIN: 0, HAIR: 1, SHIRT: 2, PANTS: 3, SHOES: 4, BACKPACK: 5, SHIN: 7, LONG_HAIR: 8 } as const;
export const LIMB = { BODY: 0, LEG_L: 1, LEG_R: 2, ARM_L: 3, ARM_R: 4 } as const;

/** Pivot heights (local metres, before height scaling). The shader uses the same numbers. */
export const PIVOT = { HIP: 0.9, KNEE: 0.48, SHOULDER: 1.41, SEAT_DROP: 0.44 } as const;

interface Ring { y: number; rx: number; rz: number; cx?: number; cz?: number }

class Builder {
  pos: number[] = [];
  part: number[] = [];
  private cls = 0;
  private limb = 0;
  set(cls: number, limb: number): this { this.cls = cls; this.limb = limb; return this; }
  tri(a: number[], b: number[], c: number[]): void {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) this.part.push(this.cls, this.limb);
  }
  quad(a: number[], b: number[], c: number[], d: number[]): void { this.tri(a, b, c); this.tri(a, c, d); }
  /** Lofted tube through rings (counter-clockwise seen from above), optional fan caps. */
  loft(n: number, rings: Ring[], capBottom: boolean, capTop: boolean, phase = 0, topApex?: number[], bottomApex?: number[]): void {
    const pts = rings.map((r) => {
      const out: number[][] = [];
      for (let i = 0; i < n; i++) {
        const a = phase + (i / n) * Math.PI * 2;
        out.push([(r.cx ?? 0) + Math.sin(a) * r.rx, r.y, (r.cz ?? 0) + Math.cos(a) * r.rz]);
      }
      return out;
    });
    for (let k = 0; k < rings.length - 1; k++) {
      const lo = pts[k], hi = pts[k + 1];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        this.quad(lo[i], lo[j], hi[j], hi[i]);
      }
    }
    const ringCentre = (k: number): number[] => [rings[k].cx ?? 0, rings[k].y, rings[k].cz ?? 0];
    if (capBottom) {
      const c = bottomApex ?? ringCentre(0);
      const r = pts[0];
      for (let i = 0; i < n; i++) this.tri(c, r[(i + 1) % n], r[i]);
    }
    if (capTop) {
      const last = rings.length - 1;
      const c = topApex ?? ringCentre(last);
      const r = pts[last];
      for (let i = 0; i < n; i++) this.tri(c, r[i], r[(i + 1) % n]);
    }
  }
  box(cx: number, y0: number, y1: number, cz: number, w: number, d: number, caps = true, topScale = 1): void {
    this.loft(4, [
      { y: y0, rx: (w / 2) * Math.SQRT2, rz: (d / 2) * Math.SQRT2, cx, cz },
      { y: y1, rx: (w / 2) * Math.SQRT2 * topScale, rz: (d / 2) * Math.SQRT2 * topScale, cx, cz },
    ], caps, caps, Math.PI / 4);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(this.part, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

function legs(b: Builder): void {
  for (const side of [1, -1]) {
    const x = 0.1 * side;
    const limb = side > 0 ? LIMB.LEG_L : LIMB.LEG_R;
    // shoe: a slightly tapered box, toe forward
    b.set(PART.SHOES, limb);
    b.loft(4, [
      { y: 0, rx: 0.08, rz: 0.19, cx: x, cz: 0.035 },
      { y: 0.09, rx: 0.07, rz: 0.15, cx: x, cz: 0.02 },
    ], false, true, Math.PI / 4);
    // shin (pants or bare skin with shorts)
    b.set(PART.SHIN, limb);
    b.loft(6, [{ y: 0.08, rx: 0.052, rz: 0.055, cx: x }, { y: PIVOT.KNEE, rx: 0.062, rz: 0.066, cx: x }], false, false);
    // thigh
    b.set(PART.PANTS, limb);
    b.loft(6, [{ y: PIVOT.KNEE - 0.01, rx: 0.066, rz: 0.07, cx: x }, { y: 0.93, rx: 0.085, rz: 0.09, cx: x * 0.95 }], false, false);
  }
}

function arms(b: Builder): void {
  for (const side of [1, -1]) {
    const x = 0.215 * side;
    const limb = side > 0 ? LIMB.ARM_L : LIMB.ARM_R;
    b.set(PART.SHIRT, limb);
    b.loft(6, [{ y: 1.24, rx: 0.056, rz: 0.058, cx: x * 1.03 }, { y: 1.44, rx: 0.06, rz: 0.062, cx: x }], true, true);
    b.set(PART.SKIN, limb);
    b.loft(6, [{ y: 0.92, rx: 0.034, rz: 0.036, cx: x * 1.06 }, { y: 1.04, rx: 0.04, rz: 0.042, cx: x * 1.05 }, { y: 1.25, rx: 0.045, rz: 0.047, cx: x * 1.03 }], false, false);
    b.box(x * 1.07, 0.81, 0.93, 0.0, 0.05, 0.075, true, 0.9);
  }
}

function headAndHair(b: Builder): void {
  const cy = 1.62, ry = 0.112, rx = 0.085, rz = 0.1;
  const lat = [25, 65, 105, 145].map((d) => (d * Math.PI) / 180);
  b.set(PART.SKIN, LIMB.BODY);
  b.loft(8, lat.slice().reverse().map((t) => ({ y: cy + Math.cos(t) * ry, rx: Math.sin(t) * rx, rz: Math.sin(t) * rz, cz: 0.005 })), true, true, 0,
    [0, cy + ry, 0.005], [0, cy - ry, 0.01]);
  // short hair: a cap whose lower edge sits at the forehead in front and the nape behind
  b.set(PART.HAIR, LIMB.BODY);
  const n = 8, k = 1.09;
  const ringAt = (front: number, back: number): number[][] => {
    const out: number[][] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const f = 0.5 + 0.5 * Math.cos(a); // 1 at front (+Z), 0 at back
      const t = ((back + (front - back) * f) * Math.PI) / 180;
      out.push([Math.sin(a) * Math.sin(t) * rx * k, cy + Math.cos(t) * ry * k, Math.cos(a) * Math.sin(t) * rz * k - 0.008]);
    }
    return out;
  };
  const lo = ringAt(62, 112), mid = ringAt(38, 60);
  const apex = [0, cy + ry * k + 0.012, -0.012];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    b.quad(lo[i], lo[j], mid[j], mid[i]);
    b.tri(apex, mid[i], mid[j]);
  }
  // long hair panel behind the head (collapsed unless the instance has long hair)
  b.set(PART.LONG_HAIR, LIMB.BODY);
  b.box(0, 1.38, 1.64, -0.075, 0.17, 0.06, true, 1.05);
}

function body(b: Builder): void {
  b.set(PART.PANTS, LIMB.BODY);
  b.loft(8, [{ y: 0.8, rx: 0.17, rz: 0.1 }, { y: 0.99, rx: 0.18, rz: 0.115 }], true, false);
  b.set(PART.SHIRT, LIMB.BODY);
  b.loft(8, [
    { y: 0.95, rx: 0.175, rz: 0.11 },
    { y: 1.18, rx: 0.18, rz: 0.115 },
    { y: 1.38, rx: 0.205, rz: 0.12, cz: 0.005 },
    { y: 1.47, rx: 0.15, rz: 0.095 },
  ], false, true);
  b.set(PART.SKIN, LIMB.BODY);
  b.loft(6, [{ y: 1.44, rx: 0.046, rz: 0.048 }, { y: 1.54, rx: 0.044, rz: 0.046 }], false, false);
  // backpack (collapsed when the instance has none)
  b.set(PART.BACKPACK, LIMB.BODY);
  b.loft(8, [
    { y: 1.0, rx: 0.15, rz: 0.075, cz: -0.185 },
    { y: 1.3, rx: 0.165, rz: 0.085, cz: -0.19 },
    { y: 1.42, rx: 0.13, rz: 0.06, cz: -0.175 },
  ], true, true);
}

/** Near LOD: about 450 triangles. */
export function createPersonGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  legs(b);
  body(b);
  arms(b);
  headAndHair(b);
  return b.build();
}

/** Far LOD: about 60 triangles, same attributes and pivots so the same shader animates it. */
export function createPersonFarGeometry(): THREE.BufferGeometry {
  const b = new Builder();
  for (const side of [1, -1]) {
    b.set(PART.PANTS, side > 0 ? LIMB.LEG_L : LIMB.LEG_R);
    b.box(0.095 * side, 0.0, 0.93, 0.01, 0.12, 0.15, false, 1.15);
    b.set(PART.SHIRT, side > 0 ? LIMB.ARM_L : LIMB.ARM_R);
    b.box(0.22 * side, 0.86, 1.44, 0, 0.08, 0.09, false, 1.1);
  }
  b.set(PART.SHIRT, LIMB.BODY);
  b.box(0, 0.9, 1.47, 0, 0.36, 0.22, false, 1.05);
  b.set(PART.SKIN, LIMB.BODY);
  b.box(0, 1.5, 1.74, 0.01, 0.17, 0.2, true, 1);
  b.set(PART.HAIR, LIMB.BODY);
  b.loft(4, [{ y: 1.7, rx: 0.13, rz: 0.15, cz: -0.01 }], false, true, Math.PI / 4, [0, 1.77, -0.01]);
  return b.build();
}

/** Flat octagon under the feet for the cheap blob shadow. */
export function createBlobGeometry(radius = 0.42): THREE.BufferGeometry {
  const pos: number[] = [];
  const n = 8, y = 0.03;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
    pos.push(0, y, 0, Math.sin(a0) * radius, y, Math.cos(a0) * radius, Math.sin(a1) * radius, y, Math.cos(a1) * radius);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------------------------
// Appearance. Colours are sRGB hex packed as 24-bit integers (exact in float32); the shader
// unpacks and linearises them. Person colours are not in styleGuide yet (see report).

const hex = (s: string): number => parseInt(s.replace('#', ''), 16);
type Weighted = [string, number][];

const SHIRTS: Weighted = [
  [PALETTE.ASU_MAROON, 18], [PALETTE.ASU_GOLD, 12], ['#1E1E22', 13], ['#F3F1EC', 13], ['#8E9096', 8], ['#5C6B80', 4],
  ['#3E5C86', 5], ['#A8C6E0', 3], ['#F2B8C6', 3], ['#B9E0C9', 3], ['#D9CCF0', 2], ['#F6E3A1', 2],
  ['#22324D', 4], ['#5E6B3C', 3], ['#B23A3A', 3], ['#E07A3F', 2], ['#6B3E2E', 1],
];
const PANTS: Weighted = [['#2F4B73', 22], ['#4C6E99', 10], ['#1F1F23', 18], ['#BBA57F', 12], ['#6E6E73', 8], ['#3B3F2E', 4], ['#D9D4C7', 3]];
const SHORTS: Weighted = [['#BBA57F', 10], ['#2F4B73', 8], ['#1F1F23', 10], ['#6E6E73', 6], [PALETTE.ASU_MAROON, 4], ['#5E6B3C', 3]];
const SKIN = ['#F4D3BC', '#EDC3A2', '#E0AC86', '#CF9A73', '#B8835C', '#9C6B47', '#7E5236', '#5E3D28', '#47301F'];
const HAIR: Weighted = [['#141110', 30], ['#2B1E16', 26], ['#4A3222', 16], ['#6E4B31', 8], ['#B08A55', 7], ['#D7BC86', 4], ['#7A3A22', 4], ['#9A9A9A', 2], [PALETTE.ASU_MAROON, 1], ['#3B5FA8', 1]];
const SHOES: Weighted = [['#F2F2EE', 42], ['#1C1C1E', 32], ['#8C8C90', 10], ['#B04646', 4], ['#3F64A8', 4], ['#7A5A3E', 8]];
const PACKS: Weighted = [['#1C1C1F', 30], ['#4A4D55', 16], ['#22324D', 12], [PALETTE.ASU_MAROON, 10], ['#6E5A3E', 6], ['#5E6B3C', 6], [PALETTE.ASU_GOLD, 3], ['#C4C6CB', 4]];

function pick(list: Weighted, r: number): string {
  let total = 0;
  for (const [, w] of list) total += w;
  let x = r * total;
  for (const [c, w] of list) { x -= w; if (x <= 0) return c; }
  return list[list.length - 1][0];
}

function jitter(c: number, r: number, amt: number): number {
  const f = 1 + (r - 0.5) * 2 * amt;
  const ch = (v: number): number => Math.max(0, Math.min(255, Math.round(v * f)));
  return (ch((c >> 16) & 255) << 16) | (ch((c >> 8) & 255) << 8) | ch(c & 255);
}

function lerpHex(a: number, b: number, t: number): number {
  const ch = (s: number): number => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export interface PersonLook {
  shirt: number; pants: number; skin: number; hair: number; shoes: number;
  /** packed colour, or -1 for no backpack */
  backpack: number;
  /** bit 0: shorts (bare shins), bit 1: long hair */
  flags: number;
  height: number;
  width: number;
}

/** Deterministic random look from a [0,1) generator. */
export function randomLook(r: () => number): PersonLook {
  const shorts = r() < 0.42;
  const skinT = r() * (SKIN.length - 1);
  const si = Math.floor(skinT);
  const skin = lerpHex(hex(SKIN[si]), hex(SKIN[Math.min(SKIN.length - 1, si + 1)]), skinT - si);
  const longHair = r() < 0.42;
  // heights roughly normal around 1.0, clamped to the 0.9..1.1 band
  const h = Math.max(0.9, Math.min(1.1, 1 + ((r() + r() + r()) / 3 - 0.5) * 0.36));
  return {
    shirt: jitter(hex(pick(SHIRTS, r())), r(), 0.06),
    pants: jitter(hex(pick(shorts ? SHORTS : PANTS, r())), r(), 0.07),
    skin: jitter(skin, r(), 0.03),
    hair: jitter(hex(pick(HAIR, r())), r(), 0.08),
    shoes: jitter(hex(pick(SHOES, r())), r(), 0.05),
    backpack: r() < 0.62 ? jitter(hex(pick(PACKS, r())), r(), 0.06) : -1,
    flags: (shorts ? 1 : 0) | (longHair ? 2 : 0),
    height: h,
    width: 0.93 + r() * 0.14,
  };
}

// ---------------------------------------------------------------------------------------------
// Shader snippets for patch(). Instanced attributes:
//   aCols = (shirt, pants, skin, hair) packed colours
//   aMisc = (backpack or -1, shoes, flags, unused)
//   aWalk = (phase base, angular frequency rad/s, walk amplitude 0..1, sit 0..1); phase = x + uTime * y

export const PERSON_VERTEX_DECL = /* glsl */ `
uniform float uTime;
attribute vec2 aPart;
attribute vec4 aCols;
attribute vec4 aMisc;
attribute vec4 aWalk;
varying vec3 vPCol;
vec3 asuUnpack(float f) {
  f = floor(f + 0.5);
  float r = floor(f / 65536.0);
  float g = floor((f - r * 65536.0) / 256.0);
  float b = f - r * 65536.0 - g * 256.0;
  return pow(vec3(r, g, b) / 255.0, vec3(2.2));
}
vec2 asuRot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(v.x * c - v.y * s, v.x * s + v.y * c); }
`;

export const PERSON_VERTEX_PRE = /* glsl */ `
{
  float cls = aPart.x;
  float limb = aPart.y;
  float ph = aWalk.x + uTime * aWalk.y;
  float amp = aWalk.z;
  float sit = aWalk.w;
  float sw = sin(ph);
  bool shorts = mod(aMisc.z, 2.0) > 0.5;
  bool longHair = aMisc.z > 1.5;
  vec3 p = transformed;
  if ((cls > 4.5 && cls < 5.5 && aMisc.x < 0.0) || (cls > 7.5 && !longHair)) p = vec3(0.0, 1.2, 0.0);
  if (limb > 0.5 && limb < 2.5) {
    float side = limb < 1.5 ? 1.0 : -1.0;
    float thigh = side * sw * 0.42 * amp;
    float knee = (max(0.0, side * cos(ph)) * 0.62 + 0.06) * amp;
    thigh = mix(thigh, 1.5, sit);
    knee = mix(knee, 1.5, sit);
    vec2 yz = vec2(p.y - ${PIVOT.HIP.toFixed(3)}, p.z);
    if (p.y < ${PIVOT.KNEE.toFixed(3)}) {
      vec2 k = asuRot(vec2(p.y - ${PIVOT.KNEE.toFixed(3)}, p.z), knee);
      yz = vec2(k.x + ${(PIVOT.KNEE - PIVOT.HIP).toFixed(3)}, k.y);
    }
    yz = asuRot(yz, -thigh);
    p.y = yz.x + ${PIVOT.HIP.toFixed(3)};
    p.z = yz.y;
  } else if (limb > 2.5) {
    float side = limb < 3.5 ? 1.0 : -1.0;
    float arm = -side * sw * 0.36 * amp + 0.04;
    arm = mix(arm, 0.45, sit);
    vec2 yz = asuRot(vec2(p.y - ${PIVOT.SHOULDER.toFixed(3)}, p.z), -arm);
    p.y = yz.x + ${PIVOT.SHOULDER.toFixed(3)};
    p.z = yz.y;
  }
  // bob: highest at mid-stance, twice per stride
  p.y += (0.5 + 0.5 * cos(2.0 * ph)) * 0.035 * amp - sit * ${PIVOT.SEAT_DROP.toFixed(3)};
  transformed = p;
  vec3 col = asuUnpack(aCols.z);
  if (cls > 0.5 && cls < 1.5) col = asuUnpack(aCols.w);
  else if (cls > 1.5 && cls < 2.5) col = asuUnpack(aCols.x);
  else if (cls > 2.5 && cls < 3.5) col = asuUnpack(aCols.y);
  else if (cls > 3.5 && cls < 4.5) col = asuUnpack(aMisc.y);
  else if (cls > 4.5 && cls < 5.5) col = asuUnpack(max(aMisc.x, 0.0));
  else if (cls > 6.5 && cls < 7.5) col = shorts ? asuUnpack(aCols.z) : asuUnpack(aCols.y);
  else if (cls > 7.5) col = asuUnpack(aCols.w);
  vPCol = col;
}
`;

export const PERSON_FRAGMENT_DECL = 'varying vec3 vPCol;';
export const PERSON_DIFFUSE = 'diffuseColor.rgb *= vPCol;';
