import * as THREE from 'three';
import { PALETTE } from '../config/styleGuide';
import { pbrAtlasMaterial, pbrLayer } from '../engine/textures';
import { basePlanar, buildDetailGeometry, detailMeshStep, detailPlanar, detailWeight, holeCells, sampleDetail, type BaseGrid, type TerrainDetail } from './terrainDetail';

export interface TerrainData {
  source: string;
  grid: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  originElevation: number;
  /** row-major, row 0 = north (minZ), col 0 = west (minX); meters relative to Old Main */
  heights: number[];
  /** optional fine patch over Tempe Butte (public/data/butte.json), see terrainDetail.ts */
  detail?: TerrainDetail | null;
}

/** Render grid of the base terrain mesh (PlaneGeometry segments per side). */
export const TERRAIN_RES = 160;
const holeCache = new WeakMap<TerrainDetail, ReturnType<typeof holeCells>>();
function holeOf(t: TerrainData): ReturnType<typeof holeCells> | null {
  const d = t.detail;
  if (!d) return null;
  let h = holeCache.get(d);
  if (!h) { h = holeCells(d, { minX: t.minX, maxX: t.maxX, minZ: t.minZ, maxZ: t.maxZ, res: TERRAIN_RES }); holeCache.set(d, h); }
  return h.i1 > h.i0 && h.j1 > h.j0 ? h : null;
}

/** Terrain height: the coarse grid, blended into the fine butte patch where there is one. */
export function sampleHeight(t: TerrainData, x: number, z: number): number {
  const base = sampleBase(t, x, z);
  const hole = t.detail ? holeOf(t) : null;
  if (!hole) return base;
  const w = detailWeight(hole, x, z);
  return w > 0 ? base + w * (sampleDetail(t.detail!, x, z) - base) : base;
}

/** Bilinear sample of the coarse grid. Outside the grid the edge value is used. */
export function sampleBase(t: TerrainData, x: number, z: number): number {
  const n = t.grid;
  const fx = Math.min(n - 1, Math.max(0, ((x - t.minX) / (t.maxX - t.minX)) * (n - 1)));
  const fz = Math.min(n - 1, Math.max(0, ((z - t.minZ) / (t.maxZ - t.minZ)) * (n - 1)));
  const i0 = Math.min(n - 2, Math.floor(fx)), j0 = Math.min(n - 2, Math.floor(fz));
  const tx = fx - i0, tz = fz - j0;
  const h = t.heights;
  const a = h[j0 * n + i0], b = h[j0 * n + i0 + 1], c = h[(j0 + 1) * n + i0], d = h[(j0 + 1) * n + i0 + 1];
  return a * (1 - tx) * (1 - tz) + b * tx * (1 - tz) + c * (1 - tx) * tz + d * tx * tz;
}

/** A flat pad cut into the terrain: rotated ellipse (half-axes rx, rz, yaw) at height y, blended over `blend` m. */
export interface TerrainCarve { cx: number; cz: number; yaw: number; rx: number; rz: number; y: number; blend?: number }

/** Apply carves on top of a base height (the stadium bowl is dug into the butte's saddle). */
export function carvedHeight(base: number, carves: readonly TerrainCarve[], x: number, z: number): number {
  let h = base;
  for (const c of carves) {
    const dx = x - c.cx, dz = z - c.cz;
    const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
    const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
    const r = Math.hypot(lx / c.rx, lz / c.rz); // 1 at the pad edge
    if (r <= 1) { h = c.y; continue; }
    const blend = c.blend ?? 30;
    const out = (r - 1) * Math.min(c.rx, c.rz); // approx metres past the edge
    if (out < blend) { const t = out / blend; const s = t * t * (3 - 2 * t); h = c.y + (h - c.y) * s; }
  }
  return h;
}

export class Terrain {
  readonly data: TerrainData;
  readonly mesh: THREE.Group;
  readonly carves: TerrainCarve[];

  constructor(data: TerrainData, carves: TerrainCarve[] = []) {
    this.data = data;
    this.carves = carves;
    this.mesh = this.buildMesh();
  }

  /** Data height with carves (the stadium bowl) applied: every mesh and query goes through this. */
  private field(x: number, z: number): number {
    return carvedHeight(sampleHeight(this.data, x, z), this.carves, x, z);
  }

  /**
   * Terrain height (m) at local x/z. On the fine butte patch this is the drawn surface itself: the
   * 2.5 m lidar grid has rock steps and cliff edges where bilinear and triangulated heights differ
   * by metres, and the player (and everything placed on the hill) must stand on what you see.
   */
  getTerrainHeight = (x: number, z: number): number => {
    const hole = holeOf(this.data);
    if (hole && x > hole.minX && x < hole.maxX && z > hole.minZ && z < hole.maxZ) return this.getRenderedHeight(x, z);
    return this.field(x, z);
  };

  /**
   * Height of the terrain surface exactly as drawn (flat triangles), which differs from
   * getTerrainHeight by up to tens of cm between vertices. Ground overlays use it so they neither
   * float nor sink.
   */
  getRenderedHeight = (x: number, z: number): number => {
    const d = this.data, hole = holeOf(d);
    const grid: BaseGrid = { minX: d.minX, maxX: d.maxX, minZ: d.minZ, maxZ: d.maxZ, res: TERRAIN_RES };
    const height = (px: number, pz: number) => this.field(px, pz);
    if (hole && x > hole.minX && x < hole.maxX && z > hole.minZ && z < hole.maxZ) {
      return detailPlanar(hole, this.detailStep, (px, pz) => {
        const edge = px <= hole.minX + 1e-3 || px >= hole.maxX - 1e-3 || pz <= hole.minZ + 1e-3 || pz >= hole.maxZ - 1e-3;
        return edge ? basePlanar(height, grid, px, pz) : height(px, pz);
      }, x, z);
    }
    if (!(x >= d.minX && x <= d.maxX && z >= d.minZ && z <= d.maxZ)) return height(x, z);
    return basePlanar(height, grid, x, z);
  };

  /** Vertex spacing of the fine butte mesh. */
  readonly detailStep = detailMeshStep(typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false));

  private buildMesh(): THREE.Group {
    const d = this.data;
    const res = TERRAIN_RES; // render grid finer than data grid for a smooth butte
    const w = d.maxX - d.minX, h = d.maxZ - d.minZ;
    const geo = new THREE.PlaneGeometry(w, h, res, res);
    geo.rotateX(-Math.PI / 2);
    geo.translate(d.minX + w / 2, 0, d.minZ + h / 2);
    geo.deleteAttribute('uv');
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const pbr = new Uint8Array(pos.count * 4);
    const granite = pbrLayer('granite'), rocky = pbrLayer('rocky');
    const c = new THREE.Color();
    const height = (x: number, z: number) => this.field(x, z);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, this.field(x, z));
      const rock = terrainGround(height, x, z, c);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
      pbr[i * 4] = granite; pbr[i * 4 + 1] = rocky; pbr[i * 4 + 2] = Math.round(rock * 255);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aPbr', new THREE.BufferAttribute(pbr, 4));
    const hole = holeOf(d);
    if (hole) {
      // cut the butte's cells out of the base mesh; the fine mesh fills them
      const src = geo.index!.array;
      const keep: number[] = [];
      for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
        if (i >= hole.i0 && i < hole.i1 && j >= hole.j0 && j < hole.j1) continue;
        const o = (j * res + i) * 6;
        for (let k = 0; k < 6; k++) keep.push(src[o + k]);
      }
      geo.setIndex(keep);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, terrainMaterial());
    mesh.name = 'terrain';
    mesh.receiveShadow = true;
    const parts: THREE.Object3D[] = [mesh];
    if (hole) {
      const grid: BaseGrid = { minX: d.minX, maxX: d.maxX, minZ: d.minZ, maxZ: d.maxZ, res };
      const fine = buildDetailGeometry(hole, this.detailStep, height, (x, z) => basePlanar(height, grid, x, z), (x, z, k, cols, pb) => {
        const rock = terrainGround(height, x, z, c);
        cols[k * 3] = c.r; cols[k * 3 + 1] = c.g; cols[k * 3 + 2] = c.b;
        pb[k * 4] = granite; pb[k * 4 + 1] = rocky; pb[k * 4 + 2] = Math.round(rock * 255);
      });
      const fineMesh = new THREE.Mesh(fine, terrainMaterial());
      fineMesh.name = 'terrain:butte';
      fineMesh.receiveShadow = true;
      fineMesh.castShadow = true; // the butte's ridges shade its own gullies at golden hour
      parts.push(fineMesh);
    }

    // Desert apron so the horizon never shows the edge of the data grid.
    const apron = new THREE.RingGeometry(Math.min(w, h) * 0.45, 9000, 48, 1);
    apron.rotateX(-Math.PI / 2);
    apron.deleteAttribute('uv');
    const n = apron.attributes.position.count;
    const ac = new Float32Array(n * 3), ap = new Uint8Array(n * 4);
    terrainGround(() => 0, 0, 0, c);
    for (let i = 0; i < n; i++) { ac[i * 3] = c.r; ac[i * 3 + 1] = c.g; ac[i * 3 + 2] = c.b; ap[i * 4] = granite; ap[i * 4 + 1] = granite; }
    apron.setAttribute('color', new THREE.BufferAttribute(ac, 3));
    apron.setAttribute('aPbr', new THREE.BufferAttribute(ap, 4));
    // sit below the lowest ground in the grid, so where the ring overlaps the data it never covers it
    const gy = geo.attributes.position;
    let lowest = Infinity;
    for (let i = 0; i < gy.count; i++) lowest = Math.min(lowest, gy.getY(i));
    apron.translate(d.minX + w / 2, Math.min(-0.6, lowest - 0.5), d.minZ + h / 2);
    const apronMesh = new THREE.Mesh(apron, terrainMaterial());
    apronMesh.name = 'terrain:apron';
    apronMesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(...parts, apronMesh);
    return g;
  }
}

const GRAVEL = new THREE.Color(PALETTE.DESERT_GRAVEL);
const BASE = new THREE.Color(PALETTE.DESERT_GRAVEL).lerp(new THREE.Color(PALETTE.CONCRETE_WALK), 0.35);
const ROCK = new THREE.Color('#5a4a3e'); // Tempe Butte andesite, dark brown

/**
 * Average albedo of the bare ground at (x, z) into `target`, and how rocky it is (0 = decomposed granite,
 * 1 = butte rock), from elevation and slope. Paths and lawns use it so their feathered edges match.
 */
export function terrainGround(heightAt: (x: number, z: number) => number, x: number, z: number, target: THREE.Color): number {
  const y = heightAt(x, z);
  const slope = Math.abs(heightAt(x + 4, z) - heightAt(x - 4, z)) + Math.abs(heightAt(x, z + 4) - heightAt(x, z - 4));
  const elevT = Math.min(1, Math.max(0, (y - 2) / 10));
  const rock = Math.min(1, Math.max(0, (slope - 2.5) / 7 + Math.max(0, y - 14) / 30));
  target.copy(BASE).lerp(GRAVEL, elevT).lerp(ROCK, rock * 0.8);
  return rock;
}

let terrainMat: THREE.MeshStandardMaterial | null = null;
/** Decomposed granite blending into rocky butte by an aPbr mix (axis jitter hides the box-mapping seam on slopes). */
export function terrainMaterial(): THREE.MeshStandardMaterial {
  terrainMat ??= pbrAtlasMaterial({ axisJitter: 0.2, key: 'terrain' });
  return terrainMat;
}
