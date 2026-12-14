import * as THREE from 'three';
import { PALETTE } from '../config/styleGuide';
import { overlayMaterial, solidMaterial } from '../engine/materials';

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

export class Terrain {
  readonly data: TerrainData;
  readonly mesh: THREE.Group;

  constructor(data: TerrainData) {
    this.data = data;
    this.mesh = this.buildMesh();
  }

  /** Terrain height (m) at local x/z. */
  getTerrainHeight = (x: number, z: number): number => sampleHeight(this.data, x, z);

  private buildMesh(): THREE.Group {
    const d = this.data;
    const res = 160; // render grid finer than data grid for a smooth butte
    const w = d.maxX - d.minX, h = d.maxZ - d.minZ;
    const geo = new THREE.PlaneGeometry(w, h, res, res);
    geo.rotateX(-Math.PI / 2);
    geo.translate(d.minX + w / 2, 0, d.minZ + h / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const gravel = new THREE.Color(PALETTE.DESERT_GRAVEL);
    const rock = new THREE.Color(PALETTE.ARCADE_SHADOW);
    const base = new THREE.Color(PALETTE.DESERT_GRAVEL).lerp(new THREE.Color(PALETTE.CONCRETE_WALK), 0.35);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const y = sampleHeight(d, x, z);
      pos.setY(i, y);
      const slope = Math.abs(sampleHeight(d, x + 4, z) - sampleHeight(d, x - 4, z)) + Math.abs(sampleHeight(d, x, z + 4) - sampleHeight(d, x, z - 4));
      const elevT = Math.min(1, Math.max(0, (y - 2) / 10));
      c.copy(base).lerp(gravel, elevT).lerp(rock, Math.min(0.55, slope / 14));
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, solidMaterial);
    mesh.name = 'terrain';
    mesh.receiveShadow = true;

    // Desert apron so the horizon never shows the edge of the data grid.
    const apron = new THREE.RingGeometry(Math.min(w, h) * 0.45, 9000, 48, 1);
    apron.rotateX(-Math.PI / 2);
    const ac = new Float32Array(apron.attributes.position.count * 3);
    for (let i = 0; i < apron.attributes.position.count; i++) { ac[i * 3] = base.r; ac[i * 3 + 1] = base.g; ac[i * 3 + 2] = base.b; }
    apron.setAttribute('color', new THREE.BufferAttribute(ac, 3));
    apron.translate(d.minX + w / 2, -0.6, d.minZ + h / 2);
    const apronMesh = new THREE.Mesh(apron, overlayMaterial);
    apronMesh.name = 'terrain:apron';
    apronMesh.receiveShadow = true;
    const g = new THREE.Group();
    g.add(mesh, apronMesh);
    return g;
  }
}
