import { LANDMARK_SHAPES, LM_COLORS as C } from '../../config/landmarks';
import type { Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, polyBuilding, polyEdges, type LandmarkBuild, type LandmarkContext, type PolyStyle } from './common';

/**
 * Biodesign Institute. Buildings A (2004) and B (2005), by Gould Evans with Lord Aeck Sargent: long
 * four-storey laboratory bars with glass curtain walls, pale stone-coloured panels and deep horizontal
 * aluminium sun-shades. Building C (2018, ZGF Architects): a taller block wrapped in an angled,
 * perforated copper screen standing off the glass, with a tall glazed lobby.
 * Sources: https://biodesign.asu.edu/about/facilities/ (buildings A, B, C),
 * https://www.zgf.com/work/1131-arizona-state-university-biodesign-institute-c (copper screen).
 * Footprints and heights: OpenStreetMap; panel colours estimated from photos.
 */

const STYLES: Record<string, PolyStyle> = {
  bioAB: {
    wall: 'stucco', wallColor: C.BIO_PANEL, floorH: 4.75, glazing: 'ribbon', winH: 2.9, groundGlass: true,
    shades: { surface: 'metal', color: C.SUNSHADE, depth: 1.8, faces: 'sun' },
    bands: { surface: 'metal', color: C.BIO_FRAME, h: 0.35 },
    parapet: { surface: 'metal', color: C.BIO_FRAME, h: 0.8 }, seed: 41,
  },
  bioC: {
    wall: 'concrete', wallColor: C.BIO_FRAME, floorH: 4.6, glazing: 'curtain', groundGlass: true,
    parapet: { surface: 'metal', color: C.COPPER_AGED, h: 1.2 }, seed: 42,
  },
};

export function buildBiodesign({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const kit = new LandmarkKit();
  const footprints: Poly[] = [];
  for (const b of LANDMARK_SHAPES.biodesign.buildings) {
    const poly = offsetPoly(b.poly, lm.x, lm.z);
    footprints.push(poly);
    const g = groundRange(heightAt, poly);
    const base = g.min - 0.15;
    const h = b.h + (g.max - g.min) * 0.5;
    polyBuilding(kit, poly, base, h, STYLES[b.kind] ?? STYLES.bioAB);
    if (b.kind === 'bioC') copperScreen(kit, poly, base, h);
    else louvres(kit, poly, base, h);
  }
  courtyard(kit, lm.x, lm.z, heightAt);
  return { id: lm.id, group: kit.build('biodesign'), footprints };
}

/** A and B: vertical aluminium louvres on the west and east ends, a roof-edge sun-shade "brim". */
function louvres(kit: LandmarkKit, poly: Poly, base: number, h: number): void {
  for (const e of polyEdges(poly)) {
    if (e.len < 10) continue;
    kit.s('metal').box(e.len + 0.6, 0.3, 2.4, e.mx + e.nx * 1.2, base + h + 0.4, e.mz + e.nz * 1.2, C.SUNSHADE, { rotY: e.rotY });
    if (Math.abs(e.nx) < 0.7) continue;
    for (let t = -e.len / 2 + 1; t <= e.len / 2 - 1; t += 1.4) {
      kit.s('metal').box(0.12, h - 5.2, 0.9, e.mx + e.ux * t + e.nx * 0.55, base + 4.8, e.mz + e.uz * t + e.nz * 0.55, C.SUNSHADE, { rotY: e.rotY + 0.5 });
    }
  }
}

/**
 * C: angled copper fins 0.6 m off the glass, in two patinas, stopping above a tall glass lobby;
 * a deep copper soffit covers the entry plaza on the longest face.
 */
function copperScreen(kit: LandmarkKit, poly: Poly, base: number, h: number): void {
  const lobby = 5.2;
  const edges = polyEdges(poly);
  for (const e of edges) {
    if (e.len < 6) continue;
    const n = Math.floor(e.len / 1.25);
    for (let i = 0; i < n; i++) {
      const t = -e.len / 2 + (i + 0.5) * (e.len / n);
      const wave = Math.sin(i * 0.37) * 0.5 + Math.sin(i * 0.11 + 1.3) * 0.5; // the fins' twist drifts along the face
      const x = e.mx + e.ux * t + e.nx * 0.75, z = e.mz + e.uz * t + e.nz * 0.75;
      kit.s('metal').box(0.95, h - lobby - 0.6, 0.06, x, base + lobby, z, (i * 7) % 5 < 2 ? C.COPPER_AGED : C.COPPER_NEW, { rotY: e.rotY + 0.55 + wave * 0.35 });
    }
    // copper head and sill frames that hold the fins
    kit.s('metal').box(e.len + 1.6, 0.5, 1.6, e.mx + e.nx * 0.75, base + lobby - 0.5, e.mz + e.nz * 0.75, C.COPPER_AGED, { rotY: e.rotY });
    kit.s('metal').box(e.len + 1.6, 0.5, 1.6, e.mx + e.nx * 0.75, base + h - 0.6, e.mz + e.nz * 0.75, C.COPPER_AGED, { rotY: e.rotY });
  }
  const main = [...edges].sort((a, b) => b.len - a.len)[0];
  if (!main) return;
  // covered entry plaza: copper soffit on slender columns, warm downlights under it
  const cx = main.mx + main.nx * 5.5, cz = main.mz + main.nz * 5.5;
  kit.s('metal').box(Math.min(30, main.len * 0.6), 0.7, 9, cx, base + lobby + 3.2, cz, C.COPPER_NEW, { rotY: main.rotY });
  kit.glow(Math.min(28, main.len * 0.56), 0.06, 8, cx, base + lobby + 3.14, cz, C.SHADE_FABRIC, { rotY: main.rotY });
  for (let t = -12; t <= 12; t += 6) {
    kit.s('metal').cylinder(0.2, 0.2, lobby + 3.2, cx + main.ux * t + main.nx * 3.8, base, cz + main.uz * t + main.nz * 3.8, C.BIO_FRAME, { segments: 10 });
  }
  kit.s('pavers').box(Math.min(36, main.len * 0.7), 0.16, 14, main.mx + main.nx * 7, base + 0.02, main.mz + main.nz * 7, C.CONCRETE_PAVING, { rotY: main.rotY });
}

/** Courtyard between A and B: concrete walk, decomposed granite beds, low seat walls. */
function courtyard(kit: LandmarkKit, ox: number, oz: number, heightAt: (x: number, z: number) => number): void {
  const x = ox + 7, z = oz - 33.5;
  const y = heightAt(x, z);
  kit.s('pavers').box(48, 0.16, 7.5, x, y - 0.02, z, C.CONCRETE_PAVING);
  for (const s of [-1, 1]) {
    kit.s('granite').box(14, 0.14, 2.2, x + s * 14, y, z + s * 1.2, C.DG_PATH);
    kit.s('concrete').box(10, 0.5, 0.5, x + s * 14, y, z - s * 2.2, C.ENG_PRECAST);
  }
  // glass bridges linking A and B across the courtyard
  for (const dx of [-8, 12]) kit.glass(5, 3.6, 8.4, x + dx, y + 9.6, z, 0.8);
  for (const dx of [-8, 12]) kit.s('metal').box(5.4, 0.5, 8.6, x + dx, y + 9.1, z, C.BIO_FRAME);
}
