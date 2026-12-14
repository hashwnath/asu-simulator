import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BUILDING_TILE, FacadeWriter, PARAPET, WINDOW_INSET, buildBuildingTiles, buildBuildings, buildingMaterial, edgeFrames,
  facadeStyleFor, isReplacedByLandmark, resolveLandmarkCentroids, writeBuilding, type BuildingRecord, type FacadeStyleId,
} from '../../src/world/buildings';
import { buildLaneMarkings, buildPaths, outwardOffsets, type AreaRecord, type PathRecord } from '../../src/world/paths';
import { sampleHeight, type TerrainData } from '../../src/world/terrain';
import { PBR_DEFAULT_SCALE, PBR_GLASS_LAYER, boxFrame, boxUv, pbrAtlasMaterial, pbrLayer, pbrMaterial } from '../../src/engine/textures';
import { CollisionWorld } from '../../src/player/collision';
import { pointInPolygon, type Poly } from '../../src/world/geom';

const records = JSON.parse(readFileSync(new URL('../../public/data/buildings.json', import.meta.url), 'utf8')).buildings as BuildingRecord[];
const terrain = JSON.parse(readFileSync(new URL('../../public/data/terrain.json', import.meta.url), 'utf8')) as TerrainData;
const flat = () => 0;

const rect = (cx: number, cz: number, w: number, d: number): Poly => [[cx - w / 2, cz - d / 2], [cx + w / 2, cz - d / 2], [cx + w / 2, cz + d / 2], [cx - w / 2, cz + d / 2]];
const bldg = (id: string, poly: Poly, h = 15.2, name: string | null = null): BuildingRecord => ({ id, name, h, kind: 'generic', landmark: null, poly });

/** Distance from (x, z) to the nearest footprint edge. */
function edgeDistance(x: number, z: number, poly: Poly): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return best;
}

function vertices(w: FacadeWriter) {
  const out: { p: THREE.Vector3; n: THREE.Vector3; layer: number }[] = [];
  for (let i = 0; i < w.vertexCount; i++) {
    out.push({ p: new THREE.Vector3(w.pos[i * 3], w.pos[i * 3 + 1], w.pos[i * 3 + 2]), n: new THREE.Vector3(w.nor[i * 3], w.nor[i * 3 + 1], w.nor[i * 3 + 2]).divideScalar(127), layer: w.pbr[i * 4] });
  }
  return out;
}

describe('textures: world-space box mapping', () => {
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z]) => new THREE.Vector3(x, y, z));

  it('builds an orthonormal, right-handed tangent frame per axis (t x b = n, OpenGL normal maps)', () => {
    const rnd = (k: number) => Math.sin(k * 12.9898) * 0.5;
    const normals = [...axes, ...Array.from({ length: 40 }, (_, k) => new THREE.Vector3(rnd(k), rnd(k + 100), rnd(k + 200)).normalize())];
    for (const n of normals) {
      const f = boxFrame(n);
      expect(f.t.length()).toBeCloseTo(1, 6);
      expect(f.b.length()).toBeCloseTo(1, 6);
      expect(f.n.length()).toBeCloseTo(1, 6);
      expect(f.t.dot(f.b)).toBeCloseTo(0, 6);
      expect(f.t.dot(f.n)).toBeCloseTo(0, 6);
      expect(f.b.dot(f.n)).toBeCloseTo(0, 6);
      expect(new THREE.Vector3().crossVectors(f.t, f.b).distanceTo(f.n)).toBeLessThan(1e-6);
      expect(f.n.dot(n)).toBeGreaterThan(0.57); // the dominant axis, facing the same way
    }
  });

  it('keeps texture v pointing up on walls and maps each axis by world position', () => {
    for (const n of axes.filter((a) => a.y === 0)) expect(boxFrame(n).b.y).toBe(1);
    const [u0, v0] = boxUv({ x: 3, y: 2.4, z: 7 }, { x: 0, y: 0, z: 1 }, 1.2);
    expect(u0).toBeCloseTo(2.5);
    expect(v0).toBeCloseTo(2);
    // moving along a wall's tangent advances u by distance / scale
    const f = boxFrame({ x: -1, y: 0, z: 0 });
    const p = new THREE.Vector3(5, 1, 2), q = p.clone().addScaledVector(f.t, 2.5);
    expect(boxUv(q, f.n, 2.5)[0] - boxUv(p, f.n, 2.5)[0]).toBeCloseTo(1);
  });

  it('returns materials immediately with the documented scale defaults and stable layers', () => {
    expect(PBR_DEFAULT_SCALE.brick).toBe(1.2);
    expect(PBR_DEFAULT_SCALE.asphalt).toBe(4);
    const m = pbrMaterial('brick', { tint: 0xff0000, scale: 2.4 });
    expect(m).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(pbrLayer('brick')).toBe(pbrLayer('brick'));
    const atlas = pbrAtlasMaterial({ glass: true });
    expect(atlas.vertexColors).toBe(true);
    expect(atlas.defines).toHaveProperty('ASU_PBR_GLASS');
    expect(atlas.customProgramCacheKey()).not.toBe(m.customProgramCacheKey());
  });
});

describe('facades: style assignment', () => {
  it('is deterministic and uses OSM names first', () => {
    const a = records.map(facadeStyleFor), b = records.map((r) => facadeStyleFor({ ...r, poly: r.poly.map(([x, z]) => [x, z]) }));
    expect(a).toEqual(b);
    const byName = (n: string) => records.find((r) => r.name === n)!;
    expect(facadeStyleFor(byName('Packard South Parking Structure'))).toBe('parking');
    expect(facadeStyleFor(byName('Matthews Hall'))).toBe('brick');
    expect(facadeStyleFor(byName('Biodesign Institute Building C'))).toBe('glass');
  });

  it('gives the campus a mix of every style', () => {
    const counts: Partial<Record<FacadeStyleId, number>> = {};
    for (const r of records) { const s = facadeStyleFor(r); counts[s] = (counts[s] ?? 0) + 1; }
    for (const s of ['brick', 'stucco', 'concrete', 'glass', 'parking'] as FacadeStyleId[]) expect(counts[s] ?? 0).toBeGreaterThan(5);
    expect((counts.stucco ?? 0) + (counts.concrete ?? 0)).toBeGreaterThan(records.length * 0.4);
  });
});

describe('facades: geometry', () => {
  const poly = rect(0, 0, 40, 22);

  for (const style of ['brick', 'stucco', 'concrete'] as FacadeStyleId[]) {
    it(`${style}: window glass is recessed ${WINDOW_INSET} m behind the wall, with reveals`, () => {
      const w = new FacadeWriter();
      const info = writeBuilding(w, bldg(`t-${style}`, poly), flat, 'full', style);
      const glass = vertices(w).filter((v) => v.layer === PBR_GLASS_LAYER && v.p.y > info.ground + 3.6); // above the entrance doors
      expect(glass.length).toBeGreaterThan(40);
      for (const v of glass) {
        expect(pointInPolygon(v.p.x, v.p.z, poly)).toBe(true);
        expect(edgeDistance(v.p.x, v.p.z, poly)).toBeCloseTo(WINDOW_INSET, 3);
      }
      // jambs: vertical faces whose normal runs ALONG a wall (perpendicular to every outward normal here)
      const jambs = vertices(w).filter((v) => v.layer !== PBR_GLASS_LAYER && Math.abs(v.n.y) < 0.1 && edgeDistance(v.p.x, v.p.z, poly) <= WINDOW_INSET + 1e-3 && edgeDistance(v.p.x, v.p.z, poly) > 1e-3);
      expect(jambs.length).toBeGreaterThan(glass.length / 2);
    });
  }

  it('gives flat roofs a parapet with coping above the roof surface', () => {
    for (const style of ['brick', 'stucco', 'glass', 'parking'] as FacadeStyleId[]) {
      const w = new FacadeWriter();
      const info = writeBuilding(w, bldg(`p-${style}`, poly, 15.2), flat, 'full', style);
      expect(info.top - info.roofY).toBeGreaterThanOrEqual(style === 'parking' ? 1.0 : PARAPET - 1e-6);
      const vs = vertices(w);
      const roof = vs.filter((v) => v.n.y > 0.9 && Math.abs(v.p.y - info.roofY) < 1e-4);
      expect(roof.length).toBeGreaterThan(0);
      // inner parapet faces: inward-facing walls standing on the roof
      const inner = vs.filter((v) => Math.abs(v.n.y) < 0.1 && v.p.y >= info.roofY - 1e-4 && v.p.y <= info.top + 1e-4 && pointInPolygon(v.p.x - v.n.x * 0.5, v.p.z - v.n.z * 0.5, poly) === false && pointInPolygon(v.p.x, v.p.z, poly));
      expect(inner.length).toBeGreaterThan(0);
      // coping: an upward face at the very top along every edge
      const coping = vs.filter((v) => v.n.y > 0.9 && Math.abs(v.p.y - info.top) < 1e-4);
      expect(coping.length).toBeGreaterThanOrEqual(edgeFrames(poly).length * 4);
    }
  });

  it('computes outward edge normals for either ring orientation', () => {
    for (const p of [poly, [...poly].reverse() as Poly]) {
      for (const f of edgeFrames(p)) {
        const mx = f.ax + f.ux * f.len / 2, mz = f.az + f.uz * f.len / 2;
        expect(pointInPolygon(mx + f.nx * 0.5, mz + f.nz * 0.5, p)).toBe(false);
        expect(pointInPolygon(mx - f.nx * 0.5, mz - f.nz * 0.5, p)).toBe(true);
      }
    }
  });

  it('winds every triangle to face along its normal', () => {
    const w = new FacadeWriter();
    writeBuilding(w, bldg('wind', poly), flat, 'full', 'stucco');
    for (let t = 0; t < w.idx.length; t += 3) {
      const [a, b, c] = [w.idx[t], w.idx[t + 1], w.idx[t + 2]].map((i) => new THREE.Vector3(w.pos[i * 3], w.pos[i * 3 + 1], w.pos[i * 3 + 2]));
      const n = new THREE.Vector3(w.nor[w.idx[t] * 3], w.nor[w.idx[t] * 3 + 1], w.nor[w.idx[t] * 3 + 2]).normalize();
      const geo = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
      if (geo.lengthSq() > 1e-10) expect(geo.normalize().dot(n)).toBeGreaterThan(0.99);
    }
  });
});

describe('facades: campus budget', () => {
  const heightAt = (x: number, z: number) => sampleHeight(terrain, x, z);
  const landmarks = resolveLandmarkCentroids(records);

  it('stays within ~600k triangles in ~300 m tiles', () => {
    const tiles = buildBuildingTiles(records, heightAt, (b) => !isReplacedByLandmark(b, landmarks));
    let tris = 0;
    for (const w of tiles.values()) tris += w.triangleCount;
    expect(tris).toBeLessThan(620_000);
    expect(tiles.size).toBeLessThan(70);
    expect(BUILDING_TILE).toBeGreaterThanOrEqual(250);
  });

  it('draws each tile as one mesh sharing one material', () => {
    const { group, kept } = buildBuildings(records, landmarks, heightAt, new CollisionWorld(32));
    expect(kept.length).toBeGreaterThan(600);
    const meshes = group.children as THREE.Mesh[];
    expect(meshes.length).toBeLessThan(70);
    for (const m of meshes) {
      expect(m.material).toBe(buildingMaterial());
      expect(m.geometry.boundingSphere!.radius).toBeLessThan(BUILDING_TILE * 2);
    }
  });
});

describe('ground: PBR surfaces and lane markings', () => {
  it('feathers lawns outward and keeps paths in one atlas mesh', () => {
    const lawn: AreaRecord = { kind: 'lawn', poly: rect(0, 0, 20, 10) };
    const off = outwardOffsets(lawn.poly, 1.6);
    lawn.poly.forEach(([x, z], i) => expect(pointInPolygon(x + off[i][0], z + off[i][1], lawn.poly)).toBe(false));
    const road: PathRecord = { kind: 'primary', name: 'Test Rd', width: 16, pts: [[-200, 0], [200, 0]] };
    const g = buildPaths([road], [lawn, { kind: 'water', poly: rect(50, 50, 10, 10) }], flat);
    const names = g.children.map((c) => c.name);
    expect(names).toContain('paths');
    expect(names).toContain('paths:water');
    expect(names).toContain('paths:markings');
    const ground = g.children.find((c) => c.name === 'paths') as THREE.Mesh;
    expect(ground.geometry.getAttribute('aPbr').itemSize).toBe(4);
  });

  it('paints double yellow centre lines and trims markings clear of intersections', () => {
    const road: PathRecord = { kind: 'secondary', name: null, width: 14, pts: [[0, 0], [100, 0]] };
    const m = buildLaneMarkings([road], flat);
    const p = m.geometry.getAttribute('position');
    let minX = Infinity, maxX = -Infinity;
    const zs = new Set<number>();
    for (let i = 0; i < p.count; i++) { minX = Math.min(minX, p.getX(i)); maxX = Math.max(maxX, p.getX(i)); zs.add(Math.round(p.getZ(i) * 100) / 100); }
    expect(minX).toBeGreaterThanOrEqual(8.9);
    expect(maxX).toBeLessThanOrEqual(91.1);
    // centre pair at +-0.14 (+- half a stripe width)
    expect([...zs].some((z) => Math.abs(Math.abs(z) - 0.14) < 0.07)).toBe(true);
    expect(buildLaneMarkings([{ kind: 'footway', name: null, width: 3, pts: [[0, 0], [100, 0]] }], flat).geometry.getAttribute('position').count).toBe(0);
  });
});
