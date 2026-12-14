import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GOLD_A_SPEC, LANDMARKS } from '../../src/config/landmarks';
import { resolveLandmarkCentroids, type BuildingRecord } from '../../src/world/buildings';
import { allFinite } from '../../src/world/landmarks/common';
import { GAMMAGE_COLUMNS } from '../../src/world/landmarks/gammage';
import { buildLandmarks, LANDMARK_BUILDERS } from '../../src/world/landmarks';
import { PALM_WALK_PALMS } from '../../src/world/landmarks/palmWalk';
import { buildGoldA, goldAMaterial, setGoldAPaint } from '../../src/world/landmarks/stadium';
import { sampleHeight, type TerrainData } from '../../src/world/terrain';

const terrain = JSON.parse(readFileSync(new URL('../../public/data/terrain.json', import.meta.url), 'utf8')) as TerrainData;
const { buildings } = JSON.parse(readFileSync(new URL('../../public/data/buildings.json', import.meta.url), 'utf8')) as { buildings: BuildingRecord[] };
const resolved = resolveLandmarkCentroids(buildings);
const realHeight = (x: number, z: number) => sampleHeight(terrain, x, z);
const flat = () => 0;

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh); });
  return out;
}

describe('landmarks', () => {
  for (const [name, heightAt] of [['flat ground', flat], ['real terrain', realHeight]] as const) {
    it(`every landmark builds without NaN on ${name}, with its id and footprints`, () => {
      for (const lm of resolved) {
        const b = LANDMARK_BUILDERS[lm.id]({ lm, heightAt });
        expect(b.id).toBe(lm.id);
        expect(allFinite(b.group), lm.id).toBe(true);
        expect(meshes(b.group).length, lm.id).toBeGreaterThan(0);
        if (lm.id !== 'palmWalk') {
          expect(b.footprints.length, lm.id).toBeGreaterThan(0);
          for (const fp of b.footprints) {
            expect(fp.length).toBeGreaterThanOrEqual(3);
            for (const [x, z] of fp) expect(Number.isFinite(x) && Number.isFinite(z)).toBe(true);
          }
        }
        b.update?.(0.016, 1);
      }
    });
  }

  it('keeps each landmark footprint near its landmark point', () => {
    for (const lm of resolved) {
      if (lm.id === 'palmWalk') continue;
      const b = LANDMARK_BUILDERS[lm.id]({ lm, heightAt: realHeight });
      // the nearest footprint vertex lies within the landmark's zone
      let best = Infinity;
      for (const fp of b.footprints) for (const [x, z] of fp) best = Math.min(best, Math.hypot(x - lm.x, z - lm.z));
      expect(best, lm.id).toBeLessThan(Math.max(lm.zoneRadius, 120));
    }
  });

  it('merges all static landmark parts into a handful of draw calls', () => {
    const builds = buildLandmarks(resolved, realHeight);
    expect(builds.map((b) => b.id).sort()).toEqual(LANDMARKS.map((l) => l.id).sort());
    const all = new THREE.Group();
    for (const b of builds) all.add(b.group);
    const ms = meshes(all);
    let tris = 0;
    for (const m of ms) {
      const g = m.geometry;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
    // 4 merged channels + fountain water/spray + the "A"
    expect(ms.length).toBeLessThanOrEqual(10);
    expect(tris).toBeLessThan(900_000);
    expect(allFinite(all)).toBe(true);
  });

  it('builds the "A" as a thin painted letter draped over the slope, and repaints it white', () => {
    expect(GOLD_A_SPEC.stroke).toBeGreaterThan(2);
    expect(GOLD_A_SPEC.relief).toBeLessThanOrEqual(0.5); // a few tens of cm proud of the rock, not a slab
    const a = buildGoldA(realHeight);
    expect(allFinite(a)).toBe(true);
    a.geometry.computeBoundingBox();
    const size = a.geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(Math.max(size.x, size.z)).toBeGreaterThan(GOLD_A_SPEC.width * 0.8);
    expect(size.y).toBeGreaterThan(2); // on a slope the letter spans height too
    // every upward-facing (painted top) vertex sits just above the terrain under it
    const pos = a.geometry.attributes.position, nrm = a.geometry.attributes.normal;
    let tops = 0;
    for (let i = 0; i < pos.count; i++) {
      if (nrm.getY(i) < 0.5) continue;
      const lift = pos.getY(i) - realHeight(pos.getX(i), pos.getZ(i));
      expect(lift).toBeGreaterThan(0.05);
      expect(lift).toBeLessThan(0.6);
      tops++;
    }
    expect(tops).toBeGreaterThan(100);
    const gold = goldAMaterial.color.getHex();
    setGoldAPaint('white');
    expect(goldAMaterial.color.getHex()).not.toBe(gold);
    setGoldAPaint('gold');
    expect(goldAMaterial.color.getHex()).toBe(gold);
  });

  it('keeps the counts the real landmarks have', () => {
    expect(GAMMAGE_COLUMNS).toBe(50);
    const g = resolved.find((l) => l.id === 'gammage')!;
    const built = LANDMARK_BUILDERS.gammage({ lm: g, heightAt: realHeight }).group.userData.columns as number;
    expect(built).toBeGreaterThanOrEqual(49);
    expect(built).toBeLessThanOrEqual(51);
    expect(PALM_WALK_PALMS).toBe(110);
  });
});

describe('stadium floodlights', () => {
  it('are off by day, dim at dusk and night, full on game day', async () => {
    const { floodTarget, lensLevel, FLOOD_LEVELS, setStadiumGameDay, buildStadium } = await import('../../src/world/landmarks/stadium');
    const { floodUniform, nightUniform } = await import('../../src/engine/materials');
    expect(floodTarget(0, false)).toBe(0);
    expect(floodTarget(0.05, true)).toBe(0); // golden hour
    expect(floodTarget(0.65, false)).toBeCloseTo(FLOOD_LEVELS.practice); // dusk
    expect(floodTarget(1, false)).toBeCloseTo(FLOOD_LEVELS.practice);
    expect(floodTarget(1, true)).toBeCloseTo(FLOOD_LEVELS.game);
    expect(lensLevel(0)).toBe(0);
    expect(lensLevel(FLOOD_LEVELS.game)).toBeCloseTo(FLOOD_LEVELS.lensGame);
    expect(lensLevel(FLOOD_LEVELS.practice)).toBeGreaterThan(1); // above the bloom threshold

    const lm = resolved.find((l) => l.id === 'stadium')!;
    const b = buildStadium({ lm, heightAt: realHeight });
    const heads = b.group.getObjectByName('stadium:floodlights') as THREE.Mesh;
    expect(heads).toBeTruthy();
    expect(heads.userData.lmSurface).toBeUndefined(); // its own mesh, not merged into a shared channel
    nightUniform.value = 1;
    b.update!(1 / 30, 0);
    expect(floodUniform.value).toBeCloseTo(FLOOD_LEVELS.practice);
    setStadiumGameDay(true);
    for (let i = 0; i < 120; i++) b.update!(1 / 30, i / 30);
    expect(floodUniform.value).toBeCloseTo(FLOOD_LEVELS.game, 2);
    setStadiumGameDay(false);
    nightUniform.value = 0;
    b.update!(1 / 30, 5);
    expect(floodUniform.value).toBe(0);
  });
});
