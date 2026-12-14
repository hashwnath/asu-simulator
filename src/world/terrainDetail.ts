/**
 * Fine elevation patch for Tempe Butte ("A" Mountain), baked by scripts/fetch-butte-data.mjs into
 * public/data/butte.json (USGS 3DEP, about 2.5 m spacing).
 *
 * The campus terrain is a 64 x 64 grid drawn as a 160 x 160 mesh (about 11 x 13 m quads), which
 * smooths the butte into a blob. Here a rectangle of base-mesh cells over the butte (the "hole",
 * snapped to base-mesh grid lines) is cut out of the base mesh and filled with a fine mesh:
 *  - inside the hole the height blends from the base surface (at the hole edge) to the fine DEM
 *    (BLEND m inside), so physics and rendering agree and nothing jumps at the seam;
 *  - the fine mesh's border vertices lie exactly on the base mesh's own triangle edges, so the seam
 *    has no cracks and no z-fighting.
 */
import * as THREE from 'three';
import { decodeHeights } from './heightCodec';

export interface ButteJson {
  source: string;
  originElevation: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  nx: number; nz: number; step: number;
  /** older format: base64 Int16, centimetres relative to originElevation, row 0 = north */
  heightsCm?: string;
  /** current format: residual-coded heights (src/world/heightCodec.ts) in steps of heightsQuantCm, row 0 = north */
  heights?: string;
  heightsQuantCm?: number;
  osm?: { id: number; type: 'node' | 'way'; tags: Record<string, string>; pts: [number, number][] }[];
  peak?: { x: number; z: number; h: number };
}

export interface TerrainDetail {
  source: string;
  minX: number; maxX: number; minZ: number; maxZ: number;
  nx: number; nz: number; step: number;
  heights: Float32Array;
  osm: NonNullable<ButteJson['osm']>;
}

/** Blend band (m) from the hole edge inward. */
export const DETAIL_BLEND = 45;

export function decodeDetail(j: ButteJson, originElevation: number): TerrainDetail | null {
  if (!j || !(j.nx > 1) || !(j.nz > 1)) return null;
  let cm: ArrayLike<number> | null = null;
  if (j.heights) cm = decodeHeights(j.heights, j.nx, j.nz, j.heightsQuantCm ?? 1);
  else if (j.heightsCm) {
    const bin = atob(j.heightsCm);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    cm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
  }
  if (!cm || cm.length !== j.nx * j.nz) return null;
  // datum: butte.json stores heights against the originElevation it was baked with
  const shift = (j.originElevation ?? originElevation) - originElevation;
  const heights = new Float32Array(cm.length);
  for (let i = 0; i < cm.length; i++) heights[i] = cm[i] / 100 + shift;
  return { source: j.source, minX: j.minX, maxX: j.maxX, minZ: j.minZ, maxZ: j.maxZ, nx: j.nx, nz: j.nz, step: j.step, heights, osm: j.osm ?? [] };
}

/** Bilinear sample of the fine DEM (clamped to the patch). */
export function sampleDetail(d: TerrainDetail, x: number, z: number): number {
  const fx = Math.min(d.nx - 1, Math.max(0, (x - d.minX) / d.step));
  const fz = Math.min(d.nz - 1, Math.max(0, (z - d.minZ) / d.step));
  const i = Math.min(d.nx - 2, Math.floor(fx)), j = Math.min(d.nz - 2, Math.floor(fz));
  const tx = fx - i, tz = fz - j, h = d.heights, n = d.nx;
  return h[j * n + i] * (1 - tx) * (1 - tz) + h[j * n + i + 1] * tx * (1 - tz) + h[(j + 1) * n + i] * (1 - tx) * tz + h[(j + 1) * n + i + 1] * tx * tz;
}

export interface BaseGrid { minX: number; maxX: number; minZ: number; maxZ: number; res: number }

/** Base-mesh cell rectangle [i0, i1) x [j0, j1) that lies inside the patch (1 m margin). */
export function holeCells(d: TerrainDetail, g: BaseGrid): { i0: number; i1: number; j0: number; j1: number; minX: number; maxX: number; minZ: number; maxZ: number } {
  const cx = (g.maxX - g.minX) / g.res, cz = (g.maxZ - g.minZ) / g.res;
  const i0 = Math.max(0, Math.ceil((d.minX + 1 - g.minX) / cx)), i1 = Math.min(g.res, Math.floor((d.maxX - 1 - g.minX) / cx));
  const j0 = Math.max(0, Math.ceil((d.minZ + 1 - g.minZ) / cz)), j1 = Math.min(g.res, Math.floor((d.maxZ - 1 - g.minZ) / cz));
  return { i0, i1, j0, j1, minX: g.minX + i0 * cx, maxX: g.minX + i1 * cx, minZ: g.minZ + j0 * cz, maxZ: g.minZ + j1 * cz };
}

/** 0 at the hole edge, 1 from DETAIL_BLEND inward (smoothstep). */
export function detailWeight(hole: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, z: number): number {
  const e = Math.min(x - hole.minX, hole.maxX - x, z - hole.minZ, hole.maxZ - z);
  if (e <= 0) return 0;
  const t = Math.min(1, e / DETAIL_BLEND);
  return t * t * (3 - 2 * t);
}

/**
 * Height of the base mesh as drawn (PlaneGeometry triangles: per quad, NW-SW-NE and SW-SE-NE),
 * from a height function evaluated at base vertices.
 */
export function basePlanar(h: (x: number, z: number) => number, g: BaseGrid, x: number, z: number): number {
  const cx = (g.maxX - g.minX) / g.res, cz = (g.maxZ - g.minZ) / g.res;
  const fu = (x - g.minX) / cx, fv = (z - g.minZ) / cz;
  const i = Math.min(g.res - 1, Math.max(0, Math.floor(fu))), j = Math.min(g.res - 1, Math.max(0, Math.floor(fv)));
  const u = fu - i, v = fv - j;
  const x0 = g.minX + i * cx, z0 = g.minZ + j * cz;
  const hNE = h(x0 + cx, z0), hSW = h(x0, z0 + cz);
  if (u + v <= 1) { const hNW = h(x0, z0); return hNW + u * (hNE - hNW) + v * (hSW - hNW); }
  const hSE = h(x0 + cx, z0 + cz);
  return hSE + (1 - u) * (hSW - hSE) + (1 - v) * (hNE - hSE);
}

/** Vertex spacing of the fine mesh (m). */
export function detailMeshStep(mobile: boolean): number { return mobile ? 4 : 2.5; }

/**
 * Fine mesh filling the hole. Border vertices sit on the base mesh's planar triangles (crack-free);
 * interior vertices use `height` (the blended physics height). `ground` fills colour / aPbr like the
 * base mesh does.
 */
/** A hole rectangle, with the base-cell counts it spans when it came from holeCells. */
export interface HoleRect { minX: number; maxX: number; minZ: number; maxZ: number; i0?: number; i1?: number; j0?: number; j1?: number }

/**
 * Fine-mesh vertex counts across the hole. When the hole spans whole base cells, each base cell is
 * split into a whole number of fine cells, so every base-mesh vertex on the hole's edge is also a
 * fine-mesh vertex: no T-junction, so no crack along the seam.
 */
export function detailDims(hole: HoleRect, step: number): { nx: number; nz: number } {
  const w = hole.maxX - hole.minX, d = hole.maxZ - hole.minZ;
  if (hole.i0 !== undefined && hole.i1 !== undefined && hole.j0 !== undefined && hole.j1 !== undefined && hole.i1 > hole.i0 && hole.j1 > hole.j0) {
    const cx = hole.i1 - hole.i0, cz = hole.j1 - hole.j0;
    return { nx: cx * Math.max(1, Math.round(w / cx / step)), nz: cz * Math.max(1, Math.round(d / cz / step)) };
  }
  return { nx: Math.max(2, Math.round(w / step)), nz: Math.max(2, Math.round(d / step)) };
}

export function buildDetailGeometry(
  hole: HoleRect,
  step: number,
  height: (x: number, z: number) => number,
  border: (x: number, z: number) => number,
  ground: (x: number, z: number, i: number, colors: Float32Array, pbr: Uint8Array) => void,
): THREE.BufferGeometry {
  const w = hole.maxX - hole.minX, d = hole.maxZ - hole.minZ;
  const { nx, nz } = detailDims(hole, step);
  const count = (nx + 1) * (nz + 1);
  const pos = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const pbr = new Uint8Array(count * 4);
  for (let j = 0, k = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++, k++) {
      const x = hole.minX + (w * i) / nx, z = hole.minZ + (d * j) / nz;
      const edge = i === 0 || j === 0 || i === nx || j === nz;
      pos[k * 3] = x; pos[k * 3 + 1] = edge ? border(x, z) : height(x, z); pos[k * 3 + 2] = z;
      ground(x, z, k, colors, pbr);
    }
  }
  const idx = new Uint32Array(nx * nz * 6);
  for (let j = 0, n = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, e = c + 1;
    // same diagonal as PlaneGeometry (NW-SW-NE, SW-SE-NE)
    idx[n++] = a; idx[n++] = c; idx[n++] = b;
    idx[n++] = c; idx[n++] = e; idx[n++] = b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('aPbr', new THREE.BufferAttribute(pbr, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Rendered height of the fine mesh at (x, z) (its own triangulation), for props that must not float. */
export function detailPlanar(hole: HoleRect, step: number, at: (x: number, z: number) => number, x: number, z: number): number {
  const { nx, nz } = detailDims(hole, step);
  return planarGrid(at, hole, nx, nz, x, z);
}

function planarGrid(at: (x: number, z: number) => number, r: { minX: number; maxX: number; minZ: number; maxZ: number }, nx: number, nz: number, x: number, z: number): number {
  const cx = (r.maxX - r.minX) / nx, cz = (r.maxZ - r.minZ) / nz;
  const fu = (x - r.minX) / cx, fv = (z - r.minZ) / cz;
  const i = Math.min(nx - 1, Math.max(0, Math.floor(fu))), j = Math.min(nz - 1, Math.max(0, Math.floor(fv)));
  const u = fu - i, v = fv - j;
  const x0 = r.minX + i * cx, z0 = r.minZ + j * cz;
  const hNE = at(x0 + cx, z0), hSW = at(x0, z0 + cz);
  if (u + v <= 1) { const hNW = at(x0, z0); return hNW + u * (hNE - hNW) + v * (hSW - hNW); }
  const hSE = at(x0 + cx, z0 + cz);
  return hSE + (1 - u) * (hSW - hSE) + (1 - v) * (hNE - hSE);
}

/**
 * Grade the fine DEM to a plane under a structure set into the hillside (the gold "A" sits on
 * a graded bed): least-squares plane through the ground within `r`, full inside `r`, smoothstep
 * back to the lidar surface over `blend`. Without it the 2.5 m rock texture under the letter makes
 * the slab hang out of the slope on one side and sink on the other.
 */
export function gradeToPlane(d: TerrainDetail, cx: number, cz: number, r: number, blend: number): void {
  let n = 0, sx = 0, sz = 0, sh = 0, sxx = 0, szz = 0, sxz = 0, sxh = 0, szh = 0;
  const cells: { k: number; dist: number; x: number; z: number }[] = [];
  for (let j = 0; j < d.nz; j++) for (let i = 0; i < d.nx; i++) {
    const x = d.minX + i * d.step, z = d.minZ + j * d.step;
    const dist = Math.hypot(x - cx, z - cz);
    if (dist > r + blend) continue;
    const k = j * d.nx + i;
    cells.push({ k, dist, x, z });
    if (dist > r) continue;
    const u = x - cx, v = z - cz, h = d.heights[k];
    n++; sx += u; sz += v; sh += h; sxx += u * u; szz += v * v; sxz += u * v; sxh += u * h; szh += v * h;
  }
  if (n < 6) return;
  // normal equations for h = a + b*u + c*v
  const M = [[n, sx, sz], [sx, sxx, sxz], [sz, sxz, szz]], y = [sh, sxh, szh];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  if (Math.abs(D) < 1e-9) return;
  const col = (c: number) => M.map((row, i) => row.map((v, j) => (j === c ? y[i] : v)));
  const a = det(col(0)) / D, b = det(col(1)) / D, c = det(col(2)) / D;
  for (const e of cells) {
    const t = e.dist <= r ? 1 : 1 - Math.min(1, (e.dist - r) / blend);
    const w = t * t * (3 - 2 * t);
    d.heights[e.k] += (a + b * (e.x - cx) + c * (e.z - cz) - d.heights[e.k]) * w;
  }
}
