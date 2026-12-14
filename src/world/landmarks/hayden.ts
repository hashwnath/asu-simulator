import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { MeshBuilder } from '../../engine/meshBuilder';
import { rectPoly } from '../geom';
import type { Poly } from '../geom';
import { block, groundUnder, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Hayden Library: the main reading-room tower, a sunken courtyard to its north,
 * and the glass entrance pavilion that glows at night, facing Hayden Lawn.
 */
export function buildHayden({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const b = new MeshBuilder();
  const { x, z } = lm;
  const base = groundUnder(heightAt, x, z, 70, 70) - 0.2;
  const fps: Poly[] = [];

  // Main tower: sandstone with vertical brick fins
  fps.push(block(b, x, z + 6, 46, 34, base, 24, { facade: PALETTE.SANDSTONE_BASE, fins: PALETTE.TERRACOTTA_BRICK, roof: PALETTE.ARCADE_SHADOW, floors: 5, seed: 11 }));
  // Low east/west wings
  fps.push(block(b, x - 30, z + 10, 16, 26, base, 9, { facade: PALETTE.ADOBE_STUCCO, trim: PALETTE.SANDSTONE_BASE, seed: 12 }));
  fps.push(block(b, x + 30, z + 10, 16, 26, base, 9, { facade: PALETTE.ADOBE_STUCCO, trim: PALETTE.SANDSTONE_BASE, seed: 13 }));

  // Sunken courtyard north of the tower: lowered plaza ringed by low walls + stepped edges
  const cz = z - 22;
  b.box(40, 0.2, 14, x, base - 0.05, cz, PALETTE.ARCADE_SHADOW);
  b.box(36, 0.22, 10, x, base - 0.02, cz, PALETTE.CONCRETE_WALK);
  for (let s = 0; s < 3; s++) {
    b.box(40 - s * 1.5, 0.3, 0.9, x, base + 0.3 + s * 0.3, cz - 7.5 - s * 0.9, PALETTE.CONCRETE_WALK);
  }
  for (const side of [-1, 1]) b.box(0.6, 1.1, 14, x + side * 20.3, base, cz, PALETTE.SANDSTONE_BASE);
  // Courtyard planters
  for (let i = -2; i <= 2; i++) b.box(3, 0.7, 3, x + i * 7, base + 0.1, cz + 2, PALETTE.CAMPUS_LAWN);

  // Glass entrance pavilion: a crisp cube with a thin roof slab; glass glows (channel glow)
  const py = base + 0.4;
  b.box(16, 0.4, 12, x, py - 0.4, cz - 14, PALETTE.CONCRETE_WALK);
  b.box(14, 7, 10, x, py, cz - 14, EXTENDED.GLASS, { channel: 'window', lit: 0.97 });
  b.box(15.2, 0.6, 11.2, x, py + 7, cz - 14, EXTENDED.WHITE_TRIM);
  for (const [mx, mz] of [[-7, -5], [7, -5], [-7, 5], [7, 5]]) b.box(0.35, 7, 0.35, x + mx, py, cz - 14 + mz, EXTENDED.WHITE_TRIM);
  fps.push(rectPoly(x, cz - 14, 14.5, 10.5));

  // Hayden Lawn north of the pavilion
  const ly = heightAt(x, z - 72);
  b.box(84, 0.12, 50, x, ly + 0.05, z - 72, PALETTE.CAMPUS_LAWN);

  return { id: lm.id, group: b.build('hayden'), footprints: fps };
}
