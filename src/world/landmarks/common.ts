import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../../config/styleGuide';
import type { MeshBuilder } from '../../engine/meshBuilder';
import { rectPoly, rng, type Poly } from '../geom';
import type { ResolvedLandmark } from '../buildings';

export interface LandmarkContext {
  lm: ResolvedLandmark;
  heightAt: (x: number, z: number) => number;
}

export interface LandmarkBuild {
  id: string;
  group: THREE.Group;
  /** collision + minimap footprints (local meters) */
  footprints: Poly[];
  /** per-frame animation (fountain etc.) */
  update?: (dt: number, t: number) => void;
}

/** Lowest terrain height under a rectangle, so blocks never float. */
export function groundUnder(heightAt: (x: number, z: number) => number, cx: number, cz: number, w: number, d: number): number {
  let m = Infinity;
  for (const [dx, dz] of [[0, 0], [-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) m = Math.min(m, heightAt(cx + dx, cz + dz));
  return m;
}

export interface BlockOpts {
  facade: THREE.ColorRepresentation;
  roof?: THREE.ColorRepresentation;
  trim?: THREE.ColorRepresentation;
  floors?: number;
  floorH?: number;
  windows?: boolean;
  /** horizontal sun-shade fins per floor (Biodesign / Fulton) */
  shades?: THREE.ColorRepresentation;
  /** vertical fins on the long faces */
  fins?: THREE.ColorRepresentation;
  seed?: number;
}

/**
 * Add an axis-aligned (in landmark space) block with windows, trim and roof
 * to the builder. Coordinates are absolute world x/z; base is world y.
 * Returns its collision footprint.
 */
export function block(b: MeshBuilder, x: number, z: number, w: number, d: number, base: number, h: number, o: BlockOpts): Poly {
  const r = rng(o.seed ?? Math.round(x * 13 + z * 7));
  b.box(w, h, d, x, base, z, o.facade);
  b.box(w + 0.6, 0.6, d + 0.6, x, base + h, z, o.trim ?? o.roof ?? PALETTE.ARCADE_SHADOW); // parapet cap
  b.box(w - 0.4, 0.25, d - 0.4, x, base + h + 0.05, z, o.roof ?? PALETTE.ARCADE_SHADOW);
  const floorH = o.floorH ?? 3.8;
  const floors = o.floors ?? Math.max(1, Math.floor((h - 1.5) / floorH));
  if (o.windows !== false) {
    for (let f = 0; f < floors; f++) {
      const y = base + 1.4 + f * floorH;
      if (y + 1.6 > base + h - 0.4) break;
      // south / north faces
      for (const side of [1, -1]) b.box(w * 0.86, 1.6, 0.14, x, y, z + side * (d / 2 + 0.04), EXTENDED.GLASS, { channel: 'window', lit: r() });
      for (const side of [1, -1]) b.box(0.14, 1.6, d * 0.84, x + side * (w / 2 + 0.04), y, z, EXTENDED.GLASS, { channel: 'window', lit: r() });
      if (o.trim) {
        b.box(w + 0.3, 0.35, d + 0.3, x, y - 0.75, z, o.trim);
      }
      if (o.shades) {
        for (const side of [1, -1]) b.box(w + 0.4, 0.18, 1.3, x, y + 1.9, z + side * (d / 2 + 0.65), o.shades);
      }
    }
  }
  if (o.fins) {
    const n = Math.max(3, Math.floor(w / 3.2));
    for (let i = 0; i <= n; i++) {
      const fx = x - w / 2 + (i / n) * w;
      for (const side of [1, -1]) b.box(0.35, h - 0.6, 0.9, fx, base + 0.3, z + side * (d / 2 + 0.45), o.fins);
    }
  }
  return rectPoly(x, z, w, d);
}
