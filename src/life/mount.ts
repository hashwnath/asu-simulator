import * as THREE from 'three';
import type { PresetId } from '../config/styleGuide';
import { nightUniform } from '../engine/materials';
import type { Campus } from '../world/campus';
import { fetchDataJson } from '../world/dataFetch';
import { setStadiumGameDay } from '../world/landmarks/stadium';
import { Ambience } from './ambience';
import { createHike, type HikeSystem, type TrailInfo } from './hike';
import { createCrowd, type CrowdSim, type Hotspot, DEFAULT_HOTSPOTS } from './crowd';
import { createMicromobility, type MicromobilitySystem } from './micromobility';
import { createProps } from './props';
import { createRail } from './rail';
import { createTraffic } from './traffic';
import { PRESET_CLOCK, type LifeContext, type LifeData, type LifeFrame, type LifeSystem } from './types';

/**
 * City life wired into the live simulator: cars and Valley Metro buses on the real road graph,
 * the A Line light rail and Tempe Streetcar on their real tracks and timetables, Orbit and FLASH
 * shuttles, crowds on Palm Walk and around the MU, Starship delivery robots, scooters and bikes,
 * parked cars, scooter corrals and bike racks, hikers on the real A Mountain trails, and a procedural
 * soundscape. This file is the single mount point for every system in src/life.
 *
 * The data (public/data/life.json) loads after the first playable frame, so it never delays entry.
 */

export async function loadLifeData(base = import.meta.env.BASE_URL): Promise<LifeData> {
  // shared with loadCampusData, which already fetched it for plant clearance
  return fetchDataJson<LifeData>('life.json', base);
}

const DAY = 86400;

export interface LifeStats {
  clock: string;
  gameDay: boolean;
  muted: boolean;
  cars: number;
  buses: number;
  /** light rail and streetcar body segments on screen (an A Line train is 6, a streetcar 3) */
  railCars: number;
  people: number;
  robots: number;
  riders: number;
  hikers: number;
  updateMs: number;
}

type CrowdSys = LifeSystem & { readonly sim: CrowdSim };

export class CityLife {
  readonly root = new THREE.Group();
  readonly ambience = new Ambience();
  private systems: LifeSystem[] = [];
  private crowd: CrowdSys;
  private mobility: MicromobilitySystem;
  /** Null when the hike is mounted on its own (src/life/hikeMount.ts owns the A Mountain experience). */
  readonly hike: HikeSystem | null;
  private ctx: LifeContext;
  private clock: number;
  private preset: PresetId;
  private game = false;
  private updateMs = 0;
  private frameInfo: LifeFrame;

  constructor(scene: THREE.Scene, camera: THREE.Camera, campus: Campus, private data: LifeData, isMobile: boolean, preset: PresetId, withHike = false) {
    this.root.name = 'city-life';
    this.ctx = {
      scene, camera, isMobile,
      heightAt: campus.terrain.getTerrainHeight,
      blocked: (x, z, r) => campus.collisions.blocked(x, z, r),
      bounds: campus.bounds,
      paths: campus.data.paths,
    };
    this.preset = preset;
    this.clock = PRESET_CLOCK[preset];
    this.frameInfo = { dt: 0, t: 0, clock: this.clock, preset, focus: new THREE.Vector3(), night: 0 };
    const stadium = campus.landmarks.find((l) => l.id === 'stadium');
    this.stadium = stadium ? { x: stadium.x, z: stadium.z } : null;

    this.add(createTraffic(this.ctx, data));
    this.add(createRail(this.ctx, data));
    this.add(createProps(this.ctx, data));
    this.mobility = createMicromobility(this.ctx, data);
    this.add(this.mobility);
    this.crowd = this.makeCrowd(false);
    this.add(this.crowd);
    this.hike = withHike ? createHike(this.ctx, data) : null;
    if (this.hike) this.add(this.hike);
    scene.add(this.root);
  }

  private stadium: { x: number; z: number } | null;

  private add(s: LifeSystem): void { this.systems.push(s); this.root.add(s.root); }

  private makeCrowd(gameDay: boolean): CrowdSys {
    const hotspots: Hotspot[] = [...DEFAULT_HOTSPOTS];
    // Game day: fans stream to Sun Devil Stadium along Palm Walk and pack the lawns around it.
    if (gameDay && this.stadium) hotspots.push({ x: this.stadium.x, z: this.stadium.z, r: 260, w: 6 });
    return createCrowd(this.ctx, this.data, { hotspots, gameDay, max: gameDay ? (this.ctx.isMobile ? 300 : 700) : undefined });
  }

  get gameDay(): boolean { return this.game; }

  setGameDay(on: boolean): void {
    if (on === this.game) return;
    this.game = on;
    setStadiumGameDay(on); // floodlights to full power at dusk and night
    const i = this.systems.indexOf(this.crowd);
    this.crowd.dispose();
    this.crowd = this.makeCrowd(on);
    this.systems[i] = this.crowd;
    this.root.add(this.crowd.root);
  }

  /** Moves the city clock on without changing the light (test captures wait for a train this way). */
  skip(sec: number): void {
    this.clock = (((this.clock + sec) % DAY) + DAY) % DAY;
  }

  /** Lighting presets set the clock; it then runs in real time, so buses and trains keep their real timetable. */
  setPreset(p: PresetId): void {
    this.preset = p;
    this.clock = PRESET_CLOCK[p];
  }

  /** Sound needs a user gesture before browsers let it play. */
  startSound(): void { this.ambience.start(); }
  toggleMute(): boolean { this.ambience.setMuted(!this.ambience.isMuted); return this.ambience.isMuted; }

  update(dt: number, t: number, focus: THREE.Vector3): void {
    const t0 = performance.now();
    this.clock = (this.clock + dt) % DAY;
    const f = this.frameInfo;
    f.dt = dt; f.t = t; f.clock = this.clock; f.preset = this.preset; f.night = nightUniform.value;
    f.focus.copy(focus);
    for (const s of this.systems) s.update(f);
    const people = this.crowd.sim.active;
    const cars = this.countVisible('traffic', /^traffic-(sedan|suv|pickup|compact|van)$/);
    this.ambience.update(f, { people, cars, nearRoad: Math.min(1, cars / 12) });
    this.updateMs = this.updateMs * 0.9 + (performance.now() - t0) * 0.1;
  }

  /** Sum of instance counts of the meshes in a system whose names match. */
  private countVisible(system: string, name: RegExp): number {
    const s = this.systems.find((q) => q.name === system);
    if (!s) return 0;
    let n = 0;
    s.root.traverse((o) => { const m = o as THREE.InstancedMesh; if (m.isInstancedMesh && m.visible && name.test(m.name)) n += m.count; });
    return n;
  }

  /**
   * Walking pace on the A Mountain trails: full speed on the flat, slower on steep grade and on the steps,
   * so the climb feels like a climb. Returns a multiplier for the player's ground speed.
   */
  trailPace(x: number, z: number): number {
    if (!this.hike) return 1;
    const t: TrailInfo = this.hike.onTrail(x, z);
    if (!t.on) return 1;
    if (t.steps) return 0.55;
    // 1.0 up to 8% grade, easing to 0.6 at 35% and steeper
    const k = Math.min(1, Math.max(0, (t.grade - 0.08) / 0.27));
    return 1 - 0.4 * k * k * (3 - 2 * k);
  }

  stats(): LifeStats {
    const h = Math.floor(this.clock / 3600), m = Math.floor((this.clock % 3600) / 60);
    const d = this.mobility.debug;
    return {
      clock: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
      gameDay: this.game,
      muted: this.ambience.isMuted,
      cars: this.countVisible('traffic', /^traffic-(sedan|suv|pickup|compact|van)$/),
      buses: this.countVisible('traffic', /^traffic-bus$/),
      railCars: this.countVisible('rail', /^rail:train-bodies$/),
      people: this.crowd.sim.active,
      robots: d.robots().length,
      riders: d.riders().length,
      hikers: (this.hike?.root.userData.hikeStats as { hikers?: number } | undefined)?.hikers ?? 0,
      updateMs: this.updateMs,
    };
  }

  dispose(): void {
    setStadiumGameDay(false);
    for (const s of this.systems) s.dispose();
    this.ambience.dispose();
    this.root.removeFromParent();
  }
}
