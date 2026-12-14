import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { MeshBuilder } from '../engine/meshBuilder';
import { solidMaterial } from '../engine/materials';
import { rng } from './geom';

export type Species = 'palm' | 'paloverde' | 'saguaro';
export interface TreeRecord { x: number; z: number; species: Species }

/** Mexican fan palm (Washingtonia robusta): tall slim trunk, shag skirt, fan crown. Height ~1 unit = 1 m, total ~17 m. */
export function palmGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const H = 15.5;
  b.cylinder(0.2, 0.36, H, 0, H / 2, 0, PALETTE.PALM_TRUNK, { segments: 7 });
  b.cylinder(0.55, 0.42, 1.6, 0, H - 0.4, 0, PALETTE.ARCADE_SHADOW, { segments: 7 }); // dead-frond skirt
  const frond = new THREE.ConeGeometry(0.75, 4.2, 4, 1);
  frond.translate(0, 2.1, 0);
  const n = 13;
  for (let i = 0; i < n; i++) {
    const yaw = (i / n) * Math.PI * 2;
    const droop = 0.85 + (i % 3) * 0.25;
    b.geometry(frond, 0, H + 0.5, 0, i % 2 ? PALETTE.PALM_FROND : new THREE.Color(PALETTE.PALM_FROND).lerp(new THREE.Color(PALETTE.CAMPUS_LAWN), 0.3), { rotY: yaw, rotZ: droop, scale: [1, 1, 0.25] });
  }
  b.cylinder(0.3, 0.5, 1.0, 0, H + 0.6, 0, PALETTE.PALM_FROND, { segments: 6 });
  frond.dispose();
  return b.solidGeometry();
}

/** Palo verde: green bark, low multi-trunk, airy flattened canopy (~6 m). */
export function paloVerdeGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const r = rng(7);
  b.cylinder(0.12, 0.2, 2.2, 0, 1.1, 0, EXTENDED.PALO_VERDE_BARK, { segments: 6 });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    b.cylinder(0.06, 0.1, 2.0, Math.cos(a) * 0.5, 2.6, Math.sin(a) * 0.5, EXTENDED.PALO_VERDE_BARK, { segments: 5, rotZ: Math.cos(a) * 0.5, rotX: -Math.sin(a) * 0.5 });
  }
  // Canopy: a dome of small jittered leaf clusters in three greens, with normals
  // pointing out from the canopy centre so the crown shades softly like foliage
  // instead of showing every facet.
  const leaf = new THREE.Color(EXTENDED.PALO_VERDE_LEAF);
  const shades = [leaf.clone().multiplyScalar(0.82), leaf.clone(), leaf.clone().lerp(new THREE.Color('#d8d27a'), 0.18)];
  for (let i = 0; i < 16; i++) {
    const blob = new THREE.IcosahedronGeometry(1, 0);
    const p = blob.attributes.position;
    for (let k = 0; k < p.count; k++) p.setXYZ(k, p.getX(k) * (0.8 + r() * 0.4), p.getY(k) * (0.8 + r() * 0.4), p.getZ(k) * (0.8 + r() * 0.4));
    const a = r() * Math.PI * 2, d = i < 2 ? r() * 0.6 : 0.9 + r() * 1.7;
    const y = 3.5 + (1 - d / 2.6) * 0.9 + r() * 0.4;
    const s = 0.75 + r() * 0.45;
    b.geometry(blob, Math.cos(a) * d, y, Math.sin(a) * d, shades[i % 3], { scale: [s * 1.25, s * 0.7, s * 1.25], rotY: r() * 3 });
    blob.dispose();
  }
  const g = b.solidGeometry();
  const pos = g.attributes.position, nor = g.attributes.normal;
  const c = new THREE.Vector3(0, 3.0, 0), v = new THREE.Vector3();
  for (let k = 0; k < pos.count; k++) {
    if (pos.getY(k) < 2.9) continue;
    v.set(pos.getX(k), (pos.getY(k) - c.y) * 1.8, pos.getZ(k)).normalize();
    nor.setXYZ(k, v.x, v.y, v.z);
  }
  return g;
}

/** Saguaro: column with two upturned arms (~7 m). */
export function saguaroGeometry(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const c = EXTENDED.SAGUARO;
  b.cylinder(0.38, 0.42, 6.4, 0, 3.2, 0, c, { segments: 10 });
  b.geometry(new THREE.SphereGeometry(0.38, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), 0, 6.4, 0, c);
  const arm = (side: number, y: number, reach: number, up: number) => {
    b.cylinder(0.24, 0.24, reach, side * reach / 2, y, 0, c, { segments: 8, rotZ: Math.PI / 2 });
    b.cylinder(0.25, 0.25, up, side * reach, y + up / 2, 0, c, { segments: 8 });
    b.geometry(new THREE.SphereGeometry(0.25, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), side * reach, y + up, 0, c);
  };
  arm(1, 2.8, 1.1, 2.1);
  arm(-1, 3.5, 0.9, 1.6);
  return b.solidGeometry();
}

const FACTORIES: Record<Species, () => THREE.BufferGeometry> = { palm: palmGeometry, paloverde: paloVerdeGeometry, saguaro: saguaroGeometry };

/** One InstancedMesh per species: 3 draw calls for every plant on campus. */
export function buildVegetation(trees: TreeRecord[], heightAt: (x: number, z: number) => number, blocked?: (x: number, z: number) => boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = 'vegetation';
  const r = rng(42);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  for (const sp of Object.keys(FACTORIES) as Species[]) {
    const list = trees.filter((t) => t.species === sp && !(blocked?.(t.x, t.z)));
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(FACTORIES[sp](), solidMaterial, list.length);
    mesh.name = `vegetation:${sp}`;
    list.forEach((t, i) => {
      const k = sp === 'palm' ? 0.85 + r() * 0.3 : 0.75 + r() * 0.5;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2);
      s.set(k, k, k);
      p.set(t.x, heightAt(t.x, t.z) - 0.1, t.z);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
