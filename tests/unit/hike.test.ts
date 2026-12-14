import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createHike, HIKE_SUMMIT, makeSurfaceSampler } from '../../src/life/hike';
import type { LifeContext, LifeData, LifeFrame, TrailRecord } from '../../src/life/types';
import type { Vec2 } from '../../src/world/geom';

const [SX, SZ] = HIKE_SUMMIT;
/** Smooth synthetic butte: about 80 m relief around the real summit position. */
const heightAt = (x: number, z: number) => 80 * Math.exp(-((x - SX) ** 2 + (z - SZ) ** 2) / (2 * 110 * 110));
const bounds = { minX: SX - 500, maxX: SX + 500, minZ: SZ - 500, maxZ: SZ + 500 };
const rel = (pts: [number, number][]): Vec2[] => pts.map(([x, z]) => [SX + x, SZ + z]);

const trails: TrailRecord[] = [
  { id: 1, kind: 'path', name: 'Leonard Monti Trail', surface: 'compacted', pts: rel([[0, 260], [60, 200], [-60, 140], [60, 80], [-20, 40]]) },
  { id: 2, kind: 'steps', name: null, surface: 'concrete', pts: rel([[-20, 40], [-8, 18], [0, 3]]) },
];

function ctx(mobile = false): LifeContext {
  return { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), heightAt, blocked: () => false, bounds, isMobile: mobile, paths: [] };
}
function lifeData(t: TrailRecord[]): LifeData {
  return { meta: { sources: {}, attribution: [], notes: [], generated: '' }, roads: [], signals: [], crossings: [], rail: [], stops: [], routes: [], amenities: [], trails: t };
}
function distToTrails(x: number, z: number): number {
  let best = Infinity;
  for (const t of trails) for (let i = 1; i < t.pts.length; i++) {
    const [ax, az] = t.pts[i - 1], [bx, bz] = t.pts[i];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    best = Math.min(best, Math.hypot(ax + dx * u - x, az + dz * u - z));
  }
  return best;
}
function drawCalls(root: THREE.Object3D): number {
  let n = 0;
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) n++; });
  return n;
}

describe('A Mountain hike', () => {
  const hike = createHike(ctx(), lifeData(trails));

  it('lays the trail ribbon within 0.3 m of the terrain', () => {
    const ribbon = hike.root.getObjectByName('hike:ribbon') as THREE.Mesh;
    expect(ribbon).toBeTruthy();
    const p = ribbon.geometry.attributes.position;
    expect(p.count).toBeGreaterThan(100);
    let worst = 0;
    for (let i = 0; i < p.count; i++) worst = Math.max(worst, Math.abs(p.getY(i) - heightAt(p.getX(i), p.getZ(i))));
    expect(worst).toBeLessThan(0.3);
  });

  it('builds stair blocks for the steps way that climb the slope', () => {
    const steps = hike.root.getObjectByName('hike:steps') as THREE.InstancedMesh;
    expect(steps.count).toBeGreaterThan(10);
    const m = new THREE.Matrix4(), a = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    steps.getMatrixAt(0, m); m.decompose(a, q, s);
    const firstTop = a.y + s.y;
    steps.getMatrixAt(steps.count - 1, m); m.decompose(a, q, s);
    expect(a.y + s.y).toBeGreaterThan(firstTop + 2);
  });

  it('keeps every plant at least 1.5 m from a trail centreline', () => {
    const plants = hike.root.getObjectByName('hike:plants') as THREE.InstancedMesh;
    expect(plants.count).toBeGreaterThan(100);
    const m = new THREE.Matrix4(), v = new THREE.Vector3();
    let closest = Infinity;
    for (let i = 0; i < plants.count; i++) {
      plants.getMatrixAt(i, m); v.setFromMatrixPosition(m);
      closest = Math.min(closest, distToTrails(v.x, v.z));
      expect(heightAt(v.x, v.z)).toBeGreaterThan(10); // only on the butte
    }
    expect(closest).toBeGreaterThanOrEqual(1.5);
  });

  it('reports on-trail with grade, and off-trail 20 m away', () => {
    const [x0, z0] = rel([[0, 170]])[0]; // midpoint of the second switchback leg
    const on = hike.onTrail(x0, z0);
    expect(on.on).toBe(true);
    expect(on.steps).toBe(false);
    expect(on.grade).toBeGreaterThan(0);
    expect(on.grade).toBeLessThan(1);
    // leg direction (-120, -60): perpendicular (-0.447, 0.894)
    expect(hike.onTrail(x0 - 0.447 * 20, z0 + 0.894 * 20).on).toBe(false);
    const st = hike.onTrail(SX - 8, SZ + 18);
    expect(st.on && st.steps).toBe(true);
  });

  it('stays within 7 draw calls and animates 10-25 hikers without errors', () => {
    expect(drawCalls(hike.root)).toBeLessThanOrEqual(7);
    const hikers = hike.root.getObjectByName('hike:hikers') as THREE.InstancedMesh;
    expect(hikers.count).toBeGreaterThanOrEqual(10);
    expect(hikers.count).toBeLessThanOrEqual(25);
    const f: LifeFrame = { dt: 1 / 30, t: 0, clock: 21 * 3600, preset: 'NIGHT', focus: new THREE.Vector3(SX, 0, SZ), night: 1 };
    for (let i = 0; i < 3000; i++) { f.t += f.dt; hike.update(f); }
    const m = new THREE.Matrix4(), v = new THREE.Vector3();
    for (let i = 0; i < hikers.count; i++) {
      hikers.getMatrixAt(i, m); v.setFromMatrixPosition(m);
      expect(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)).toBe(true);
      expect(Math.abs(v.y - heightAt(v.x, v.z))).toBeLessThan(2.5);
    }
  });

  it('is deterministic and halves counts on mobile', () => {
    const a = createHike(ctx(), lifeData(trails));
    expect(a.root.userData.hikeStats).toEqual(hike.root.userData.hikeStats);
    const mob = createHike(ctx(true), lifeData(trails));
    expect(mob.root.userData.hikeStats.hikers).toBeLessThan(hike.root.userData.hikeStats.hikers);
    expect(mob.root.userData.hikeStats.plants).toBeLessThanOrEqual(hike.root.userData.hikeStats.plants / 2 + 1);
  });

  it('draws no trail and is never on-trail when data.trails is empty', () => {
    const empty = createHike(ctx(), lifeData([]));
    expect(empty.root.getObjectByName('hike:ribbon')).toBeUndefined();
    expect(empty.root.getObjectByName('hike:steps')).toBeUndefined();
    expect(empty.onTrail(SX, SZ + 170).on).toBe(false);
    expect(empty.root.getObjectByName('hike:plants')).toBeTruthy();
  });

  it('matches the rendered terrain triangles at grid vertices', () => {
    const s = makeSurfaceSampler(heightAt, bounds);
    const cx = (bounds.maxX - bounds.minX) / 160;
    expect(s(bounds.minX + 40 * cx, bounds.minZ + 70 * cx)).toBeCloseTo(heightAt(bounds.minX + 40 * cx, bounds.minZ + 70 * cx), 6);
  });
});
