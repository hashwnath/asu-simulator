import { LANDMARK_SHAPES, LM_COLORS as C } from '../../config/landmarks';
import type { Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, polyBuilding, polyEdges, type LandmarkBuild, type LandmarkContext, type PolyStyle } from './common';

/**
 * Ira A. Fulton Schools of Engineering: the Engineering Center wings A-F (1960s-70s, tan brick with
 * ribbon windows and concrete sun-shades), ECG (glass and metal panel with vertical fins), the
 * Engineering Research Center (precast), the Brickyard on Mill Avenue (red brick and glass, 2005),
 * Tooker House (2017 residential college, brick with metal-panel bays), and the Fulton Center at
 * College Ave and University Dr (brick office block with a green-glass south front).
 * Sources: https://engineering.asu.edu/about/ (school buildings), https://en.wikipedia.org/wiki/Tooker_House
 * (seven storeys, opened 2017), https://www.asu.edu/map (building list). Footprints and heights: OpenStreetMap;
 * colours estimated from street photography and to be checked against photos.
 */

type Kind = (typeof LANDMARK_SHAPES.fulton.buildings)[number]['kind'];

const STYLES: Record<Kind, PolyStyle> = {
  wing: {
    wall: 'brick2', wallColor: C.ENG_BRICK, floorH: 3.8, glazing: 'ribbon', winH: 1.7,
    shades: { surface: 'concrete', color: C.ENG_PRECAST, depth: 1.4, faces: 'sun' },
    parapet: { surface: 'concrete', color: C.ENG_PRECAST, h: 0.7 }, seed: 31,
  },
  ecg: {
    wall: 'metal', wallColor: C.PANEL_METAL, floorH: 3.9, glazing: 'curtain', groundGlass: true,
    fins: { surface: 'metal', color: C.SUNSHADE, every: 3.2, depth: 0.7 },
    shades: { surface: 'metal', color: C.SUNSHADE, depth: 1.1, faces: 'sun' },
    parapet: { surface: 'metal', color: C.PANEL_DARK, h: 0.9 }, seed: 32,
  },
  erc: {
    wall: 'concrete', wallColor: C.ENG_PRECAST, floorH: 4.2, glazing: 'punched', winW: 1.8, winH: 2.0, bayW: 3.0,
    bands: { surface: 'concrete', color: C.ENG_BRICK, h: 0.5 },
    parapet: { surface: 'concrete', color: C.ENG_PRECAST, h: 0.8 }, seed: 33,
  },
  brickyard: {
    wall: 'brick', wallColor: C.FULTON_BRICK, floorH: 4.2, glazing: 'ribbon', winH: 2.4, groundGlass: true,
    bands: { surface: 'concrete', color: C.ENG_PRECAST, h: 0.45 },
    shades: { surface: 'metal', color: C.SUNSHADE, depth: 1.2, faces: 'sun' },
    parapet: { surface: 'metal', color: C.PANEL_DARK, h: 1.1 }, seed: 34,
  },
  brickyardLow: {
    wall: 'brick', wallColor: C.FULTON_BRICK, floorH: 5.5, glazing: 'curtain', groundGlass: true,
    parapet: { surface: 'metal', color: C.PANEL_DARK, h: 0.8 }, seed: 35,
  },
  tooker: {
    wall: 'brick', wallColor: C.TOOKER_BRICK, floorH: 3.6, glazing: 'punched', winW: 1.6, winH: 1.9, bayW: 3.4,
    groundGlass: true, bands: { surface: 'concrete', color: C.ENG_PRECAST, h: 0.3 },
    parapet: { surface: 'metal', color: C.PANEL_DARK, h: 1.0 }, seed: 36,
  },
  tookerLow: {
    wall: 'brick', wallColor: C.TOOKER_BRICK, floorH: 5.5, glazing: 'curtain', groundGlass: true,
    parapet: { surface: 'metal', color: C.PANEL_DARK, h: 0.8 }, seed: 37,
  },
  fultonCenter: {
    wall: 'brick', wallColor: C.FULTON_BRICK, floorH: 3.65, glazing: 'punched', winW: 2.2, winH: 2.0, bayW: 3.6,
    groundGlass: true, bands: { surface: 'concrete', color: C.ENG_PRECAST, h: 0.4 },
    parapet: { surface: 'concrete', color: C.ENG_PRECAST, h: 1.0 },
    blank: (e) => e.nz > 0.7, // the south front is the green glass wall below
    seed: 38,
  },
};

/** Push a convex footprint out by d metres (the Fulton Center shell wraps the generic OSM extrusion). */
function outset(poly: Poly, d: number): Poly {
  let cx = 0, cz = 0;
  for (const [x, z] of poly) { cx += x; cz += z; }
  cx /= poly.length; cz /= poly.length;
  const edges = polyEdges(poly);
  return poly.map(([x, z], i) => {
    const a = edges[(i + edges.length - 1) % edges.length], b = edges[i % edges.length];
    let nx = a.nx + b.nx, nz = a.nz + b.nz;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    const cosHalf = Math.max(0.5, nx * b.nx + nz * b.nz);
    const ox = x + (nx * d) / cosHalf, oz = z + (nz * d) / cosHalf;
    return Math.hypot(ox - cx, oz - cz) > Math.hypot(x - cx, z - cz) ? [ox, oz] : [x, z];
  }) as Poly;
}

export function buildFulton({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const kit = new LandmarkKit();
  const footprints: Poly[] = [];
  for (const b of LANDMARK_SHAPES.fulton.buildings) {
    let poly = offsetPoly(b.poly, lm.x, lm.z);
    footprints.push(poly);
    if (b.kind === 'fultonCenter') poly = outset(poly, 0.35);
    const g = groundRange(heightAt, poly);
    const base = g.min - 0.15;
    const h = b.h + (g.max - g.min) * 0.5;
    polyBuilding(kit, poly, base, h, STYLES[b.kind] ?? STYLES.wing);
    if (b.kind === 'ecg' || b.kind === 'brickyard') entryCanopies(kit, poly, base);
    if (b.kind === 'tooker') tookerBays(kit, poly, base, h);
    if (b.kind === 'fultonCenter') fultonFront(kit, poly, base, h);
    if (b.kind === 'brickyard') {
      // rooftop mechanical penthouse with metal screen
      let cx = 0, cz = 0;
      for (const [x, z] of poly) { cx += x; cz += z; }
      kit.s('metal').box(18, 3.2, 14, cx / poly.length, base + h, cz / poly.length, C.PANEL_METAL);
    }
  }
  return { id: lm.id, group: kit.build('fulton'), footprints };
}

/** Flat metal canopies over the long-face entries, lit from below. */
function entryCanopies(kit: LandmarkKit, poly: Poly, base: number): void {
  const edges = polyEdges(poly).filter((e) => e.len > 25).sort((a, b) => b.len - a.len).slice(0, 2);
  for (const e of edges) {
    kit.s('metal').box(9, 0.35, 3.2, e.mx + e.nx * 1.6, base + 4.2, e.mz + e.nz * 1.6, C.PANEL_DARK, { rotY: e.rotY });
    for (const s of [-1, 1]) kit.s('metal').cylinder(0.12, 0.12, 4.2, e.mx + e.ux * s * 4 + e.nx * 3, base, e.mz + e.uz * s * 4 + e.nz * 3, C.LAMP_POLE, { segments: 8 });
    kit.glow(8, 0.06, 0.4, e.mx + e.nx * 1.6, base + 4.14, e.mz + e.nz * 1.6, C.SHADE_FABRIC, { rotY: e.rotY });
  }
}

/** Tooker House: projecting metal-panel bays every ~18 m break up the long brick faces. */
function tookerBays(kit: LandmarkKit, poly: Poly, base: number, h: number): void {
  for (const e of polyEdges(poly)) {
    if (e.len < 30) continue;
    const n = Math.floor(e.len / 18);
    for (let i = 0; i < n; i++) {
      const t = -e.len / 2 + (i + 0.5) * (e.len / n);
      const x = e.mx + e.ux * t + e.nx * 0.45, z = e.mz + e.uz * t + e.nz * 0.45;
      kit.s('metal').box(5.2, h - 4.2, 0.9, x, base + 3.8, z, i % 2 ? C.PANEL_METAL : C.PANEL_DARK, { rotY: e.rotY });
      for (let f = 0; f < Math.floor((h - 4.6) / 3.6); f++) {
        kit.glass(3.8, 2.2, 0.1, x + e.nx * 0.47, base + 4.5 + f * 3.6, z + e.nz * 0.47, ((i * 7 + f * 3) % 10) / 10, { rotY: e.rotY });
      }
    }
  }
}

/**
 * Fulton Center south front: a full-height green glass wall standing proud of the brick, a glass prism
 * breaking out of it from the third storey, and a deep entrance canopy on University Drive.
 */
function fultonFront(kit: LandmarkKit, poly: Poly, base: number, h: number): void {
  const e = polyEdges(poly).filter((s) => s.nz > 0.7).sort((a, b) => b.len - a.len)[0];
  if (!e) return;
  const at = (t: number, out: number): [number, number] => [e.mx + e.ux * t + e.nx * out, e.mz + e.uz * t + e.nz * out];
  // the green glass plane, with thin metal mullion caps every 1.5 m and a floating frame
  const [gx, gz] = at(0, 0.9);
  kit.glass(e.len - 6, h - 1.4, 0.2, gx, base + 0.4, gz, 0.45, { rotY: e.rotY });
  kit.s('plain').box(e.len - 5.6, h - 0.9, 0.06, gx - e.nx * 0.14, base + 0.2, gz - e.nz * 0.14, C.FULTON_GREEN_GLASS, { rotY: e.rotY });
  for (let t = -(e.len - 6) / 2; t <= (e.len - 6) / 2 + 0.01; t += 1.5) {
    const [mx, mz] = at(t, 1.04);
    kit.s('metal').box(0.08, h - 1.4, 0.12, mx, base + 0.4, mz, C.PANEL_METAL, { rotY: e.rotY });
  }
  for (const s of [-1, 1]) {
    const [fx, fz] = at(s * (e.len / 2 - 2.6), 0.7);
    kit.s('metal').box(0.6, h + 0.8, 1.6, fx, base, fz, C.PANEL_DARK, { rotY: e.rotY });
  }
  const [tx, tz] = at(0, 0.7);
  kit.s('metal').box(e.len - 4.6, 0.8, 1.6, tx, base + h, tz, C.PANEL_DARK, { rotY: e.rotY });
  // crystalline prism: a wedge of glass leaning out of the wall from the third storey up
  const y0 = base + 3 * 3.65;
  const [px, pz] = at(-e.len * 0.18, 3.0);
  kit.glass(16, h - (y0 - base) - 1.2, 4.2, px, y0, pz, 0.6, { rotY: e.rotY + 0.12 });
  kit.s('metal').box(16.6, 0.45, 4.8, px, y0 - 0.45, pz, C.PANEL_DARK, { rotY: e.rotY + 0.12 });
  kit.s('metal').box(16.6, 0.45, 4.8, px, base + h - 1.2, pz, C.PANEL_DARK, { rotY: e.rotY + 0.12 });
  // entrance canopy and paved forecourt toward University Drive
  const [cx, cz] = at(e.len * 0.22, 4.2);
  kit.s('metal').box(14, 0.4, 6.5, cx, base + 4.6, cz, C.PANEL_METAL, { rotY: e.rotY });
  kit.glow(13, 0.06, 5.8, cx, base + 4.54, cz, C.SHADE_FABRIC, { rotY: e.rotY });
  for (const s of [-1, 1]) {
    const [qx, qz] = at(e.len * 0.22 + s * 6, 6.8);
    kit.s('metal').cylinder(0.18, 0.18, 4.6, qx, base, qz, C.LAMP_POLE, { segments: 10 });
  }
  const [fx, fz] = at(0, 7.5);
  kit.s('pavers').box(e.len, 0.16, 12, fx, base + 0.02, fz, C.CONCRETE_PAVING, { rotY: e.rotY });
}
