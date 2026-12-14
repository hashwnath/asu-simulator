import * as THREE from 'three';
import { PALETTE } from '../config/styleGuide';
import { pbrAtlasMaterial, pbrLayer } from '../engine/textures';

export interface TerrainData {
  source: string;
  grid: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  originElevation: number;
  /** row-major, row 0 = north (minZ), col 0 = west (minX); meters relative to Old Main */
  heights: number[];
}

/** Bilinear height sample. Outside the grid the edge value is used. */
export function sampleHeight(t: TerrainData, x: number, z: number): number {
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

  /** Terrain height (m) at local x/z, with carves applied. */
  getTerrainHeight = (x: number, z: number): number => carvedHeight(sampleHeight(this.data, x, z), this.carves, x, z);

  private buildMesh(): THREE.Group {
    const d = this.data;
    const res = 160; // render grid finer than data grid for a smooth butte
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
    const height = this.getTerrainHeight;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, height(x, z));
      const rock = terrainGround(height, x, z, c);
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
      pbr[i * 4] = granite; pbr[i * 4 + 1] = rocky; pbr[i * 4 + 2] = Math.round(rock * 255);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aPbr', new THREE.BufferAttribute(pbr, 4));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, terrainMaterial());
    mesh.name = 'terrain';
    mesh.receiveShadow = true;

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
    apron.translate(d.minX + w / 2, -0.6, d.minZ + h / 2);
    const apronMesh = new THREE.Mesh(apron, terrainMaterial());
    apronMesh.name = 'terrain:apron';
    apronMesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(mesh, apronMesh);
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
