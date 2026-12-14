import type { Vec2 } from './geom';

/**
 * Carriageway widths for the drivable roads in public/data/life.json, shared by the traffic lane graph
 * (src/life/traffic.ts) and the vegetation planner (src/world/plants/placement.ts), so plants are kept off
 * exactly the surface cars drive on. Pure (no three.js).
 */

export type RoadClass = 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'unclassified';

/** Lane width per class in metres. */
export const LANE_W: Record<RoadClass, number> = { primary: 3.5, secondary: 3.4, tertiary: 3.3, unclassified: 3.1, residential: 3.0, service: 2.8 };
export const ROAD_RANK: Record<RoadClass, number> = { primary: 4, secondary: 3, tertiary: 2, unclassified: 1, residential: 1, service: 0 };

export interface CarriagewayRoad { cls: RoadClass | string; lanes: number; oneway: boolean; pts: Vec2[] }
export interface TrackLike { pts: Vec2[] }

/** Lanes per direction as the lane graph uses them (1 to 4). */
export function laneCount(lanes: number): number { return Math.max(1, Math.min(4, Math.round(lanes) || 1)); }

/** Central median (m) of a two-way road: arterials with 2+ lanes each way get one. */
export function medianWidth(cls: RoadClass, lanes: number, oneway: boolean): number {
  return !oneway && laneCount(lanes) >= 2 && ROAD_RANK[cls] >= 3 ? 1.7 : 0;
}

/**
 * Half width of the paved carriageway from the road centreline. A one-way road's lanes are centred on the
 * line; a two-way road has `lanes` lanes on each side of its median. Uses the data's own lane count
 * (not clamped) so a wide arterial keeps its full width.
 */
export function carriagewayHalfWidth(r: Pick<CarriagewayRoad, 'cls' | 'lanes' | 'oneway'>): number {
  const cls = (r.cls in LANE_W ? r.cls : 'service') as RoadClass;
  const lanes = Math.max(1, Math.round(r.lanes) || 1);
  return r.oneway ? (lanes * LANE_W[cls]) / 2 : medianWidth(cls, lanes, false) + lanes * LANE_W[cls];
}

/** Half width of a rail trackbed (light rail slab or streetcar track), clear of the vehicle's swept envelope. */
export const TRACK_HALF_WIDTH = 2.0;
