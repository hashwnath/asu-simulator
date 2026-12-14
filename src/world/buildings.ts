import * as THREE from 'three';
import { BUILDING_COLORS } from '../config/styleGuide';
import { LANDMARKS, type LandmarkDef, type LandmarkId } from '../config/landmarks';
import { facadeMaterial, windowMaterial } from '../engine/materials';
import { centroid, pointInPolygon, polygonArea, type Poly } from './geom';
import { toLocal } from './projection';
import type { CollisionWorld } from '../player/collision';

export interface BuildingRecord {
  id: string;
  name: string | null;
  h: number;
  kind: 'generic' | 'brick' | 'stucco';
  landmark: LandmarkId | null;
  poly: Poly;
}

export interface ResolvedLandmark extends LandmarkDef {
  x: number;
  z: number;
  /** true when the position came from a matching OSM footprint */
  fromOsm: boolean;
}

/** Use real OSM centroids for landmarks when the baked data matched them by name. */
export function resolveLandmarkCentroids(buildings: BuildingRecord[]): ResolvedLandmark[] {
  return LANDMARKS.map((l) => {
    const matches = buildings.filter((b) => b.landmark === l.id);
    if (matches.length && l.id !== 'palmWalk') {
      const biggest = matches.reduce((a, b) => (Math.abs(polygonArea(b.poly)) > Math.abs(polygonArea(a.poly)) ? b : a));
      const [x, z] = centroid(biggest.poly);
      return { ...l, x, z, fromOsm: true };
    }
    const p = toLocal(l.lat, l.lon);
    return { ...l, x: p.x, z: p.z, fromOsm: false };
  });
}

/** Generic buildings that a hero landmark module replaces. */
export function isReplacedByLandmark(b: BuildingRecord, landmarks: ResolvedLandmark[]): boolean {
  if (b.landmark && b.landmark !== 'palmWalk') return true;
  const [cx, cz] = centroid(b.poly);
  return landmarks.some((l) => l.clearRadius > 0 && Math.hypot(cx - l.x, cz - l.z) < l.clearRadius);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

/**
 * Merge every generic OSM extrusion into one wall/roof mesh plus one window mesh:
 * two draw calls for the whole campus.
 */
export function buildBuildings(
  records: BuildingRecord[],
  landmarks: ResolvedLandmark[],
  heightAt: (x: number, z: number) => number,
  collisions: CollisionWorld,
): { group: THREE.Group; kept: BuildingRecord[] } {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const wPos: number[] = [], wNor: number[] = [], wLit: number[] = [], wFac: number[] = [];
  const kept: BuildingRecord[] = [];
  const facade = new THREE.Color(), roof = new THREE.Color();
  const roofBase = new THREE.Color(BUILDING_COLORS.roof);

  const pushTri = (P: number[], N: number[], a: number[], b: number[], c: number[], n: number[]) => {
    P.push(...a, ...b, ...c);
    N.push(...n, ...n, ...n);
  };

  for (const b of records) {
    if (isReplacedByLandmark(b, landmarks)) continue;
    const poly = b.poly;
    if (poly.length < 3) continue;
    kept.push(b);
    collisions.add(poly);
    let base = Infinity;
    for (const [x, z] of poly) base = Math.min(base, heightAt(x, z));
    base -= 0.8;
    const top = base + 0.8 + Math.max(3, b.h);
    const shade = 0.9 + hash(b.id) * 0.16;
    facade.set(BUILDING_COLORS[b.kind] ?? BUILDING_COLORS.generic).multiplyScalar(shade);
    roof.copy(roofBase).lerp(facade, 0.45);

    for (let i = 0; i < poly.length; i++) {
      const [ax, az] = poly[i];
      const [bx, bz] = poly[(i + 1) % poly.length];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      let nx = (bz - az) / len, nz = -(bx - ax) / len;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (pointInPolygon(mx + nx * 0.3, mz + nz * 0.3, poly)) { nx = -nx; nz = -nz; }
      const n = [nx, 0, nz];
      const a0 = [ax, base, az], b0 = [bx, base, bz], a1 = [ax, top, az], b1 = [bx, top, bz];
      const ux = bx - ax, uz = bz - az; // edge
      // normal of tri (a0,b0,b1) = (b0-a0) x (b1-a0) = (ux,0,uz) x (ux,h,uz) = (-uz*h, 0, ux*h) -> horizontal (-uz, ux)
      const ccw = -uz * nx + ux * nz > 0;
      if (ccw) { pushTri(pos, nor, a0, b0, b1, n); pushTri(pos, nor, a0, b1, a1, n); }
      else { pushTri(pos, nor, a0, b1, b0, n); pushTri(pos, nor, a0, a1, b1, n); }
      for (let k = 0; k < 6; k++) col.push(facade.r, facade.g, facade.b);

      // Ribbon windows, one per floor per long edge
      if (len > 6) {
        const inset = 1.2 / len;
        const wx0 = ax + (bx - ax) * inset, wz0 = az + (bz - az) * inset;
        const wx1 = bx - (bx - ax) * inset, wz1 = bz - (bz - az) * inset;
        const off = 0.07;
        const wl = len * (1 - 2 * inset);
        const GH = 2.2; // glass height per floor
        for (let y = base + 0.8 + 1.0, floor = 0; y + GH < top - 0.5; y += 3.8, floor++) {
          const lit = hash(`${b.id}:${i}:${floor}`);
          const p0 = [wx0 + nx * off, y, wz0 + nz * off], p1 = [wx1 + nx * off, y, wz1 + nz * off];
          const p2 = [wx1 + nx * off, y + GH, wz1 + nz * off], p3 = [wx0 + nx * off, y + GH, wz0 + nz * off];
          const f0 = [0, 0], f1 = [wl, 0], f2 = [wl, GH], f3 = [0, GH];
          if (ccw) { pushTri(wPos, wNor, p0, p1, p2, n); pushTri(wPos, wNor, p0, p2, p3, n); wFac.push(...f0, ...f1, ...f2, ...f0, ...f2, ...f3); }
          else { pushTri(wPos, wNor, p0, p2, p1, n); pushTri(wPos, wNor, p0, p3, p2, n); wFac.push(...f0, ...f2, ...f1, ...f0, ...f3, ...f2); }
          for (let k = 0; k < 6; k++) wLit.push(lit);
        }
      }
    }
    // Roof
    const contour = poly.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [i0, i1, i2] of tris) {
      const A = poly[i0], B = poly[i1], C = poly[i2];
      // want normal +Y: (B-A)x(C-A).y = (Bz-Az)(Cx-Ax) - (Bx-Ax)(Cz-Az)
      const yComp = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]);
      const a = [A[0], top, A[1]], bb = [B[0], top, B[1]], c = [C[0], top, C[1]];
      if (yComp > 0) pushTri(pos, nor, a, bb, c, [0, 1, 0]); else pushTri(pos, nor, a, c, bb, [0, 1, 0]);
      for (let k = 0; k < 3; k++) col.push(roof.r, roof.g, roof.b);
    }
  }

  const group = new THREE.Group();
  group.name = 'buildings';
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, facadeMaterial);
  mesh.name = 'buildings:walls';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
  wg.setAttribute('normal', new THREE.Float32BufferAttribute(wNor, 3));
  wg.setAttribute('aLit', new THREE.Float32BufferAttribute(wLit, 1));
  wg.setAttribute('aFacade', new THREE.Float32BufferAttribute(wFac, 2));
  wg.computeBoundingSphere();
  const wmesh = new THREE.Mesh(wg, windowMaterial);
  wmesh.name = 'buildings:windows';
  wmesh.receiveShadow = true;
  group.add(wmesh);
  return { group, kept };
}
