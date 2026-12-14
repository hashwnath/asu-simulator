import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOLD_A } from '../../src/config/landmarks';
import { MAX_GRADE, toblerFactor } from '../../src/life/hikeMount';
import type { TrailRecord } from '../../src/life/types';
import { toLocal } from '../../src/world/projection';
import { Terrain, TERRAIN_RES, type TerrainData } from '../../src/world/terrain';
import { decodeDetail, holeCells, type ButteJson } from '../../src/world/terrainDetail';

const read = <T,>(f: string) => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8')) as T;
const data = read<TerrainData>('terrain.json');
const butte = read<ButteJson>('butte.json');
data.detail = decodeDetail(butte, data.originElevation);
const terrain = new Terrain(data);
const trails = read<{ trails: TrailRecord[] }>('life.json').trails;

describe('A Mountain fine terrain (USGS 3DEP patch)', () => {
  it('decodes the fine patch', () => {
    expect(data.detail).not.toBeNull();
    expect(data.detail!.step).toBeLessThanOrEqual(2.5);
  });

  it('puts the summit at its surveyed height (1,495 ft, about 455.7 m)', () => {
    const [sx, sz] = [-243.6, -787.4]; // OSM natural=peak, Hayden Butte
    let top = -Infinity;
    for (let dx = -10; dx <= 10; dx += 1) for (let dz = -10; dz <= 10; dz += 1) top = Math.max(top, terrain.getTerrainHeight(sx + dx, sz + dz));
    expect(Math.abs(top + data.originElevation - 455.7)).toBeLessThan(3);
  });

  it('joins the coarse campus terrain without cracks', () => {
    const d = data.detail!;
    const grid = { minX: data.minX, maxX: data.maxX, minZ: data.minZ, maxZ: data.maxZ, res: TERRAIN_RES };
    const hole = holeCells(d, grid);
    expect(hole.i1).toBeGreaterThan(hole.i0);
    const { minX: x0, maxX: x1, minZ: z0, maxZ: z1 } = hole;
    let worst = 0;
    for (let k = 0; k <= 400; k++) {
      const u = k / 400;
      const pts: [number, number, number, number][] = [
        [x0 + (x1 - x0) * u, z0, 0, 1], [x0 + (x1 - x0) * u, z1, 0, -1],
        [x0, z0 + (z1 - z0) * u, 1, 0], [x1, z0 + (z1 - z0) * u, -1, 0],
      ];
      for (const [x, z, nx, nz] of pts) {
        const inside = terrain.getRenderedHeight(x + nx * 0.01, z + nz * 0.01);
        const outside = terrain.getRenderedHeight(x - nx * 0.01, z - nz * 0.01);
        worst = Math.max(worst, Math.abs(inside - outside));
      }
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('keeps the walkable height on the drawn ground (no sinking or floating)', () => {
    let worst = 0;
    for (let x = -600; x <= 120; x += 3.7) for (let z = -1100; z <= -440; z += 3.3) {
      worst = Math.max(worst, Math.abs(terrain.getTerrainHeight(x, z) - terrain.getRenderedHeight(x, z)));
    }
    expect(worst).toBeLessThan(0.4);
  });

  it('gives every trail on the butte a finite, continuous ground height', () => {
    for (const t of trails) {
      let prev: number | null = null;
      for (let i = 1; i < t.pts.length; i++) {
        const [ax, az] = t.pts[i - 1], [bx, bz] = t.pts[i];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
        for (let k = 0; k <= n; k++) {
          const y = terrain.getTerrainHeight(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
          expect(Number.isFinite(y)).toBe(true);
          if (prev !== null) expect(Math.abs(y - prev)).toBeLessThan(0.9); // no step taller than a stair over 0.5 m
          prev = y;
        }
      }
    }
  });

  it('places the gold A on its OpenStreetMap outline, high on the south face', () => {
    const a = toLocal(GOLD_A.lat, GOLD_A.lon);
    // OSM way 1084112478 (letter outline) centroid
    expect(Math.hypot(a.x - -260.5, a.z - -750.0)).toBeLessThan(8);
    expect(terrain.getTerrainHeight(a.x, a.z)).toBeGreaterThan(65);
  });
});

describe('hiking pace (Tobler)', () => {
  it('is 1 on the flat and about half on the steepest 19 percent leg', () => {
    expect(toblerFactor(0)).toBeCloseTo(1, 6);
    expect(toblerFactor(0.19) / toblerFactor(0)).toBeGreaterThan(0.4);
    expect(toblerFactor(0.19) / toblerFactor(0)).toBeLessThan(0.6);
  });
  it('is faster on a gentle descent than on the climb', () => {
    expect(toblerFactor(-0.05)).toBeGreaterThan(toblerFactor(0.05));
  });
  it('treats cliffs as unwalkable', () => {
    expect(MAX_GRADE).toBeGreaterThan(0.6);
    expect(MAX_GRADE).toBeLessThan(1.5);
  });
});
