import type * as THREE from 'three';
import type { PresetId } from '../config/styleGuide';
import type { Vec2 } from '../world/geom';

/**
 * City-life data baked at build time into public/data/life.json by scripts/fetch-city-life.mjs.
 * All coordinates are local metres (+X east, -Z north, origin 33.4212, -111.9332), same frame as the campus.
 */
export interface LifeData {
  meta: { sources: Record<string, string>; attribution: string[]; notes: string[]; generated: string };
  /** drivable roads; lanes is per direction count estimate (>=1), oneway means pts order is the only direction */
  roads: RoadRecord[];
  /** traffic signal nodes and pedestrian crossings */
  signals: Vec2[];
  crossings: Vec2[];
  /** rail track centrelines (light rail, streetcar) */
  rail: RailRecord[];
  /** transit stops and stations */
  stops: StopRecord[];
  /** scheduled transit routes clipped to the world, from Valley Metro GTFS (or OSM route relations as fallback) */
  routes: TransitRoute[];
  /** points of interest: restaurants, cafes, shops, bike parking, benches, scooter rental etc. */
  amenities: AmenityRecord[];
  /** A Mountain (Hayden Butte) trails: path and steps ways, pts as [x, z] */
  trails: TrailRecord[];
}

export interface RoadRecord { id: number; cls: 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'unclassified'; name: string | null; lanes: number; oneway: boolean; maxspeed: number | null; pts: Vec2[] }
export interface RailRecord { id: number; kind: 'light_rail' | 'tram' | 'rail'; name: string | null; bridge: boolean; pts: Vec2[] }
export interface StopRecord { id: string; name: string; mode: 'light_rail' | 'tram' | 'bus'; x: number; z: number }
export interface TransitTrip {
  /** seconds after local midnight when the vehicle is at shape distance d0 */
  t0: number;
  /** per-point arrival seconds after t0 along the clipped shape (same length as shape) */
  times: number[];
}
export interface TransitRoute {
  id: string;
  mode: 'light_rail' | 'tram' | 'bus' | 'shuttle';
  short: string; // e.g. 'A', 'S', '72', 'Orbit Mars', 'FLASH'
  name: string;
  color: string; // '#rrggbb'
  textColor: string;
  /** one clipped polyline per direction; trips reference it by dir */
  shapes: { dir: 0 | 1; pts: Vec2[]; stopIds: string[] }[];
  /** a representative weekday's trips */
  trips: (TransitTrip & { dir: 0 | 1 })[];
  source: 'gtfs' | 'osm';
}
export interface AmenityRecord { kind: string; name: string | null; x: number; z: number; cuisine?: string | null }
export interface TrailRecord { id: number; kind: 'path' | 'footway' | 'steps' | 'track'; name: string | null; surface: string | null; pts: Vec2[] }

/** Everything a life system gets from the simulator. */
export interface LifeContext {
  scene: THREE.Scene;
  camera: THREE.Camera;
  heightAt: (x: number, z: number) => number;
  /** height of the terrain exactly as drawn (flat triangles), when the host knows it */
  surfaceAt?: (x: number, z: number) => number;
  /** true where a building footprint blocks the point (radius r) */
  blocked: (x: number, z: number, r: number) => boolean;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  isMobile: boolean;
  /** campus path network (footways, roads) already loaded */
  paths: { kind: string; name: string | null; width: number; pts: Vec2[] }[];
}

/** Per-frame inputs. */
export interface LifeFrame {
  dt: number;
  /** simulation seconds since start (monotonic) */
  t: number;
  /** clock time of day in seconds after midnight (set by lighting preset, then advances) */
  clock: number;
  preset: PresetId;
  /** player / camera focus position */
  focus: THREE.Vector3;
  /** 0 day .. 1 full night */
  night: number;
}

export interface LifeSystem {
  readonly name: string;
  readonly root: THREE.Object3D;
  update(f: LifeFrame): void;
  dispose(): void;
}

/** Clock time each lighting preset represents (Tempe in December: sunset about 17:25). */
export const PRESET_CLOCK: Record<PresetId, number> = { NOON: 12 * 3600, GOLDEN_HOUR: 16.9 * 3600, DUSK: 17.6 * 3600, NIGHT: 21 * 3600 };
