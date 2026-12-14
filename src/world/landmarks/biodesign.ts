import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { MeshBuilder } from '../../engine/meshBuilder';
import { rectPoly, type Poly } from '../geom';
import { groundUnder, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Biodesign Institute: long desert-modern bars with full glass facades and
 * deep horizontal sun shades, linked by an open atrium bridge.
 */
export function buildBiodesign({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const b = new MeshBuilder();
  const { x, z } = lm;
  const base = groundUnder(heightAt, x, z, 100, 80) - 0.2;
  const fps: Poly[] = [];
  for (const [i, dz] of [-18, 18].entries()) {
    const bz = z + dz;
    // Glass curtain wall core, stucco end caps, shades every floor
    b.box(70, 20, 16, x, base, bz, EXTENDED.GLASS, { channel: 'window', lit: 0.55 + i * 0.2 });
    for (const s of [-1, 1]) b.box(5, 21, 17, x + s * 36.5, base, bz, PALETTE.ADOBE_STUCCO);
    for (let f = 0; f < 5; f++) {
      const y = base + 3.6 + f * 4;
      for (const side of [-1, 1]) {
        b.box(74, 0.22, 1.8, x, y, bz + side * 8.9, PALETTE.ADOBE_STUCCO);
        b.box(74, 0.12, 0.6, x, y + 1.4, bz + side * 8.4, PALETTE.ARCADE_SHADOW);
      }
    }
    b.box(78, 0.8, 19, x, base + 20, bz, EXTENDED.WHITE_TRIM); // thin floating roof
    fps.push(rectPoly(x, bz, 78, 17));
  }
  // Atrium bridges and copper-toned fins at the courtyard
  for (const bx of [-12, 12]) b.box(8, 3.5, 20, x + bx, base + 9, z, EXTENDED.GLASS, { channel: 'window', lit: 0.93 });
  for (let i = 0; i < 14; i++) b.box(0.4, 18, 1.2, x - 26 + i * 4, base, z, PALETTE.TERRACOTTA_BRICK);
  // Xeriscape courtyard
  const py = heightAt(x, z);
  b.box(60, 0.12, 18, x, py + 0.05, z, PALETTE.DESERT_GRAVEL);
  return { id: lm.id, group: b.build('biodesign'), footprints: fps };
}
