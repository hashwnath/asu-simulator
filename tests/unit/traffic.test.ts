import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BusSystem, GREEN, LaneGraph, RED, TICK, TrafficSim, createTraffic, idmAccel, laneOffset, signalState, tripDistanceAt,
} from '../../src/life/traffic';
import type { LifeContext, LifeData, RoadRecord, TransitRoute } from '../../src/life/types';
import type { Vec2 } from '../../src/world/geom';

const road = (id: number, pts: Vec2[], o: Partial<RoadRecord> = {}): RoadRecord => ({
  id, cls: 'secondary', name: `r${id}`, lanes: 1, oneway: false, maxspeed: null, pts, ...o,
});
const always = (): boolean => true;
const flat = (): number => 0;

function run(sim: TrafficSim, seconds: number, t0 = 0, fx = 0, fz = 0): void {
  for (let k = 0; k < seconds / TICK; k++) sim.step(t0 + k * TICK, fx, fz, always);
}

describe('lane graph', () => {
  it('puts lanes to the right of travel (US) on both directions of a two-way road', () => {
    const g = new LaneGraph([road(1, [[0, 0], [200, 0]], { lanes: 2 })], []);
    const east = g.dLanes[0], west = g.dLanes[1];
    expect(east.length).toBe(2);
    expect(west.length).toBe(2);
    // heading east (+X), right is south (+Z)
    for (const s of east) for (const p of g.segs[s].poly.pts) expect(p[1]).toBeGreaterThan(0);
    for (const s of west) for (const p of g.segs[s].poly.pts) expect(p[1]).toBeLessThan(0);
    // lane 0 is the inner lane, the last lane is the curb lane
    expect(g.segs[east[0]].poly.pts[0][1]).toBeLessThan(g.segs[east[1]].poly.pts[0][1]);
  });

  it('centres one-way carriageways on the centreline', () => {
    expect(laneOffset(0, 2, true, 3.5, 0)).toBeCloseTo(-1.75);
    expect(laneOffset(1, 2, true, 3.5, 0)).toBeCloseTo(1.75);
    expect(laneOffset(0, 1, false, 3, 0)).toBeCloseTo(1.5);
  });

  it('joins roads that meet within 2 m into one junction node', () => {
    const g = new LaneGraph([road(1, [[-100, 0], [0, 0]]), road(2, [[1.2, 0.5], [100, 0]]), road(3, [[0, 0], [0, 100]])], []);
    expect(g.nodes.filter((n) => n.edges.length === 3).length).toBe(1);
  });
});

describe('car following', () => {
  it('IDM brakes for a close stopped leader and accelerates on a free road', () => {
    expect(idmAccel(10, 15, Infinity, 0)).toBeGreaterThan(0);
    expect(idmAccel(10, 15, 8, 10)).toBeLessThan(-2);
  });

  it('a car behind a stopped car stops with a gap', () => {
    const g = new LaneGraph([road(1, [[0, 0], [1000, 0]], { oneway: true })], []);
    const sim = new TrafficSim(g, 2, 7, flat);
    const lane = g.dLanes[0][0];
    const a = sim.spawnAt(lane, 300, 0);
    sim.hold[a] = 1;
    const b = sim.spawnAt(lane, 100, 15);
    run(sim, 40, 0, 300, 0);
    expect(sim.active[a]).toBe(1);
    expect(sim.active[b]).toBe(1);
    expect(sim.v[b]).toBeLessThan(0.1);
    const gap = sim.d[a] - sim.d[b] - (sim.len[a] + sim.len[b]) / 2;
    expect(gap).toBeGreaterThan(1);
    expect(gap).toBeLessThan(5);
  });
});

describe('signals', () => {
  const arms = [
    road(1, [[-300, 0], [0, 0]]), road(2, [[0, 0], [300, 0]]),
    road(3, [[0, -300], [0, 0]]), road(4, [[0, 0], [0, 300]]),
  ];

  it('alternates the two axes on a fixed cycle', () => {
    expect(signalState(5, 0, 0)).toBe(GREEN);
    expect(signalState(5, 0, 1)).toBe(RED);
    expect(signalState(45, 0, 1)).toBe(GREEN);
    expect(signalState(45, 0, 0)).toBe(RED);
  });

  it('groups the junction into one cluster with four approaches', () => {
    const g = new LaneGraph(arms, [[0.5, 0.5], [3, -2]]);
    expect(g.clusters.length).toBe(1);
    expect(g.clusters[0].approaches.length).toBe(4);
    const axes = g.clusters[0].approaches.map((a) => a.axis).sort();
    expect(axes).toEqual([0, 0, 1, 1]);
  });

  it('a red signal stops a car at the stop line, green lets it through', () => {
    const g = new LaneGraph(arms, [[0, 0]]);
    const sim = new TrafficSim(g, 1, 3, flat);
    let state = RED;
    sim.signalOverride = () => state;
    const lane = g.dLanes[0][0]; // west arm heading east into the junction
    const c = sim.spawnAt(lane, 150, 13);
    run(sim, 30);
    const L = g.segs[lane].poly.length;
    expect(sim.seg[c]).toBe(lane);
    expect(sim.v[c]).toBeLessThan(0.1);
    const toLine = L - sim.d[c] - sim.len[c] / 2;
    expect(toLine).toBeGreaterThan(0);
    expect(toLine).toBeLessThan(6);
    state = GREEN;
    run(sim, 10, 30);
    expect(sim.seg[c]).not.toBe(lane);
  });
});

describe('buses', () => {
  const route = (id: string, t0: number): TransitRoute => ({
    id, mode: 'bus', short: '72', name: 'Rural', color: '#1E88E5', textColor: '#FFFFFF',
    shapes: [{ dir: 0, pts: [[0, 0], [100, 0], [200, 0]], stopIds: [] }],
    trips: [{ dir: 0, t0, times: [0, 50, 150] }], source: 'gtfs',
  });

  it('places a trip by schedule between the right shape points', () => {
    const cum = [0, 100, 200];
    const trip = { t0: 3600, times: [0, 50, 150] };
    expect(tripDistanceAt(trip, cum, 3599)).toBe(-1);
    expect(tripDistanceAt(trip, cum, 3600 + 151)).toBe(-1);
    expect(tripDistanceAt(trip, cum, 3600 + 25)).toBeCloseTo(50);
    const half = tripDistanceAt(trip, cum, 3600 + 75);
    expect(half).toBeGreaterThan(100);
    expect(half).toBeLessThan(200);
    expect(half).toBeCloseTo(125);
    // a trip listed past midnight (GTFS 24:30) runs at 00:30
    expect(tripDistanceAt({ t0: 86400 + 1800, times: [0, 50, 150] }, cum, 1800 + 75)).toBeCloseTo(125);
  });

  it('positions the bus mesh instance on the right of the shape, oriented along it', () => {
    const bs = new BusSystem(null, [route('a', 3600)]);
    bs.update(3600 + 75, flat, null);
    expect(bs.n).toBe(1);
    expect(bs.pose[0]).toBeGreaterThan(100);
    expect(bs.pose[0]).toBeLessThan(200);
    expect(bs.pose[1]).toBeGreaterThan(0); // right of eastbound travel
    expect(Math.abs(bs.pose[2])).toBeLessThan(1e-6); // yaw 0 = heading +X
  });

  it('keeps buses of different routes on the same street from overlapping', () => {
    const bs = new BusSystem(null, [route('a', 3600), route('b', 3600)]);
    bs.update(3600 + 75, flat, null);
    expect(bs.n).toBe(2);
    expect(Math.abs(bs.pose[0] - bs.pose[5])).toBeGreaterThan(12);
  });
});

describe('createTraffic', () => {
  it('builds at most 7 draw calls and fills the streets without NaN', () => {
    const roads: RoadRecord[] = [];
    for (let i = -4; i <= 4; i++) {
      roads.push(road(100 + i, [[-600, i * 120], [600, i * 120]], { cls: i % 2 ? 'residential' : 'primary', lanes: i % 2 ? 1 : 2 }));
      roads.push(road(200 + i, [[i * 130, -600], [i * 130, 600]], { cls: 'secondary' }));
    }
    // split long roads at crossings like OSM does
    const pts = new Set<string>();
    for (const r of roads) for (const p of r.pts) pts.add(`${p}`);
    const crossings: Vec2[] = [];
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) crossings.push([j * 130, i * 120]);
    for (const r of roads) {
      const horiz = r.pts[0][1] === r.pts[1][1];
      const inner = crossings.filter((c) => (horiz ? c[1] === r.pts[0][1] : c[0] === r.pts[0][0]));
      inner.sort((a, b) => (horiz ? a[0] - b[0] : a[1] - b[1]));
      r.pts = [r.pts[0], ...inner, r.pts[1]];
    }
    const data: LifeData = {
      meta: { sources: {}, attribution: [], notes: [], generated: '' },
      roads, signals: [[0, 0], [130, 120], [-260, -240]], crossings: [], rail: [], stops: [], amenities: [], trails: [],
      routes: [{
        id: 'flash', mode: 'shuttle', short: 'FLASH', name: 'Forward', color: '#8C1D40', textColor: '#FFFFFF',
        shapes: [{ dir: 0, pts: [[-600, 0], [600, 0]], stopIds: [] }],
        trips: [{ dir: 0, t0: 43200, times: [0, 200] }], source: 'gtfs',
      }],
    };
    const camera = new THREE.PerspectiveCamera(60, 1.6, 0.5, 3000);
    camera.position.set(0, 40, 200);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const ctx: LifeContext = {
      scene: new THREE.Scene(), camera, heightAt: (x, z) => 0.002 * x + 0.001 * z, blocked: () => false,
      bounds: { minX: -620, maxX: 620, minZ: -620, maxZ: 620 }, isMobile: false, paths: [],
    };
    const sys = createTraffic(ctx, data);
    const focus = new THREE.Vector3(0, 0, 0);
    for (let k = 0; k < 600; k++) {
      sys.update({ dt: 1 / 60, t: k / 60, clock: 43200 + 60 + k / 60, preset: 'NOON', focus, night: 0 });
    }
    const meshes = sys.root.children.filter((o): o is THREE.InstancedMesh => (o as THREE.InstancedMesh).isInstancedMesh);
    expect(meshes.length).toBeLessThanOrEqual(7);
    const cars = meshes.filter((m) => m.name.startsWith('traffic-') && m.name !== 'traffic-bus' && m.name !== 'traffic-signals');
    const total = cars.reduce((a, m) => a + m.count, 0);
    expect(total).toBeGreaterThan(60);
    expect(meshes.find((m) => m.name === 'traffic-bus')!.count).toBe(1);
    expect(meshes.find((m) => m.name === 'traffic-signals')!.count).toBeGreaterThan(0);
    for (const m of meshes) {
      const arr = m.instanceMatrix.array;
      for (let i = 0; i < m.count * 16; i++) expect(Number.isFinite(arr[i])).toBe(true);
      expect(m.castShadow).toBe(false);
    }
    sys.dispose();
  });
});
