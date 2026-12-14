import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { A_MOUNTAIN, LANDMARKS } from '../../src/config/landmarks';
import { toLocal } from '../../src/world/projection';
import { sampleHeight, type TerrainData } from '../../src/world/terrain';

const terrain = JSON.parse(readFileSync(new URL('../../public/data/terrain.json', import.meta.url), 'utf8')) as TerrainData;

describe('terrain', () => {
  it('is a full grid covering the campus bounding box', () => {
    expect(terrain.heights.length).toBe(terrain.grid * terrain.grid);
    expect(terrain.grid).toBeGreaterThanOrEqual(64);
  });

  it('puts the Tempe Butte summit at least 60 m above Old Main', () => {
    const om = LANDMARKS.find((l) => l.id === 'oldMain')!;
    const o = toLocal(om.lat, om.lon);
    const am = toLocal(A_MOUNTAIN.lat, A_MOUNTAIN.lon);
    let summit = -Infinity;
    for (let dx = -120; dx <= 120; dx += 5) for (let dz = -120; dz <= 120; dz += 5) summit = Math.max(summit, sampleHeight(terrain, am.x + dx, am.z + dz));
    expect(summit - sampleHeight(terrain, o.x, o.z)).toBeGreaterThanOrEqual(60);
  });

  it('keeps the main campus nearly flat', () => {
    const hayden = LANDMARKS.find((l) => l.id === 'hayden')!;
    const p = toLocal(hayden.lat, hayden.lon);
    expect(Math.abs(sampleHeight(terrain, p.x, p.z))).toBeLessThan(5);
  });

  it('interpolates smoothly and clamps outside the grid', () => {
    const a = sampleHeight(terrain, 10, 10), b = sampleHeight(terrain, 10.5, 10);
    expect(Math.abs(a - b)).toBeLessThan(0.5);
    expect(Number.isFinite(sampleHeight(terrain, 1e6, -1e6))).toBe(true);
  });
});
