/**
 * Puts the "A" Mountain hike (hike.ts) into the running simulator: loads the trail ways from
 * public/data/life.json, builds the hike, drives it each frame, and gives the player controller a
 * hiking pace.
 *
 * Pace: Tobler's hiking function, normalised so flat ground is 1:
 *   v(S) / v(0) = exp(-3.5 * (|S + 0.05| - 0.05)),  S = rise / run along the direction of travel.
 * That is about 0.5x on the trail's steepest 19 percent leg, a touch faster than flat on a gentle
 * descent, and slower again going steeply down. Stairs cost a little more, rough rock off the trail
 * more still, and ground steeper than MAX_GRADE (cliffs and the butte's rock faces) cannot be
 * walked up or down at all, so you can't scramble straight up a cliff or slide off one.
 */
import type * as THREE from 'three';
import { PRESET_CLOCK, type LifeContext, type LifeData } from './types';
import { createHike, HIKE_SUMMIT, type HikeSystem } from './hike';
import { buildButteProps } from './butteProps';
import type { TerrainDetail } from '../world/terrainDetail';
import type { Vec2 } from '../world/geom';
import { nightUniform } from '../engine/materials';
import type { PresetId } from '../config/styleGuide';

/** Steepest ground (rise / run) the player can walk on, off the stairs. */
export const MAX_GRADE = 1.05;
/** Radius (m) around the summit inside which hiking rules apply. */
const BUTTE_R = 430;

export interface HikeMount {
  hike: HikeSystem;
  update(dt: number, t: number, preset: PresetId, focus: THREE.Vector3): void;
  /** Speed multiplier for moving from (x, z) by (dx, dz) metres; 0 blocks the move. */
  pace(x: number, z: number, dx: number, dz: number): number;
}

/** Tobler's hiking function relative to flat ground. */
export function toblerFactor(grade: number): number {
  return Math.exp(-3.5 * (Math.abs(grade + 0.05) - 0.05));
}

export async function mountHike(opts: {
  scene: THREE.Scene;
  camera: THREE.Camera;
  heightAt: (x: number, z: number) => number;
  surfaceAt: (x: number, z: number) => number;
  blocked: (x: number, z: number, r: number) => boolean;
  bounds: LifeContext['bounds'];
  isMobile: boolean;
  base?: string;
  /** OSM features on the butte and the reservoir building footprints (butteProps.ts). */
  butte?: { osm: TerrainDetail['osm']; tanks: { id: string; poly: Vec2[] }[] };
}): Promise<HikeMount | null> {
  const base = opts.base ?? import.meta.env.BASE_URL;
  let data: LifeData;
  try {
    const r = await fetch(`${base}data/life.json`);
    if (!r.ok) return null;
    data = (await r.json()) as LifeData;
  } catch {
    return null;
  }
  if (!data.trails?.length) return null;
  const ctx: LifeContext = {
    scene: opts.scene, camera: opts.camera, heightAt: opts.heightAt, surfaceAt: opts.surfaceAt,
    blocked: opts.blocked, bounds: opts.bounds, isMobile: opts.isMobile, paths: [],
  };
  const hike = createHike(ctx, data);
  opts.scene.add(hike.root);
  if (opts.butte) {
    const props = buildButteProps(opts.butte.osm, opts.butte.tanks, opts.surfaceAt, (x, z) => hike.onTrail(x, z).on, opts.isMobile);
    if (props) hike.root.add(props);
  }
  const h = opts.heightAt;
  let clock = PRESET_CLOCK.GOLDEN_HOUR, lastPreset: PresetId | null = null;
  const frame = { dt: 0, t: 0, clock, preset: 'GOLDEN_HOUR' as PresetId, focus: null as unknown as THREE.Vector3, night: 0 };

  return {
    hike,
    update(dt, t, preset, focus) {
      if (preset !== lastPreset) { clock = PRESET_CLOCK[preset]; lastPreset = preset; }
      clock = (clock + dt) % 86400;
      frame.dt = dt; frame.t = t; frame.clock = clock; frame.preset = preset; frame.focus = focus;
      frame.night = nightUniform.value;
      hike.update(frame);
    },
    pace(x, z, dx, dz) {
      if (Math.hypot(x - HIKE_SUMMIT[0], z - HIKE_SUMMIT[1]) > BUTTE_R) return 1;
      const d = Math.hypot(dx, dz);
      if (d < 1e-6) return 1;
      const ux = dx / d, uz = dz / d;
      // grade over a stride (1.2 m) so a single 2.5 m DEM cell doesn't jerk the pace
      const S = (h(x + ux * 1.2, z + uz * 1.2) - h(x, z)) / 1.2;
      const tr = hike.onTrail(x + ux * 0.6, z + uz * 0.6);
      if (tr.steps) return 0.8 * toblerFactor(Math.min(0.6, Math.abs(S)));
      if (!tr.on && Math.abs(S) > MAX_GRADE) return 0;
      const rough = tr.on ? 1 : 0.72; // loose rock and brush off the trail
      return Math.max(0.3, toblerFactor(S) * rough);
    },
  };
}
