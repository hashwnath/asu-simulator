import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Acceptance gate: the baked terrain (public/data/terrain.json, USGS 10 m via the
 * data baker) must agree with an independent source, the USGS 3DEP 1 arc-second
 * tile n34w112 cropped to the campus (tests/fixtures/usgs-1as-campus.json).
 */
const terrain = JSON.parse(readFileSync('public/data/terrain.json', 'utf8'));
const dem = JSON.parse(readFileSync('tests/fixtures/usgs-1as-campus.json', 'utf8'));
const BBOX = { south: 33.4125, west: -111.941, north: 33.4315, east: -111.922 };

function demAt(lat: number, lon: number): number {
  const fx = (lon - dem.west) / dem.resLon - 0.5, fy = (lat - dem.north) / dem.resLat - 0.5;
  const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
  const at = (a: number, b: number) => dem.metres[b * dem.width + a];
  return at(i, j) * (1 - tx) * (1 - ty) + at(i + 1, j) * tx * (1 - ty) + at(i, j + 1) * (1 - tx) * ty + at(i + 1, j + 1) * tx * ty;
}

describe('terrain cross-check against USGS 1 arc-second DEM', () => {
  const n = terrain.grid as number;
  const ours: number[] = terrain.heights.map((h: number) => h + terrain.originElevation);
  const ref: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    ref.push(demAt(BBOX.north - (j / (n - 1)) * (BBOX.north - BBOX.south), BBOX.west + (i / (n - 1)) * (BBOX.east - BBOX.west)));
  }
  const diff = ours.map((v, k) => v - ref[k]);
  const mean = diff.reduce((a, b) => a + b, 0) / diff.length;
  const rmse = Math.sqrt(diff.reduce((a, b) => a + (b - mean) ** 2, 0) / diff.length);

  it('is real survey data, not the synthetic placeholder', () => {
    expect(String(terrain.source)).not.toMatch(/synthetic/);
  });
  it('matches the independent DEM: mean offset under 3 m, RMSE under 5 m', () => {
    expect(Math.abs(mean)).toBeLessThan(3);
    expect(rmse).toBeLessThan(5);
  });
  it('puts the A Mountain summit at the same height and place (within 3 m and 2 grid cells)', () => {
    const a = Math.max(...ours), b = Math.max(...ref);
    expect(Math.abs(a - b)).toBeLessThan(3);
    const ia = ours.indexOf(a), ib = ref.indexOf(b);
    expect(Math.abs(Math.floor(ia / n) - Math.floor(ib / n))).toBeLessThanOrEqual(2);
    expect(Math.abs((ia % n) - (ib % n))).toBeLessThanOrEqual(2);
  });
  it('has the same relief between campus and summit (within 6 m)', () => {
    const relief = (v: number[]) => Math.max(...v) - Math.min(...v);
    expect(Math.abs(relief(ours) - relief(ref))).toBeLessThan(6);
  });
});
