import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { MeshBuilder } from '../../engine/meshBuilder';
import type { Poly } from '../geom';
import { block, groundUnder, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Memorial Union: a multi-wing student hub with a shaded arcade and an outdoor
 * dining plaza under alternating maroon and gold umbrellas.
 */
export function buildMemorialUnion({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const b = new MeshBuilder();
  const { x, z } = lm;
  const base = groundUnder(heightAt, x, z, 90, 70) - 0.2;
  const fps: Poly[] = [];
  // Central block + east/west wings + north wing
  fps.push(block(b, x, z, 44, 30, base, 13, { facade: PALETTE.ADOBE_STUCCO, trim: PALETTE.TERRACOTTA_BRICK, floors: 3, seed: 21 }));
  fps.push(block(b, x - 34, z - 4, 22, 40, base, 10, { facade: PALETTE.SANDSTONE_BASE, trim: PALETTE.TERRACOTTA_BRICK, seed: 22 }));
  fps.push(block(b, x + 34, z - 4, 22, 40, base, 10, { facade: PALETTE.SANDSTONE_BASE, trim: PALETTE.TERRACOTTA_BRICK, seed: 23 }));
  fps.push(block(b, x, z - 26, 30, 18, base, 16, { facade: PALETTE.SANDSTONE_BASE, roof: PALETTE.ARCADE_SHADOW, seed: 24 }));

  // Shaded arcade along the south face: slab on square piers
  b.box(48, 0.6, 7, x, base + 4.6, z + 18.5, PALETTE.ADOBE_STUCCO);
  b.box(48, 0.15, 7, x, base + 4.5, z + 18.5, PALETTE.ARCADE_SHADOW);
  for (let i = 0; i < 9; i++) b.box(0.7, 4.6, 0.7, x - 23 + i * 5.75, base, z + 21.5, PALETTE.ADOBE_STUCCO);
  // Maroon fascia with gold band
  b.box(48.4, 0.9, 0.3, x, base + 5.2, z + 22.1, PALETTE.ASU_MAROON);
  b.box(48.4, 0.2, 0.32, x, base + 5.0, z + 22.1, PALETTE.ASU_GOLD);

  // Dining plaza with umbrellas
  const pz = z + 36;
  const py = heightAt(x, pz);
  b.box(70, 0.16, 22, x, py + 0.06, pz, PALETTE.CONCRETE_WALK);
  let k = 0;
  for (let i = -3; i <= 3; i++) {
    for (const row of [-5, 5]) {
      const ux = x + i * 9 + (row > 0 ? 3 : 0), uz = pz + row;
      const col = k++ % 2 ? PALETTE.ASU_MAROON : PALETTE.ASU_GOLD;
      b.cylinder(0.06, 0.06, 2.6, ux, py + 1.3, uz, EXTENDED.WHITE_TRIM, { segments: 5 });
      b.cylinder(0.02, 1.9, 0.8, ux, py + 2.75, uz, col, { segments: 8 });
      b.cylinder(0.8, 0.8, 0.08, ux, py + 0.75, uz, EXTENDED.WHITE_TRIM, { segments: 10 });
      for (let c = 0; c < 3; c++) {
        const a = (c / 3) * Math.PI * 2;
        b.box(0.45, 0.45, 0.45, ux + Math.cos(a) * 1.3, py + 0.05, uz + Math.sin(a) * 1.3, PALETTE.ARCADE_SHADOW);
      }
    }
  }
  return { id: lm.id, group: b.build('memorialUnion'), footprints: fps };
}
