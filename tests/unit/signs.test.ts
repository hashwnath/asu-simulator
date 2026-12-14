import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CollisionWorld } from '../../src/player/collision';
import { isReplacedByLandmark, resolveLandmarkCentroids, type BuildingRecord } from '../../src/world/buildings';
import { buildLandmarks } from '../../src/world/landmarks';
import type { PathRecord } from '../../src/world/paths';
import {
  buildSigns, distanceToPoly, isAsuBuilding, letterQuadHeight, MAX_MONUMENTS, MONUMENT, nearestLabel, ROOFTOP_SIGNS, WALL_LETTERS, wrapName,
} from '../../src/world/signs';
import { sampleHeight, type TerrainData } from '../../src/world/terrain';

const read = <T>(f: string): T => JSON.parse(readFileSync(new URL(`../../public/data/${f}`, import.meta.url), 'utf8')) as T;
const terrain = read<TerrainData>('terrain.json');
const { buildings } = read<{ buildings: BuildingRecord[] }>('buildings.json');
const { paths } = read<{ paths: PathRecord[] }>('paths.json');
const heightAt = (x: number, z: number) => sampleHeight(terrain, x, z);
const landmarks = resolveLandmarkCentroids(buildings);

// the same collision world Campus builds before the signs
const collisions = new CollisionWorld(32);
for (const b of buildings) if (b.poly.length >= 3 && !isReplacedByLandmark(b, landmarks)) collisions.add(b.poly);
for (const lb of buildLandmarks(landmarks, heightAt)) for (const f of lb.footprints) collisions.add(f);
const before = collisions.colliders.length;
const signs = buildSigns({ buildings, landmarks, paths, heightAt, collisions });
const { plan } = signs;
const partsOf = (id: string) => buildings.filter((b) => b.id === id);

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); });
  return out;
}

describe('signs', () => {
  it('places monument signs on dozens of campus buildings, within the atlas', () => {
    expect(plan.monuments.length).toBeGreaterThan(50);
    expect(plan.monuments.length).toBeLessThanOrEqual(MAX_MONUMENTS);
    // names are unique: one sign per building
    const names = plan.monuments.map((m) => m.name);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    for (const n of ['Old Main', 'Hayden Library', 'Memorial Union', 'ASU Gammage', 'Wilson Hall', 'Durham Hall', 'Social Sciences']) {
      expect(plan.monuments.some((m) => m.name === n), n).toBe(true);
    }
  });

  it('costs at most 3 draw calls (merged meshes, no shadow casting)', () => {
    const ms = meshes(signs.group);
    expect(ms.length).toBeLessThanOrEqual(3);
    for (const m of ms) expect(m.castShadow).toBe(false);
    const mats = new Set(ms.flatMap((m) => (Array.isArray(m.material) ? m.material : [m.material])));
    expect(mats.size).toBeLessThanOrEqual(3);
  });

  it('every monument stands outside, beside its own building, on the ground, and is solid', () => {
    for (const m of plan.monuments) {
      const d = Math.min(...partsOf(m.buildingId).map((b) => distanceToPoly(m.x, m.z, b.poly)));
      expect(d, m.name).toBeGreaterThan(1.8);
      expect(d, m.name).toBeLessThan(9);
      const g = heightAt(m.x, m.z);
      expect(m.y, m.name).toBeLessThanOrEqual(g + 0.05);
      expect(m.y, m.name).toBeGreaterThan(g - 1.2);
      expect(Math.hypot(m.nx, m.nz)).toBeCloseTo(1, 5);
    }
    expect(collisions.colliders.length).toBe(before + plan.monuments.length);
    // most sit right by a walkway
    const near = plan.monuments.filter((m) => m.pathDist < 12).length;
    expect(near / plan.monuments.length).toBeGreaterThan(0.8);
  });

  it('skips sheds, parking, shops and private towers', () => {
    const names = plan.monuments.map((m) => m.name).join('|');
    expect(names).not.toMatch(/parking|chevron|cvs|hotel|westin|apartments|chipotle|marina heights/i);
    expect(isAsuBuilding('Fulton Center Parking Structure', 6000)).toBe(false);
    expect(isAsuBuilding('Wilson Hall', 3800)).toBe(true);
    expect(isAsuBuilding('Danforth Chapel', 134)).toBe(true);
  });

  it('puts the lit rooftop letters on the real Marina Heights towers, at the top, both ends', () => {
    for (const spec of ROOFTOP_SIGNS) {
      const rec = buildings.find((b) => b.name === spec.osm)!;
      expect(rec, spec.osm).toBeTruthy();
      const mine = plan.letters.filter((l) => l.buildingId === rec.id);
      expect(mine.length, spec.osm).toBe(2);
      for (const l of mine) {
        expect(distanceToPoly(l.x, l.z, rec.poly)).toBeLessThan(0.5);
        const h = letterQuadHeight(l);
        expect(l.y + h / 2).toBeLessThan(l.top);
        expect(l.y - h / 2).toBeGreaterThan(l.top - 9);
        expect(l.y).toBeGreaterThan(heightAt(l.x, l.z) + 20);
        expect(l.glow).toBe(1);
      }
    }
    expect(plan.letters.filter((l) => l.text === 'Carvana').length).toBe(2);
    expect(plan.letters.filter((l) => l.text === 'State Farm').length).toBe(6);
    for (const spec of WALL_LETTERS) expect(plan.letters.some((l) => l.text === spec.text), spec.text).toBe(true);
  });

  it('no sign text is empty, and text is plain words (no logo artwork, only the canvas atlas)', () => {
    const texts = [...plan.monuments.map((m) => m.name), ...plan.letters.map((l) => l.text), ...plan.labels.map((l) => l.name)];
    for (const t of texts) {
      expect(t.trim().length).toBeGreaterThan(1);
      expect(t).toMatch(/^[\p{L}\p{N} .,&'#()\-–/@]+$/u);
    }
    // no image or SVG files are referenced by the module; the only texture is the generated atlas (null in node)
    const src = readFileSync(new URL('../../src/world/signs.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/\.(png|jpe?g|svg|webp|gif)['"]/i);
    expect(src).not.toMatch(/new\s+(THREE\.)?TextureLoader|ImageLoader|fetch\(/);
    for (const m of meshes(signs.group)) expect((m.material as THREE.MeshStandardMaterial).map).toBe(signs.atlas);
  });

  it('geometry is finite and textured', () => {
    for (const m of meshes(signs.group)) {
      const p = m.geometry.getAttribute('position');
      expect(p.count).toBeGreaterThan(0);
      for (let i = 0; i < p.array.length; i++) expect(Number.isFinite(p.array[i])).toBe(true);
      const uv = m.geometry.getAttribute('uv');
      for (let i = 0; i < uv.array.length; i++) { expect(uv.array[i]).toBeGreaterThanOrEqual(0); expect(uv.array[i]).toBeLessThanOrEqual(1); }
    }
    expect(MONUMENT.faceW / MONUMENT.faceH).toBeCloseTo(3, 5);
  });

  it('finds the building you stand next to (proximity label)', () => {
    const wilson = plan.labels.find((l) => l.name === 'Wilson Hall')!;
    expect(nearestLabel(plan.labels, wilson.cx, wilson.cz)?.label.name).toBe('Wilson Hall');
    // 20 m off its north-west corner still counts, 60 m does not (when nothing else is closer)
    const nl = nearestLabel(plan.labels, wilson.aabb.minX - 14, wilson.aabb.minZ - 14);
    expect(nl).not.toBeNull();
    expect(nl!.d).toBeLessThanOrEqual(25);
    expect(nearestLabel(plan.labels, -242, -813)).toBeNull(); // A Mountain summit
    // a landmark-matched footprint that nothing draws (OSM 'Dixie Gammage Hall' matched the Gammage regex) gets no label
    expect(plan.labels.some((l) => l.name === 'Dixie Gammage Hall')).toBe(false);
    expect(plan.labels.some((l) => l.name === 'ASU Gammage')).toBe(true);
    expect(wrapName('Interdisciplinary Science and Technology Building 1').length).toBe(2);
  });
});
