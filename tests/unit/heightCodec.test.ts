import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { encodeHeights } from '../../scripts/lib/heightCodec.mjs';
import { decodeHeights } from '../../src/world/heightCodec';
import { decodeDetail, type ButteJson } from '../../src/world/terrainDetail';

const read = <T,>(f: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8')) as T;

describe('butte height codec', () => {
  it('round-trips a grid with steep jumps and large residuals', () => {
    const nx = 41, nz = 23, cm = new Int16Array(nx * nz);
    for (let i = 0; i < cm.length; i++) cm[i] = Math.round(4000 * Math.sin(i * 0.37) + (i % 7 === 0 ? 9000 : 0) - 3000);
    for (const q of [1, 2]) {
      const out = decodeHeights(encodeHeights(cm, nx, nz, q), nx, nz, q)!;
      expect(out).not.toBeNull();
      for (let i = 0; i < cm.length; i++) expect(Math.abs(out[i] - cm[i])).toBeLessThanOrEqual(q / 2);
    }
  });

  it('rejects text of the wrong length', () => {
    const s = encodeHeights(new Int16Array(12), 4, 3, 1);
    expect(decodeHeights(s, 4, 4, 1)).toBeNull();
    expect(decodeHeights(s + 'A', 4, 3, 1)).toBeNull();
  });

  it('decodes the committed butte.json to the full grid and its recorded summit', () => {
    const j = read<ButteJson>('butte.json');
    const d = decodeDetail(j, j.originElevation)!;
    expect(d).not.toBeNull();
    expect(d.heights.length).toBe(j.nx * j.nz);
    let max = -Infinity;
    for (const h of d.heights) max = Math.max(max, h);
    expect(Math.abs(max - j.peak!.h)).toBeLessThanOrEqual(0.02);
  });
});

describe('life-roads.json', () => {
  it('holds exactly the carriageways and tracks of life.json', () => {
    type Road = { cls: string; lanes: number; oneway: boolean; pts: [number, number][] };
    const life = read<{ roads: Road[]; rail: { pts: [number, number][] }[] }>('life.json');
    const core = read<{ roads: Road[]; rail: { pts: [number, number][] }[] }>('life-roads.json');
    expect(core.roads).toEqual(life.roads.map(({ cls, lanes, oneway, pts }) => ({ cls, lanes, oneway, pts })));
    expect(core.rail).toEqual(life.rail.map(({ pts }) => ({ pts })));
  });
});
