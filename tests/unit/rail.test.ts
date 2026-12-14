import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../../src/world/geom';
import {
  buildTrackLines, chooseRightHand, consistLayout, cumulative, distToPolyline, headwayTimes, makePath, placeSegments,
  snapShape, TrackIndex, trapezoidWarp, TripMotion,
} from '../../src/life/railGeometry';

describe('rail: train position from scheduled times', () => {
  it('interpolates linearly between scheduled points', () => {
    const m = new TripMotion([0, 10, 30], [0, 100, 200], false);
    expect(m.distanceAt(0)).toBeCloseTo(0);
    expect(m.distanceAt(5)).toBeCloseTo(50);
    expect(m.distanceAt(10)).toBeCloseTo(100);
    expect(m.distanceAt(20)).toBeCloseTo(150);
    expect(m.distanceAt(30)).toBeCloseTo(200);
    expect(Number.isNaN(m.distanceAt(-1))).toBe(true);
    expect(Number.isNaN(m.distanceAt(31))).toBe(true);
  });

  it('holds still during a dwell and eases between stops without missing scheduled times', () => {
    // run 0..100 m in 20 s, dwell 30 s at 100 m, run to 200 m in 20 s
    const m = new TripMotion([0, 20, 50, 70], [0, 100, 100, 200], true);
    expect(m.distanceAt(0)).toBeCloseTo(0);
    expect(m.distanceAt(20)).toBeCloseTo(100);
    expect(m.distanceAt(35)).toBeCloseTo(100);
    expect(m.distanceAt(50)).toBeCloseTo(100);
    expect(m.distanceAt(70)).toBeCloseTo(200);
    // symmetric profile: half way in time is half way in distance
    expect(m.distanceAt(10)).toBeCloseTo(50);
    expect(m.distanceAt(60)).toBeCloseTo(150);
    // slower than linear just after leaving and just before arriving (acceleration, braking)
    expect(m.distanceAt(2)).toBeLessThan(10);
    expect(m.distanceAt(18)).toBeGreaterThan(90);
    let prev = -1;
    for (let t = 0; t <= 70; t += 0.5) { const d = m.distanceAt(t); expect(d).toBeGreaterThanOrEqual(prev - 1e-9); prev = d; }
  });

  it('keeps cruising at a clipped world edge instead of starting from rest', () => {
    const m = new TripMotion([0, 20], [0, 200], true, true, false);
    expect(m.startSpeed(0)).toBeGreaterThan(9);
    expect(m.distanceAt(1)).toBeGreaterThan(8);
  });

  it('time warp is monotonic and fixed at both ends', () => {
    for (const [fa, fb] of [[0.2, 0.2], [0, 0.3], [0.35, 0]]) {
      let prev = 0;
      expect(trapezoidWarp(0, fa, fb)).toBe(0);
      expect(trapezoidWarp(1, fa, fb)).toBe(1);
      for (let u = 0; u <= 1; u += 0.01) { const w = trapezoidWarp(u, fa, fb); expect(w).toBeGreaterThanOrEqual(prev - 1e-12); prev = w; }
    }
  });

  it('derived headway timetable inserts a dwell at each stop', () => {
    const { pts, times } = headwayTimes([[0, 0], [300, 0]], [100, 200], 10, 25);
    const m = new TripMotion(times, cumulative(pts), true);
    expect(m.end).toBeCloseTo(30 + 50);
    expect(m.distanceAt(10 + 12)).toBeCloseTo(100);
  });
});

describe('rail: articulated sections follow the track', () => {
  const R = 30;
  const curve: Vec2[] = [];
  for (let a = 0; a <= 180; a += 2) curve.push([R * Math.cos((a * Math.PI) / 180), R * Math.sin((a * Math.PI) / 180)]);
  const path = makePath(curve, curve.map(() => 0));

  for (const kind of ['light_rail', 'tram'] as const) {
    it(`${kind} sections stay within 0.5 m of a ${R} m radius curve`, () => {
      const lay = consistLayout(kind);
      expect(lay.segs.length).toBe(kind === 'light_rail' ? 6 : 3);
      const out = new Float64Array(lay.segs.length * 6);
      for (let head = lay.length + 1; head < path.length; head += 3.7) {
        placeSegments(path, head, lay, out);
        for (let k = 0; k < lay.segs.length; k++) {
          const f: Vec2 = [out[k * 6], out[k * 6 + 2]], b: Vec2 = [out[k * 6 + 3], out[k * 6 + 5]];
          const mid: Vec2 = [(f[0] + b[0]) / 2, (f[1] + b[1]) / 2];
          for (const p of [f, b, mid]) expect(distToPolyline(curve, p[0], p[1])).toBeLessThan(0.5);
          // section length is preserved as a chord
          expect(Math.hypot(f[0] - b[0], f[1] - b[1])).toBeGreaterThan(lay.segs[k].len - 0.5);
        }
      }
    });
  }

  it('light rail is a 2-car set of about 56 m, streetcar about 21 m', () => {
    expect(consistLayout('light_rail').length).toBeCloseTo(57, 0);
    expect(consistLayout('tram').length).toBeCloseTo(21, 0);
  });
});

describe('rail: bridge grade', () => {
  // ground dips into a lake between x = 0 and x = 100; abutments at 10 m and 14 m
  const ground = (x: number): number => 10 + x * 0.04 - (x > 2 && x < 98 ? 8 : 0);
  const heightAt = (x: number): number => ground(x);

  it('is monotonic between the ends of one bridge and ignores the water below', () => {
    const [l] = buildTrackLines([{ id: 1, kind: 'light_rail', name: null, bridge: true, pts: [[0, 0], [100, 0]] }], heightAt, 4);
    expect(l.ys[0]).toBeCloseTo(10);
    expect(l.ys[l.ys.length - 1]).toBeCloseTo(14);
    for (let i = 1; i < l.ys.length; i++) expect(l.ys[i]).toBeGreaterThanOrEqual(l.ys[i - 1] - 1e-9);
    expect(Math.min(...l.ys)).toBeGreaterThan(9.9);
  });

  it('is monotonic and continuous across a bridge split into several records (any order, any direction)', () => {
    const lines = buildTrackLines([
      { id: 2, kind: 'light_rail', name: null, bridge: true, pts: [[60, 0], [30, 0]] },
      { id: 1, kind: 'light_rail', name: null, bridge: true, pts: [[0, 0], [30, 0]] },
      { id: 3, kind: 'light_rail', name: null, bridge: true, pts: [[60, 0], [100, 0]] },
    ], heightAt, 4);
    const samples: [number, number][] = [];
    for (const l of lines) l.pts.forEach((p, i) => samples.push([p[0], l.ys[i]]));
    samples.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < samples.length; i++) expect(samples[i][1]).toBeGreaterThanOrEqual(samples[i - 1][1] - 1e-9);
    expect(samples[0][1]).toBeCloseTo(10);
    expect(samples[samples.length - 1][1]).toBeCloseTo(14);
  });
});

describe('rail: right-hand running on double track', () => {
  it('puts each direction on the track to its right', () => {
    // two parallel tracks 4 m apart along x; z = +2 is to the right when travelling +x (+z is south)
    const lines = buildTrackLines([
      { id: 1, kind: 'light_rail', name: null, bridge: false, pts: [[0, -2], [200, -2]] },
      { id: 2, kind: 'light_rail', name: null, bridge: false, pts: [[0, 2], [200, 2]] },
    ], () => 0, 4);
    const idx = new TrackIndex(lines);
    const east = chooseRightHand(idx.query(100, 0, 8, 1, 0));
    const west = chooseRightHand(idx.query(100, 0, 8, -1, 0));
    expect(east?.z).toBeCloseTo(2);
    expect(west?.z).toBeCloseTo(-2);
    const sn = snapShape([[0, 0.5], [200, 0.5]], idx, () => 0, ['light_rail']);
    expect(sn).not.toBeNull();
    for (const z of sn!.path.zs) expect(z).toBeCloseTo(2);
  });
});

describe('rail: system build', () => {
  it('builds within 8 draw calls and runs scheduled and derived trains', async () => {
    const THREE = await import('three');
    const { createRail } = await import('../../src/life/rail');
    const ctx = {
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), heightAt: () => 0, blocked: () => false,
      bounds: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, isMobile: false, paths: [],
    };
    const rail = [
      { id: 1, kind: 'light_rail' as const, name: 'A', bridge: false, pts: [[-500, -2], [500, -2]] as Vec2[] },
      { id: 2, kind: 'light_rail' as const, name: 'A', bridge: false, pts: [[-500, 2], [500, 2]] as Vec2[] },
      { id: 3, kind: 'tram' as const, name: 'S', bridge: false, pts: [[0, 100], [0, 400]] as Vec2[] },
      { id: 4, kind: 'rail' as const, name: 'UP', bridge: true, pts: [[-500, 60], [500, 60]] as Vec2[] },
    ];
    const stops = [
      { id: 's1', name: 'Veterans Way/College Ave', mode: 'light_rail' as const, x: 0, z: 0 },
      { id: 's2', name: 'Ninth St/Mill', mode: 'tram' as const, x: 3, z: 250 },
    ];
    const base = { meta: { sources: {}, attribution: [], notes: [], generated: '' }, roads: [], signals: [], crossings: [], rail, stops, amenities: [], trails: [] };
    const route = {
      id: 'A', mode: 'light_rail' as const, short: 'A', name: 'A Line', color: '#7a7a7a', textColor: '#ffffff',
      shapes: [{ dir: 0 as const, pts: [[-500, 0], [0, 0], [0, 0], [500, 0]] as Vec2[], stopIds: ['s1'] }],
      trips: [{ dir: 0 as const, t0: 12 * 3600, times: [0, 50, 75, 125] }], source: 'gtfs' as const,
    };
    const frame = { dt: 0.016, t: 0, clock: 12 * 3600 + 60, preset: 'NOON' as const, focus: new THREE.Vector3(), night: 0 };
    for (const routes of [[route], []]) {
      const sys = createRail(ctx, { ...base, routes });
      const meshes: InstanceType<typeof THREE.Mesh>[] = [];
      sys.root.traverse((o) => { if ((o as InstanceType<typeof THREE.Mesh>).isMesh) meshes.push(o as InstanceType<typeof THREE.Mesh>); });
      expect(meshes.length).toBeLessThanOrEqual(8);
      sys.update(frame);
      const body = meshes.find((m) => m.name === 'rail:train-bodies') as InstanceType<typeof THREE.InstancedMesh> | undefined;
      expect(body).toBeDefined();
      expect(body!.count).toBeGreaterThan(0);
      sys.dispose();
    }
  });
});
