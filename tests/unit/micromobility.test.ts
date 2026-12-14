import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CLS_FOOT, ROBOT_KINDS, createMicromobility, isWalkOnly } from '../../src/life/micromobility';
import { CORRAL_MAX, createProps, planProps } from '../../src/life/props';
import type { AmenityRecord, LifeContext, LifeData, LifeFrame } from '../../src/life/types';
import { rng, type Vec2 } from '../../src/world/geom';

// A small synthetic campus: a 50 m footway grid, two crossing roads, a cycleway, a service lane by a lot,
// and one building footprint.
const BUILDING = { minX: 55, maxX: 95, minZ: 55, maxZ: 95 };
function blocked(x: number, z: number, r: number): boolean {
  return x > BUILDING.minX - r && x < BUILDING.maxX + r && z > BUILDING.minZ - r && z < BUILDING.maxZ + r;
}
function line(a: Vec2, b: Vec2, step: number): Vec2[] {
  const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
  return out;
}
function fixturePaths(): LifeContext['paths'] {
  const paths: LifeContext['paths'] = [];
  for (let c = -200; c <= 200; c += 50) {
    paths.push({ kind: 'footway', name: null, width: 3, pts: line([c, -200], [c, 200], 50) });
    paths.push({ kind: 'footway', name: null, width: 3, pts: line([-200, c], [200, c], 50) });
  }
  paths.push({ kind: 'palmwalk', name: 'Palm Walk', width: 9, pts: [[-25, -200], [-25, -100]] });
  paths.push({ kind: 'footway', name: null, width: 3, pts: [[0, 200], [0, 225]] });
  paths.push({ kind: 'secondary', name: 'University Drive', width: 14, pts: line([-300, 225], [300, 225], 75) });
  paths.push({ kind: 'secondary', name: 'Rural Road', width: 14, pts: line([225, -300], [225, 300], 75) });
  paths.push({ kind: 'cycleway', name: null, width: 3, pts: line([-225, -300], [-225, 225], 75) });
  paths.push({ kind: 'service', name: null, width: 5, pts: [[225, 0], [330, 0]] });
  return paths;
}
function fixtureCtx(): LifeContext {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 3000);
  camera.updateMatrixWorld();
  return {
    scene: new THREE.Scene(), camera, heightAt: () => 0, blocked,
    bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, isMobile: false, paths: fixturePaths(),
  };
}
function fixtureData(extra: AmenityRecord[] = []): LifeData {
  const a = (kind: string, x: number, z: number): AmenityRecord => ({ kind, name: null, x, z });
  return {
    meta: { sources: {}, attribution: [], notes: [], generated: 'test' },
    roads: [], signals: [], crossings: [], rail: [], stops: [], routes: [], trails: [],
    amenities: [
      a('restaurant', -150, -150), a('fast_food', 100, -100), a('cafe', 0, 0), a('cafe', -100, 150),
      a('bicycle_parking', 25, 10), a('bicycle_parking', -75, 30), a('bench', 10, 52), a('bench', 120, -20),
      a('kick-scooter_rental', -100, -60), a('kick-scooter_rental', 120, 160), a('parking', 290, 30),
      ...extra,
    ],
  };
}
function frame(clock: number, dt: number, t: number): LifeFrame {
  return { dt, t, clock, preset: 'NOON', focus: new THREE.Vector3(0, 0, 0), night: 0 };
}
/** Distance from (x, z) to the edge of the nearest path of the given kinds (negative = on it). */
function clearanceTo(paths: LifeContext['paths'], kinds: ReadonlySet<string>, x: number, z: number): number {
  let best = Infinity;
  for (const p of paths) {
    if (!kinds.has(p.kind)) continue;
    for (let i = 0; i + 1 < p.pts.length; i++) {
      const [ax, az] = p.pts[i], [bx, bz] = p.pts[i + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)) - p.width / 2);
    }
  }
  return best;
}

describe('delivery robots', () => {
  it('stay on footways for a whole simulated delivery shift', () => {
    const ctx = fixtureCtx();
    const sys = createMicromobility(ctx, fixtureData(), { seed: 11 });
    const start = new Map<number, [number, number]>();
    let checks = 0, moved = 0;
    for (let i = 0; i < 4000; i++) {
      sys.update(frame(12 * 3600 + i * 0.1, 0.1, i * 0.1));
      if (i % 5) continue;
      const robots = sys.debug.robots();
      expect(robots.length).toBeGreaterThanOrEqual(8);
      robots.forEach((r, k) => {
        expect(ROBOT_KINDS.has(r.kind)).toBe(true);
        expect(clearanceTo(ctx.paths, ROBOT_KINDS, r.x, r.z)).toBeLessThan(0.05);
        expect(blocked(r.x, r.z, 0)).toBe(false);
        if (i === 0) start.set(k, [r.x, r.z]);
        checks++;
      });
    }
    for (const [k, [x, z]] of start) {
      const r = sys.debug.robots()[k];
      if (r && Math.hypot(r.x - x, r.z - z) > 5) moved++;
    }
    expect(checks).toBeGreaterThan(1000);
    expect(moved).toBeGreaterThan(3);
    sys.dispose();
  });

  it('can be switched off', () => {
    const sys = createMicromobility(fixtureCtx(), fixtureData(), { robots: false });
    sys.update(frame(12 * 3600, 0.1, 0));
    expect(sys.debug.robots().length).toBe(0);
    expect(sys.root.children.length).toBe(2);
  });
});

describe('scooter corrals', () => {
  it('never hold more than 12 scooters', () => {
    const r = rng(5);
    const extra: AmenityRecord[] = [];
    for (let i = 0; i < 300; i++) extra.push({ kind: i % 2 ? 'kick-scooter_rental' : 'bicycle_parking', name: null, x: (r() - 0.5) * 900, z: (r() - 0.5) * 900 });
    for (const seed of [1, 2, 3, 99]) {
      const ctx = fixtureCtx();
      const plan = planProps(ctx, fixtureData(extra), { seed });
      expect(plan.corrals.length).toBeGreaterThan(3);
      const per = new Map<number, number>();
      for (const s of plan.scooters) per.set(s.corral, (per.get(s.corral) ?? 0) + 1);
      for (const [ci, n] of per) {
        expect(n).toBeLessThanOrEqual(CORRAL_MAX);
        expect(n).toBe(plan.corrals[ci].count);
      }
      for (const c of plan.corrals) expect(c.count).toBeLessThanOrEqual(12);
      // groups keep their distance (Tempe: about 150 ft)
      for (let i = 0; i < plan.corrals.length; i++) for (let j = i + 1; j < plan.corrals.length; j++) {
        expect(Math.hypot(plan.corrals[i].x - plan.corrals[j].x, plan.corrals[i].z - plan.corrals[j].z)).toBeGreaterThan(45);
      }
      // nothing on a building footprint
      for (const p of [...plan.corrals, ...plan.racks, ...plan.benches, ...plan.bins, ...plan.cars]) expect(blocked(p.x, p.z, 0)).toBe(false);
    }
  });

  it('builds at most 5 draw calls of props, with parked cars at the lot', () => {
    const ctx = fixtureCtx();
    const props = createProps(ctx, fixtureData());
    expect(props.drawCalls).toBeLessThanOrEqual(5);
    expect(props.plan.cars.length).toBeGreaterThan(5);
    expect(props.plan.benches.length).toBeGreaterThan(5);
    props.update(frame(12 * 3600, 0.016, 0));
    const meshes = props.root.children.filter((c): c is THREE.InstancedMesh => (c as THREE.InstancedMesh).isInstancedMesh);
    expect(meshes.some((m) => m.count > 0)).toBe(true);
    props.dispose();
  });
});

describe('ASU walk-only hours', () => {
  it('knows the weekday 8:00-17:00 window', () => {
    expect(isWalkOnly(10 * 3600, 3)).toBe(true);
    expect(isWalkOnly(8 * 3600, 1)).toBe(true);
    expect(isWalkOnly(17 * 3600 + 60, 3)).toBe(false);
    expect(isWalkOnly(10 * 3600, 6)).toBe(false);
    expect(isWalkOnly(10 * 3600, 0)).toBe(false);
  });

  it('keeps riders off footways at 10:00 on a weekday', () => {
    const ctx = fixtureCtx();
    const sys = createMicromobility(ctx, fixtureData(), { seed: 4, day: 3, robots: false });
    let seen = 0;
    for (let i = 0; i < 2500; i++) {
      sys.update(frame(10 * 3600 + i * 0.1, 0.1, i * 0.1));
      expect(sys.debug.walkOnly()).toBe(true);
      for (const r of sys.debug.riders()) {
        expect(ROBOT_KINDS.has(r.kind) && !r.shared).toBe(false);
        expect(sys.ridersNet.ecls[r.edge] === CLS_FOOT && !r.shared).toBe(false);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(10000);
  });

  it('lets riders use footways again in the evening', () => {
    const ctx = fixtureCtx();
    const sys = createMicromobility(ctx, fixtureData(), { seed: 4, day: 3, robots: false });
    let onFoot = 0;
    for (let i = 0; i < 2500; i++) {
      sys.update(frame(19 * 3600 + i * 0.1, 0.1, i * 0.1));
      for (const r of sys.debug.riders()) if (ROBOT_KINDS.has(r.kind)) onFoot++;
    }
    expect(sys.debug.walkOnly()).toBe(false);
    expect(onFoot).toBeGreaterThan(0);
  });
});
