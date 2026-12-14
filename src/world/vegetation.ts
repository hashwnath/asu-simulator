import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { MeshBuilder } from '../engine/meshBuilder';
import { rng } from './geom';
import { adoptSolid, BARK, triangleCount } from './plants/builder';
import {
  agaveGeometry, bedGeometry, datePalmGeometry, fanPalmGeometry, impostorGeometry, mesquiteGeometry, oliveGeometry,
  paloVerdeTreeGeometry, shrubGeometry,
} from './plants/geometry';
import { LOD_NEAR, VegetationLod } from './plants/lod';
import { plantMaterials } from './plants/material';
import { planPlants, variantCount, type PathLike, type PlanOptions, type PlantInstance, type PlantKind } from './plants/placement';

/**
 * Campus vegetation.
 *
 * Species follow the real Tempe campus: Medjool date palms in two rows along
 * Palm Walk, Mexican fan palms along the main streets, palo verde, mesquite
 * and olive elsewhere, with decomposed-granite planting beds of shrubs and
 * agave (rules and sources in plants/placement.ts and plants/geometry.ts).
 *
 * Rendering: every plant is an instance in ONE BatchedMesh (multi-draw, one
 * draw call, casts shadows) that holds all near-LOD species, plus ONE
 * BatchedMesh of crossed-card impostors (no shadows) for trees beyond
 * ~250 m. Both share one material and a canvas-painted foliage atlas. The near
 * batch re-splits LOD from the camera in onBeforeRender; BatchedMesh then
 * frustum-culls and front-to-back sorts per instance. 2 draw calls in the main
 * pass, 1 in the shadow pass.
 *
 * Techniques (pages opened 2026-12-14): alpha-tested cards with outward
 * normals, "fluffy trees" https://javascriptweekly.com/link/131623/web ;
 * shared wind field + far impostors tiering
 * https://masterallarts.pages.dev/learn/threejs-from-zero/s12-05-foliage-wind-imposters/ ;
 * Slow Roads' 3D trees with 2D impostors https://web.dev/case-studies/slow-roads.md.txt .
 */

/** Species as stored in vegetation.json. */
export type Species = 'palm' | 'paloverde' | 'saguaro';
export interface TreeRecord { x: number; z: number; species: Species }

export interface VegetationOptions extends PlanOptions { paths?: PathLike[] }

/**
 * Legacy single-mesh shapes (solid vertex colours) kept for the lab scene and
 * palmWalk.ts; the campus now uses buildVegetation below.
 */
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


const IMPOSTOR: Partial<Record<PlantKind, () => THREE.BufferGeometry>> = {
  datepalm: () => impostorGeometry('impDate'),
  fanpalm: () => impostorGeometry('impFan'),
  paloverde: () => impostorGeometry('impPaloverde'),
  mesquite: () => impostorGeometry('impBroad', [0.86, 0.97, 0.82]),
  olive: () => impostorGeometry('impBroad', [1.12, 1.08, 1.12]),
};

function nearGeometry(kind: PlantKind, v: number): THREE.BufferGeometry {
  switch (kind) {
    case 'datepalm': return datePalmGeometry(v);
    case 'fanpalm': return fanPalmGeometry(v);
    case 'paloverde': return paloVerdeTreeGeometry(v);
    case 'mesquite': return mesquiteGeometry(v);
    case 'olive': return oliveGeometry(v);
    case 'shrub': return shrubGeometry(v);
    case 'agave': return agaveGeometry(v);
    case 'bed': return bedGeometry(v);
    case 'saguaro': return adoptSolid(saguaroGeometry(), BARK.CACTUS);
  }
}

/** LOD distance per kind: ground plants dissolve out well before trees. */
export function lodDistance(kind: PlantKind): number {
  return kind === 'shrub' || kind === 'agave' ? 160 : kind === 'bed' ? 140 : kind === 'saguaro' ? 320 : LOD_NEAR;
}

/** Plant batch that re-splits LOD from whichever perspective camera renders it. */
export class PlantBatch extends THREE.BatchedMesh {
  lod: VegetationLod | null = null;
  private static readonly cam = new THREE.Vector3();
  override onBeforeRender(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, geometry: THREE.BufferGeometry, material: THREE.Material, group: THREE.Group): void {
    if (this.lod && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const p = PlantBatch.cam.setFromMatrixPosition(camera.matrixWorld);
      this.lod.update(p.x, p.z);
    }
    super.onBeforeRender(renderer, scene, camera, geometry, material, group);
  }
}

export interface VegetationStats {
  plants: number;
  byKind: Record<string, number>;
  nearTriangles: Record<string, number>;
  impostorTriangles: number;
}

/** Plant list for the campus (no GPU objects; see plants/placement.ts). */
export function planVegetation(trees: TreeRecord[], blocked?: (x: number, z: number) => boolean, opts: VegetationOptions = {}): PlantInstance[] {
  return planPlants(trees, blocked, opts);
}

/**
 * Build the campus vegetation: 2 draw calls (near batch + impostor batch).
 * `blocked` keeps plants off buildings and landmarks. Pass `opts.paths` so Palm
 * Walk follows the OSM walk and plants stay off roads and paths, and
 * `opts.footprintBlocked` (buildings only) for the Palm Walk rows.
 */
export function buildVegetation(trees: TreeRecord[], heightAt: (x: number, z: number) => number, blocked?: (x: number, z: number) => boolean, opts: VegetationOptions = {}): THREE.Group {
  return buildPlantBatches(planPlants(trees, blocked, opts), heightAt);
}

/** Batch an explicit plant list (2 draw calls); used by buildVegetation and the A Mountain hike. */
export function buildPlantBatches(plants: PlantInstance[], heightAt: (x: number, z: number) => number, name = 'vegetation'): THREE.Group {
  const group = new THREE.Group();
  group.name = name;
  const { material, depth } = plantMaterials();

  // geometry per (kind, variant), near and far
  const nearGeo = new Map<string, THREE.BufferGeometry>();
  const farGeo = new Map<PlantKind, THREE.BufferGeometry>();
  for (const p of plants) {
    const key = `${p.kind}:${p.variant % variantCount(p.kind)}`;
    if (!nearGeo.has(key)) nearGeo.set(key, nearGeometry(p.kind, p.variant % variantCount(p.kind)));
    const f = IMPOSTOR[p.kind];
    if (f && !farGeo.has(p.kind)) farGeo.set(p.kind, f());
  }
  const sum = (gs: Iterable<THREE.BufferGeometry>) => {
    let v = 0, i = 0;
    for (const g of gs) { v += g.attributes.position.count; i += g.index!.count; }
    return [Math.max(v, 3), Math.max(i, 3)];
  };
  const farCount = plants.filter((p) => farGeo.has(p.kind)).length;
  const [nv, ni] = sum(nearGeo.values());
  const near = new PlantBatch(Math.max(plants.length, 1), nv, ni, material);
  near.name = `${name}:near`;
  near.customDepthMaterial = depth;
  near.castShadow = true;
  near.receiveShadow = true;
  const [fv, fi] = sum(farGeo.values());
  const far = new PlantBatch(Math.max(farCount, 1), fv, fi, material);
  far.name = `${name}:impostors`;
  far.castShadow = false;
  far.receiveShadow = false;

  const nearIds = new Map<string, number>(), farIds = new Map<PlantKind, number>();
  for (const [k, g] of nearGeo) nearIds.set(k, near.addGeometry(g));
  for (const [k, g] of farGeo) farIds.set(k, far.addGeometry(g));

  const n = plants.length;
  const xs = new Float32Array(n), zs = new Float32Array(n), nIds = new Int32Array(n), fIds = new Int32Array(n).fill(-1);
  const dist = new Float32Array(n), tint = new Float32Array(n * 3);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const stats: VegetationStats = { plants: n, byKind: {}, nearTriangles: {}, impostorTriangles: 0 };
  plants.forEach((p, i) => {
    const key = `${p.kind}:${p.variant % variantCount(p.kind)}`;
    const y = heightAt(p.x, p.z) - (p.kind === 'bed' ? 0 : 0.05);
    q.setFromAxisAngle(Y, p.yaw);
    if (Array.isArray(p.scale)) s.set(p.scale[0], p.scale[1], p.scale[2]); else s.setScalar(p.scale);
    m.compose(pos.set(p.x, y, p.z), q, s);
    const id = near.addInstance(nearIds.get(key)!);
    near.setMatrixAt(id, m);
    near.setVisibleAt(id, false);
    nIds[i] = id;
    const fg = farIds.get(p.kind);
    if (fg !== undefined) {
      const fid = far.addInstance(fg);
      // impostors face a fixed yaw so their crossed cards never line up edge-on in rows
      m.compose(pos, q.setFromAxisAngle(Y, p.yaw * 0.25), s.setScalar(Array.isArray(p.scale) ? 1 : p.scale));
      far.setMatrixAt(fid, m);
      far.setVisibleAt(fid, false);
      fIds[i] = fid;
    }
    xs[i] = p.x; zs[i] = p.z;
    dist[i] = lodDistance(p.kind);
    tint.set(p.tint, i * 3);
    stats.byKind[p.kind] = (stats.byKind[p.kind] ?? 0) + 1;
    stats.nearTriangles[key] = triangleCount(nearGeo.get(key)!);
  });
  for (const g of farGeo.values()) stats.impostorTriangles = Math.max(stats.impostorTriangles, triangleCount(g));

  const lod = new VegetationLod(xs, zs, nIds, fIds, dist, tint, near, far, 3);
  lod.update(0, 0, true);
  near.lod = lod;
  far.lod = lod;
  near.computeBoundingBox();
  near.computeBoundingSphere();
  far.computeBoundingBox();
  far.computeBoundingSphere();
  group.add(near, far);
  group.userData = { lod, stats, plants };
  return group;
}
