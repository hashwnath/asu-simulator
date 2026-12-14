import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CollisionWorld } from '../../src/player/collision';
import { carriagewayHalfWidth, TRACK_HALF_WIDTH, type CarriagewayRoad, type TrackLike } from '../../src/world/carriageway';
import { closestOnSegment, pointInPolygon, type Poly, type Vec2 } from '../../src/world/geom';
import { nearWeight, LOD_NEAR } from '../../src/world/plants/lod';
import { assignSpecies, GROUND_ROAD_CLEAR, palmWalkLine, palmWalkSpots, planPlants, ROAD_CLEAR, SiteContext, TREE_KINDS, type PathLike } from '../../src/world/plants/placement';
import { buildVegetation, PlantBatch, type TreeRecord, type VegetationStats } from '../../src/world/vegetation';
import type { PlantInstance } from '../../src/world/plants/placement';

const read = <T>(f: string) => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8')) as T;
const { trees } = read<{ trees: TreeRecord[] }>('vegetation.json');
const { paths } = read<{ paths: PathLike[] }>('paths.json');
const { buildings } = read<{ buildings: { poly: Poly }[] }>('buildings.json');
const { roads, rail } = read<{ roads: (CarriagewayRoad & { name: string | null })[]; rail: TrackLike[] }>('life.json');

// the same blocked test campus.ts uses for plants (footprints, 1.2 m radius)
const world = new CollisionWorld(32);
for (const b of buildings) world.add(b.poly);
const blocked = (x: number, z: number) => world.blocked(x, z, 1.2);
const footprintBlocked = (x: number, z: number) => world.blocked(x, z, 0.6);
const opts = { paths, roads, rail, footprintBlocked };
const plan = planPlants(trees, blocked, opts);
const isTree = (p: PlantInstance) => TREE_KINDS.includes(p.kind);

describe('vegetation placement', () => {
  it('assigns species deterministically', () => {
    const ctx = new SiteContext(paths);
    const a = trees.map((t) => assignSpecies(t.x, t.z, t.species, ctx));
    const b = trees.map((t) => assignSpecies(t.x, t.z, t.species, new SiteContext(paths)));
    expect(a).toEqual(b);
    expect(planPlants(trees, blocked, opts)).toEqual(plan);
    // a real mix, not one species everywhere
    const kinds = new Set(a);
    for (const k of ['datepalm', 'fanpalm', 'paloverde', 'mesquite', 'olive'] as const) expect(kinds.has(k)).toBe(true);
  });

  it('gives Palm Walk about 110 date palms in two rows, and only date palms', () => {
    const line = palmWalkLine(paths);
    const ctx = new SiteContext(paths);
    const rows = plan.filter((p) => p.source === 'palmwalk');
    // 110 spots, less the few under buildings and the six that would stand in University Dr and Lemon St
    expect(rows.length).toBeGreaterThanOrEqual(96);
    expect(rows.length).toBeLessThanOrEqual(110);
    expect(rows.every((p) => p.kind === 'datepalm')).toBe(true);
    const mid = line[Math.floor(line.length / 2)];
    expect(assignSpecies(mid[0] + 6, mid[1], 'paloverde', ctx)).toBe('datepalm');
    // every tree within 10 m of the walk is a date palm
    const near = plan.filter((p) => isTree(p) && ctx.distanceToPalmWalk(p.x, p.z) < 10);
    expect(near.every((p) => p.kind === 'datepalm')).toBe(true);
  });

  it('puts no tree, shrub or bed inside a building footprint', { timeout: 30_000 }, () => {
    for (const p of plan) for (const b of buildings) expect(pointInPolygon(p.x, p.z, b.poly), `${p.kind} at ${p.x},${p.z}`).toBe(false);
    for (const p of plan) if (p.source !== 'palmwalk') expect(blocked(p.x, p.z)).toBe(false);
  });

  it('keeps trunks out of roads and off paths', () => {
    const ctx = new SiteContext(paths);
    for (const p of plan.filter((q) => isTree(q) && q.source === 'data')) {
      const c = ctx.clearance(p.x, p.z);
      expect(c.road).toBeGreaterThan(1.5);
      expect(c.walk).toBeGreaterThan(0.4);
    }
  });
});

/** Distance from (x, z) to a polyline. */
function distToLine(x: number, z: number, pts: Vec2[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [cx, cz] = closestOnSegment(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    d = Math.min(d, Math.hypot(x - cx, z - cz));
  }
  return d;
}

describe('vegetation keeps off roads and tracks (life.json)', () => {
  it('plants nothing within the carriageway of any road, all lanes plus a margin', () => {
    const bad: string[] = [];
    for (const p of plan) {
      const margin = isTree(p) ? ROAD_CLEAR : GROUND_ROAD_CLEAR;
      for (const r of roads) {
        const d = distToLine(p.x, p.z, r.pts), hw = carriagewayHalfWidth(r);
        if (d < hw + margin) { bad.push(`${p.kind}/${p.source} at ${p.x.toFixed(1)},${p.z.toFixed(1)}: ${d.toFixed(1)} m from ${r.name ?? r.cls} (half width ${hw})`); break; }
      }
    }
    expect(bad).toEqual([]);
  });

  it('plants nothing on a rail trackbed', () => {
    for (const p of plan) for (const r of rail) expect(distToLine(p.x, p.z, r.pts), `${p.kind} at ${p.x},${p.z}`).toBeGreaterThanOrEqual(TRACK_HALF_WIDTH + GROUND_ROAD_CLEAR);
  });

  it('drops the Palm Walk palms that stood in East Lemon Street by the Memorial Union', () => {
    const lemon = roads.filter((r) => r.name === 'East Lemon Street');
    expect(lemon.length).toBeGreaterThan(0);
    // the row spots that used to be planted where Palm Walk crosses the street (about 48 m north of the MU)
    const spots = palmWalkSpots(new SiteContext(paths).palmWalk).filter((s) => lemon.some((r) => distToLine(s.x, s.z, r.pts) < carriagewayHalfWidth(r)));
    expect(spots.length).toBeGreaterThan(0);
    const after = plan.filter((p) => p.source === 'palmwalk' && lemon.some((r) => distToLine(p.x, p.z, r.pts) < carriagewayHalfWidth(r) + ROAD_CLEAR));
    expect(after).toEqual([]);
  });
});

describe('vegetation LOD and budget', () => {
  it('splits near and impostor by distance, with a soft band', () => {
    expect(nearWeight(100)).toBe(1);
    expect(nearWeight(LOD_NEAR + 50)).toBe(0);
    const w = nearWeight(LOD_NEAR);
    expect(w).toBeGreaterThan(0);
    expect(w).toBeLessThan(1);

    const few: TreeRecord[] = [{ x: 30, z: 0, species: 'paloverde' }, { x: 600, z: 0, species: 'paloverde' }];
    const g = buildVegetation(few, () => 0, undefined, { palmWalk: false });
    const [near, far] = g.children as PlantBatch[];
    const plants = g.userData.plants as PlantInstance[];
    const iClose = plants.findIndex((p) => p.x === 30), iFar = plants.findIndex((p) => p.x === 600);
    const lod = near.lod!;
    lod.update(0, 0, true);
    expect(lod.weight(iClose)).toBe(1);
    expect(lod.weight(iFar)).toBe(0);
    expect(near.getVisibleAt(iClose)).toBe(true);
    expect(near.getVisibleAt(iFar)).toBe(false);
    // impostor ids follow plant order for trees with impostors
    expect(far.getVisibleAt(1)).toBe(true);
    expect(far.getVisibleAt(0)).toBe(false);
    lod.update(600, 0, true);
    expect(near.getVisibleAt(iFar)).toBe(true);
    expect(near.getVisibleAt(iClose)).toBe(false);
    expect(far.getVisibleAt(0)).toBe(true);
  });

  it('stays within the draw-call and triangle budget', () => {
    const heightAt = () => 0;
    const g = buildVegetation(trees, heightAt, blocked, opts);
    expect(g.children.length).toBe(2); // one near batch + one impostor batch
    const stats = g.userData.stats as VegetationStats;
    const all = g.userData.plants as PlantInstance[];
    const tri = (p: PlantInstance) => stats.nearTriangles[`${p.kind}:${p.variant % (p.kind === 'paloverde' ? 3 : p.kind === 'saguaro' ? 1 : 2)}`] ?? 0;
    // worst view: the densest 100-degree sector of near geometry from any spot on a 40 m grid
    let worst = 0, worstCircle = 0;
    for (let x = -700; x <= 600; x += 40) for (let z = -1100; z <= 750; z += 40) {
      const sectors = new Float64Array(36);
      let circle = 0;
      for (const p of all) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d > LOD_NEAR + 12) continue;
        const t = tri(p);
        circle += t;
        sectors[Math.floor(((Math.atan2(p.z - z, p.x - x) + Math.PI) / (Math.PI * 2)) * 36) % 36] += t;
      }
      for (let s = 0; s < 36; s++) {
        let sum = 0;
        for (let k = 0; k < 10; k++) sum += sectors[(s + k) % 36];
        worst = Math.max(worst, sum);
      }
      worstCircle = Math.max(worstCircle, circle);
    }
    console.info(`vegetation: ${all.length} plants`, stats.byKind, `worst 100deg view ${Math.round(worst / 1000)}k tris, worst full circle ${Math.round(worstCircle / 1000)}k`, stats.nearTriangles);
    expect(worst).toBeLessThan(400_000);
  });
});
