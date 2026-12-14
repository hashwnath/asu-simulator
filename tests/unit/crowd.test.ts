import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AGENT, CrowdSim, buildWalkGraph, classChangePulse, createCrowd, crowdDensity } from '../../src/life/crowd';
import type { WalkPathInput } from '../../src/life/crowd';
import { createPersonFarGeometry, createPersonGeometry } from '../../src/life/personGeometry';
import type { LifeContext, LifeData } from '../../src/life/types';
import type { Vec2 } from '../../src/world/geom';

const fw = (pts: Vec2[], width = 3, kind = 'footway'): WalkPathInput => ({ kind, name: null, width, pts });
const bounds = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };
const flat = (): number => 0;
const never = (): boolean => false;
const NOON = 12 * 3600;

/** A 4 x 4 block grid of footways, 50 m spacing, 0..150 in x and z. */
function gridPaths(): WalkPathInput[] {
  const out: WalkPathInput[] = [];
  for (let k = 0; k <= 3; k++) {
    out.push(fw([[0, k * 50], [50, k * 50], [100, k * 50], [150, k * 50]]));
    out.push(fw([[k * 50, 0], [k * 50, 50], [k * 50, 100], [k * 50, 150]]));
  }
  return out;
}

describe('walk graph', () => {
  it('joins segments that share endpoints and splits at T-junctions', () => {
    const g = buildWalkGraph([
      fw([[0, 0], [10, 0]]),
      fw([[10.8, 0.5], [20, 0]]), // starts within 1.5 m of the first one's end
      fw([[5, 0.9], [5, 10]]), // ends on the middle of the first segment
      { kind: 'primary', name: 'Road', width: 12, pts: [[0, 0], [0, 50]] }, // not walkable
    ]);
    expect(g.edges.length).toBe(4);
    const degAt = (x: number, z: number): number => {
      const n = g.nodes.findIndex((p) => Math.hypot(p[0] - x, p[1] - z) < 1.6);
      return n < 0 ? -1 : g.adj[n].length;
    };
    expect(degAt(10, 0)).toBe(2);
    expect(degAt(5, 0)).toBe(3);
    expect(degAt(0, 0)).toBe(1);
    // edges meeting at the shared node start exactly at the node
    for (const e of g.edges) {
      expect(Math.hypot(e.line.pts[0][0] - g.nodes[e.a][0], e.line.pts[0][1] - g.nodes[e.a][1])).toBeLessThan(1e-9);
    }
  });

  it('splits ways at interior vertices shared by two ways', () => {
    const g = buildWalkGraph([fw([[0, 0], [10, 0], [20, 0]]), fw([[10, -10], [10, 0], [10, 10]])]);
    expect(g.edges.length).toBe(4);
    const centre = g.nodes.findIndex((p) => Math.hypot(p[0] - 10, p[1]) < 0.01);
    expect(g.adj[centre].length).toBe(4);
  });
});

describe('crowd schedule', () => {
  it('has more people at noon than at 2 am, with class change pulses', () => {
    expect(crowdDensity(NOON)).toBeGreaterThan(crowdDensity(2 * 3600) * 5);
    expect(crowdDensity(10 * 3600)).toBeGreaterThan(crowdDensity(10.5 * 3600));
    expect(classChangePulse(10 * 3600 + 55 * 60)).toBeGreaterThan(0.5);
    expect(classChangePulse(2 * 3600)).toBe(0);
    expect(crowdDensity(20 * 3600)).toBeLessThan(crowdDensity(NOON));
  });
});

describe('crowd sim', () => {
  it('advances a walker along its edge at its speed', () => {
    const graph = buildWalkGraph([fw([[0, 0], [200, 0]])]);
    const sim = new CrowdSim({ graph, max: 4, heightAt: flat, blocked: never, bounds });
    sim.update(0, NOON, 0, 0, never, 0); // first call fills the pool; start from a clean one
    for (let i = 0; i < sim.max; i++) sim.state[i] = AGENT.FREE;
    sim.active = 0;
    const a = sim.spawnWalker(0, 10, 1, 1.4, 0);
    expect(a).toBeGreaterThanOrEqual(0);
    const x0 = sim.x[a];
    for (let k = 0; k < 10; k++) sim.update(0.1, NOON, 0, 0, never, k * 0.1);
    expect(sim.state[a]).toBe(AGENT.WALK);
    expect(sim.dist[a]).toBeCloseTo(11.4, 3);
    expect(sim.x[a] - x0).toBeCloseTo(1.4, 2);
    expect(sim.amp[a]).toBeGreaterThan(0.9);
  });

  it('turns at junctions without leaving the network and keeps going', () => {
    const graph = buildWalkGraph(gridPaths());
    const sim = new CrowdSim({ graph, max: 60, heightAt: flat, blocked: never, bounds, seed: 3 });
    for (let k = 0; k < 600; k++) sim.update(0.1, NOON, 75, 75, never, k * 0.1);
    expect(sim.active).toBeGreaterThan(20);
    for (let i = 0; i < sim.max; i++) {
      if (sim.state[i] !== AGENT.WALK) continue;
      // within a few metres of a grid line
      const dx = Math.abs(sim.x[i] - Math.round(sim.x[i] / 50) * 50), dz = Math.abs(sim.z[i] - Math.round(sim.z[i] / 50) * 50);
      expect(Math.min(dx, dz)).toBeLessThan(4.5);
    }
  });

  it('never spawns anyone inside a blocked area', () => {
    const graph = buildWalkGraph(gridPaths());
    const inBox = (x: number, z: number, r: number): boolean => x > 55 - r && x < 95 + r && z > 30 - r && z < 120 + r;
    const sim = new CrowdSim({
      graph, max: 300, heightAt: flat, blocked: inBox, bounds, seed: 7,
      amenities: [{ kind: 'bench', name: null, x: 75, z: 75 }, { kind: 'bench', name: null, x: 25, z: 60 }],
    });
    sim.update(0.1, NOON, 75, 75, never, 0);
    expect(sim.active).toBeGreaterThan(100);
    let checked = 0;
    for (let k = 0; k < 20; k++) {
      for (let i = 0; i < sim.max; i++) {
        if (sim.state[i] === AGENT.FREE || sim.fade[i] > 0.2 && k > 0) continue;
        expect(inBox(sim.x[i], sim.z[i], 0.2)).toBe(false);
        checked++;
      }
      // empty a third of the pool so new spawns happen
      for (let i = k % 3; i < sim.max; i += 3) if (sim.state[i] !== AGENT.FREE && sim.state[i] !== AGENT.SIT) { sim.state[i] = AGENT.FREE; sim.active--; }
      sim.update(0.1, NOON, 75, 75, never, k * 0.1);
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('spawns nobody close by in view once running', () => {
    const graph = buildWalkGraph(gridPaths());
    const sim = new CrowdSim({ graph, max: 200, heightAt: flat, blocked: never, bounds, seed: 11 });
    const all = (): boolean => true;
    sim.update(0.1, NOON, 75, 75, all, 0);
    for (let i = 0; i < sim.max; i++) if (sim.state[i] !== AGENT.FREE) { sim.state[i] = AGENT.FREE; sim.active--; }
    for (let k = 1; k < 5; k++) sim.update(0.1, NOON, 75, 75, all, k * 0.1);
    // everything is "in view" and the grid is within 160 m of the focus, so nothing may appear
    expect(sim.active).toBe(0);
  });
});

describe('crowd rendering', () => {
  it('keeps the triangle budgets', () => {
    const tris = (g: THREE.BufferGeometry): number => g.getAttribute('position').count / 3;
    const near = tris(createPersonGeometry()), far = tris(createPersonFarGeometry());
    expect(near).toBeGreaterThanOrEqual(300);
    expect(near).toBeLessThanOrEqual(600);
    expect(far).toBeLessThanOrEqual(80);
  });

  it('builds at most 4 draw calls and fills instances in view', () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000);
    camera.position.set(75, 30, 220);
    camera.lookAt(75, 0, 75);
    camera.updateMatrixWorld();
    const ctx: LifeContext = {
      scene: new THREE.Scene(), camera, heightAt: flat, blocked: never, bounds, isMobile: false,
      paths: gridPaths().map((p) => ({ ...p })),
    };
    const data = { meta: { sources: {}, attribution: [], notes: [], generated: '' }, roads: [], signals: [], crossings: [], rail: [], stops: [], routes: [], amenities: [], trails: [] } as LifeData;
    const crowd = createCrowd(ctx, data, { seed: 5 });
    const meshes = crowd.root.children.filter((c): c is THREE.InstancedMesh => (c as THREE.InstancedMesh).isInstancedMesh);
    expect(meshes.length).toBeLessThanOrEqual(4);
    for (let k = 0; k < 5; k++) crowd.update({ dt: 1 / 60, t: k / 60, clock: NOON, preset: 'NOON', focus: new THREE.Vector3(75, 0, 75), night: 0 });
    const drawn = meshes.reduce((n, m) => n + (m.name === 'crowd-blob' ? 0 : m.count), 0);
    expect(drawn).toBeGreaterThan(50);
    expect(meshes.every((m) => !m.castShadow)).toBe(true);
    crowd.dispose();
  });
});
