import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { MeshBuilder } from '../../engine/meshBuilder';
import type { Poly } from '../geom';
import { block, groundUnder, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Fulton Engineering core along Tyler Mall: glass-and-terracotta Engineering
 * Center blocks (ECG / ECF), the Brickyard to the north-west and Tooker House.
 */
export function buildFulton({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const b = new MeshBuilder();
  const { x, z } = lm;
  const base = groundUnder(heightAt, x, z, 110, 110) - 0.2;
  const fps: Poly[] = [];
  // ECG: terracotta frame with glass bays and sun shades
  fps.push(block(b, x + 18, z - 8, 40, 22, base, 19, { facade: PALETTE.TERRACOTTA_BRICK, shades: PALETTE.ADOBE_STUCCO, roof: PALETTE.ARCADE_SHADOW, seed: 31 }));
  b.box(14, 17, 23, x + 2, base, z - 8, EXTENDED.GLASS, { channel: 'window', lit: 0.4 }); // glass atrium
  // ECF: long sandstone bar with vertical terracotta fins
  fps.push(block(b, x + 14, z + 26, 52, 18, base, 15, { facade: PALETTE.SANDSTONE_BASE, fins: PALETTE.TERRACOTTA_BRICK, seed: 32 }));
  // Brickyard (north-west): taller brick-and-glass office block
  fps.push(block(b, x - 30, z - 44, 30, 26, base, 26, { facade: PALETTE.TERRACOTTA_BRICK, trim: EXTENDED.WHITE_TRIM, seed: 33 }));
  // Tooker House (south-west): stucco residence hall in two wings
  fps.push(block(b, x - 34, z + 10, 20, 46, base, 24, { facade: PALETTE.ADOBE_STUCCO, trim: PALETTE.TERRACOTTA_BRICK, seed: 34 }));
  fps.push(block(b, x - 18, z + 38, 34, 16, base, 20, { facade: PALETTE.ADOBE_STUCCO, trim: PALETTE.TERRACOTTA_BRICK, seed: 35 }));
  // Tyler Mall plaza between the blocks, with maroon Fulton banner wall
  const py = heightAt(x + 10, z + 10);
  b.box(60, 0.16, 12, x + 10, py + 0.08, z + 10, PALETTE.CONCRETE_WALK);
  b.box(10, 4, 0.6, x + 34, py, z + 8, PALETTE.ASU_MAROON);
  b.box(10, 0.4, 0.65, x + 34, py + 3, z + 8, PALETTE.ASU_GOLD);
  return { id: lm.id, group: b.build('fulton'), footprints: fps };
}
