import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Low-poly Sonoran desert plants and andesite rocks for the Hayden Butte hike.
 *
 * Both are built as "variant packs": one geometry holds several shapes with the
 * same vertex count (shorter shapes padded with degenerate triangles), stored in
 * position, aP1, aP2, aP3. A per-instance float iShape picks the variant in the
 * vertex shader, so four species (or four rock shapes) cost one draw call.
 * No normals are stored: the materials use flatShading, which also gives the
 * faceted, ribbed look of a saguaro.
 */

export const PLANT_SPECIES = ['saguaro', 'brittlebush', 'creosote', 'paloverde'] as const;
export type PlantSpecies = (typeof PLANT_SPECIES)[number];

/** Part ids (colour lookup in the plant shader). Saguaro arms 1..3 hide when iVar < arm index. */
export const PLANT_PART = {
  SAGUARO: 0, ARM1: 1, ARM2: 2, ARM3: 3,
  BRITTLE_LEAF: 4, BRITTLE_FLOWER: 5,
  CREOSOTE_STEM: 6, CREOSOTE_LEAF: 7,
  PV_BARK: 8, PV_LEAF: 9,
} as const;
export const PLANT_PART_COUNT = 10;

/** Approximate canopy radius (m) at instance scale 1, for keeping plants off the trail. */
export const PLANT_RADIUS: Record<PlantSpecies, number> = { saguaro: 0.75, brittlebush: 0.6, creosote: 0.8, paloverde: 1.9 };

function tag(g: THREE.BufferGeometry, part: number, m?: THREE.Matrix4): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g.clone();
  g.dispose();
  for (const k of Object.keys(ng.attributes)) if (k !== 'position') ng.deleteAttribute(k);
  if (m) ng.applyMatrix4(m);
  ng.setAttribute('part', new THREE.BufferAttribute(new Float32Array(ng.attributes.position.count).fill(part), 1));
  return ng;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
function trs(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): THREE.Matrix4 {
  return _m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz)).clone();
}

/** A cylinder whose axis runs from a to b. */
function limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg: number, part: number): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, true);
  const dir = b.clone().sub(a).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  return tag(g, part, m);
}

function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(list, false);
  list.forEach((p) => p.dispose());
  if (!g) throw new Error('desertPlants: merge failed');
  return g;
}

/** Saguaro, about 4.6 m at scale 1: 6-ribbed trunk, domed top, three arms (hidden per instance). */
function saguaro(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tag(new THREE.CylinderGeometry(0.22, 0.26, 4.4, 6, 2, true), PLANT_PART.SAGUARO, trs(0, 2.0, 0)));
  parts.push(tag(new THREE.SphereGeometry(0.22, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2), PLANT_PART.SAGUARO, trs(0, 4.2, 0, 0, 0, 0, 1, 0.8, 1)));
  const arms: [number, number, number][] = [[0.4, 2.2, 1.5], [3.4, 2.7, 1.1], [1.9, 1.9, 1.3]];
  arms.forEach(([ang, y, len], k) => {
    const c = Math.cos(ang), s = Math.sin(ang);
    const part = PLANT_PART.ARM1 + k;
    const root = new THREE.Vector3(c * 0.12, y, s * 0.12);
    const elbow = new THREE.Vector3(c * 0.66, y + 0.18, s * 0.66);
    const tip = new THREE.Vector3(c * 0.7, y + 0.18 + len, s * 0.7);
    parts.push(limb(root, elbow, 0.15, 0.15, 5, part));
    parts.push(limb(elbow.clone().add(new THREE.Vector3(0, -0.12, 0)), tip, 0.155, 0.15, 5, part));
    parts.push(tag(new THREE.ConeGeometry(0.15, 0.16, 5, 1, true), part, trs(tip.x, tip.y + 0.08, tip.z)));
  });
  return merge(parts);
}

/** Brittlebush: silver-grey dome about 0.9 m tall with sparse yellow flower heads (shown per instance). */
function brittlebush(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tag(new THREE.IcosahedronGeometry(0.55, 1), PLANT_PART.BRITTLE_LEAF, trs(0, 0.32, 0, 0, 0.3, 0, 1.05, 0.78, 1)));
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4, r = 0.18 + (i % 3) * 0.12;
    parts.push(tag(new THREE.TetrahedronGeometry(0.06, 0), PLANT_PART.BRITTLE_FLOWER, trs(Math.cos(a) * r, 0.82 + (i % 2) * 0.08 - r * 0.25, Math.sin(a) * r, a, a, 0)));
  }
  return merge(parts);
}

/** Creosote: thin splayed stems with small dark olive leaf clumps, about 1.6 m. */
function creosote(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + 0.3;
    const lean = 0.25 + (i % 3) * 0.12;
    const h = 1.15 + (i % 2) * 0.35;
    const top = new THREE.Vector3(Math.cos(a) * lean * h, h, Math.sin(a) * lean * h);
    parts.push(limb(new THREE.Vector3(0, -0.05, 0), top, 0.03, 0.012, 3, PLANT_PART.CREOSOTE_STEM));
    parts.push(tag(new THREE.IcosahedronGeometry(0.3, 0), PLANT_PART.CREOSOTE_LEAF, trs(top.x, top.y - 0.12, top.z, a, a * 0.7, 0, 1, 0.7, 1)));
  }
  return merge(parts);
}

/** Palo verde: green-barked short trunk, three branches, airy flattened canopy, about 3.6 m. */
function paloVerde(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const fork = new THREE.Vector3(0.05, 1.1, 0);
  parts.push(limb(new THREE.Vector3(0, -0.1, 0), fork, 0.13, 0.09, 5, PLANT_PART.PV_BARK));
  const tips: THREE.Vector3[] = [];
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.4;
    const tip = new THREE.Vector3(Math.cos(a) * 1.2, 2.5 + (i % 2) * 0.3, Math.sin(a) * 1.2);
    tips.push(tip);
    parts.push(limb(fork, tip, 0.075, 0.04, 4, PLANT_PART.PV_BARK));
  }
  tips.push(new THREE.Vector3(0.1, 3.1, 0.1));
  tips.push(new THREE.Vector3(-0.6, 2.7, 0.7));
  for (const t of tips) parts.push(tag(new THREE.IcosahedronGeometry(0.85, 0), PLANT_PART.PV_LEAF, trs(t.x, t.y + 0.15, t.z, 0, t.x, 0, 1.15, 0.45, 1.15)));
  return merge(parts);
}

/**
 * Packs up to four non-indexed geometries (position + optional 'part') into one with
 * position (variant 0), aP1..aP3 (variants 1..3) and aPart (vec4: part id per variant).
 * Shorter variants are padded with degenerate triangles at the origin.
 */
export function packVariants(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const n = Math.max(...list.map((g) => g.attributes.position.count));
  const out = new THREE.BufferGeometry();
  const partArr = new Float32Array(n * 4).fill(-1);
  for (let v = 0; v < 4; v++) {
    const src = list[Math.min(v, list.length - 1)];
    const arr = new Float32Array(n * 3);
    const p = src.attributes.position.array as Float32Array;
    arr.set(p.subarray(0, Math.min(p.length, n * 3)));
    out.setAttribute(v === 0 ? 'position' : `aP${v}`, new THREE.BufferAttribute(arr, 3));
    const pa = src.getAttribute('part');
    if (pa) for (let i = 0; i < pa.count; i++) partArr[i * 4 + v] = pa.getX(i);
  }
  out.setAttribute('aPart', new THREE.BufferAttribute(partArr, 4));
  // bounding volumes must cover every variant
  const box = new THREE.Box3();
  for (const g of list) { g.computeBoundingBox(); box.union(g.boundingBox!); }
  out.boundingBox = box;
  out.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  return out;
}

/** All four plant species packed in PLANT_SPECIES order. */
export function buildPlantGeometry(): THREE.BufferGeometry {
  const list = [saguaro(), brittlebush(), creosote(), paloVerde()];
  const g = packVariants(list);
  list.forEach((p) => p.dispose());
  return g;
}

/** Triangle count of the packed plant geometry (every instance draws this many). */
export function plantTriangles(g: THREE.BufferGeometry): number { return g.attributes.position.count / 3; }

/** Smooth deterministic bumps over the unit sphere (same input, same output, so shared vertices stay welded). */
function bump(x: number, y: number, z: number, f: number, s: number): number {
  return Math.sin(x * f * 1.7 + s) * Math.cos(y * f * 2.3 + s * 1.3) + Math.sin(z * f * 2.9 + y * f + s * 0.7) * 0.6;
}

/**
 * Four andesite rock shapes on one 32-triangle topology (subdivided octahedron):
 * 0 rounded boulder, 1 tilted slab, 2 blocky chunk, 3 jagged split rock.
 * Horizontal radius about 1 at scale 1, base sunk 0.2 below y = 0.
 */
export function buildRockGeometry(): THREE.BufferGeometry {
  const base = new THREE.OctahedronGeometry(1, 1);
  const src = (base.index ? base.toNonIndexed() : base).attributes.position.array as Float32Array;
  const variants: THREE.BufferGeometry[] = [];
  for (let v = 0; v < 4; v++) {
    const arr = new Float32Array(src.length);
    let minY = Infinity;
    for (let i = 0; i < src.length; i += 3) {
      const dx = src[i], dy = src[i + 1], dz = src[i + 2];
      let x = dx, y = dy, z = dz;
      if (v === 0) {
        const k = 1 + 0.12 * bump(dx, dy, dz, 2, 0.4);
        x = dx * k * 1.0; y = dy * k * 0.68; z = dz * k * 0.86;
      } else if (v === 1) {
        const k = 1 + 0.18 * bump(dx, dy, dz, 2.6, 1.9);
        x = dx * k * 1.25; y = dy * k * 0.32; z = dz * k * 0.92;
        y += x * 0.12;
      } else if (v === 2) {
        const m = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) || 1;
        const k = 1 + 0.08 * bump(dx, dy, dz, 3, 2.7);
        x = (dx + (dx / m - dx) * 0.65) * k * 0.72;
        y = (dy + (dy / m - dy) * 0.65) * k * 0.95;
        z = (dz + (dz / m - dz) * 0.65) * k * 0.76;
      } else {
        const k = 1 + 0.26 * bump(dx, dy, dz, 4.1, 5.3);
        x = dx * k + (dx > 0 ? 0.09 : 0); y = dy * k * 0.62; z = dz * k * 1.05;
      }
      arr[i] = x; arr[i + 1] = y; arr[i + 2] = z;
      if (y < minY) minY = y;
    }
    const sink = v === 1 ? 0.12 : 0.2;
    for (let i = 1; i < arr.length; i += 3) arr[i] += -minY - sink;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    variants.push(g);
  }
  base.dispose();
  const packed = packVariants(variants);
  packed.deleteAttribute('aPart');
  variants.forEach((g) => g.dispose());
  return packed;
}
