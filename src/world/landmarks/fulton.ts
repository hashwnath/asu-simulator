import { LANDMARK_SHAPES } from '../../config/landmarks';
import { pointInPolygon, type Poly } from '../geom';
import {
  archOutlineGeometry, groundRange, LandmarkKit, offsetPoly, polyBuilding, polyEdges, prismGeometry,
  type Edge, type LandmarkBuild, type LandmarkContext, type PolyStyle,
} from './common';
import { addText } from './letters';

/**
 * Ira A. Fulton Schools of Engineering: the Engineering Center wings A-F and ECG around Tyler Mall and Palm Walk,
 * the Engineering Research Center, Tooker House (SCB, 2017), Brickyard Engineering on Mill Avenue, and the
 * Fulton Center at University Drive and College Avenue.
 *
 * Brickyard is modelled from a photograph ("Brickyard-Engineering-admin-building-tempe-arizona.jpg", Ira A. Fulton
 * Schools of Engineering, Wikimedia Commons, CC BY-SA 2.5): a two-storey red-brick arcade of square piers with
 * storefronts set back and dark balcony slabs with steel rails on the second floor; above it a brick block whose
 * bays hold three-by-three grids of blue glass in light precast frames; a top floor of narrow round-arched windows
 * under a deep bracketed grey cornice; the "Ira A. Fulton Schools of Engineering" letters and ASU marks.
 * No freely licensed photographs of Tooker House, Fulton Center or the EC wings could be found, so those follow
 * published descriptions: Tooker House is seven storeys of brick with an earth-toned perforated aluminium louvre
 * array on the south faces (https://en.wikipedia.org/wiki/Tooker_House, SCB project notes); the Fulton Center has
 * brick on three sides and a floating plane of green reflective glass on the south with a crystalline glass prism
 * from the third storey (Architekton project notes); the EC wings use salmon brick with flush precast bands and
 * narrow slot windows, as on the neighbouring engineering buildings photographed on Commons.
 * Footprints: OpenStreetMap (LANDMARK_SHAPES.fulton).
 */
const COL = {
  BRYARD_BRICK: '#9C5A4E',
  BRYARD_PRECAST: '#C9C6BF',
  BRYARD_CORNICE: '#D4D1CA',
  RAIL: '#A3A6A8',
  SLAB: '#5A5F62',
  EC_BRICK: '#B86B52',
  EC_PRECAST: '#CFC7B8',
  TOOKER_BRICK: '#9C5B45',
  LOUVRES: ['#8C6A4F', '#A57D5C', '#6E5240', '#B89270', '#94704F'],
  FULTON_BRICK: '#A65A48',
  FULTON_GREEN_GLASS: '#3E6157',
  PANEL_METAL: '#9EA3A6',
  PANEL_DARK: '#4D5357',
  SUNSHADE: '#B8BCBE',
  LAMP_POLE: '#3B3631',
  LIGHT: '#F3E6CC',
  PAVING: '#C9C1B4',
  LETTERS: '#F4F2EC',
} as const;

type Kind = (typeof LANDMARK_SHAPES.fulton.buildings)[number]['kind'];

const STYLES: Record<Kind, PolyStyle> = {
  wing: {
    wall: 'brick2', wallColor: COL.EC_BRICK, floorH: 3.7, glazing: 'punched', winW: 0.9, winH: 2.3, bayW: 2.6,
    bands: { surface: 'concrete', color: COL.EC_PRECAST, h: 0.55 },
    parapet: { surface: 'concrete', color: COL.EC_PRECAST, h: 0.7 }, seed: 31,
  },
  ecg: {
    wall: 'metal', wallColor: COL.PANEL_METAL, floorH: 3.9, glazing: 'curtain', groundGlass: true,
    fins: { surface: 'metal', color: COL.SUNSHADE, every: 3.2, depth: 0.7 },
    shades: { surface: 'metal', color: COL.SUNSHADE, depth: 1.1, faces: 'sun' },
    parapet: { surface: 'metal', color: COL.PANEL_DARK, h: 0.9 }, seed: 32,
  },
  erc: {
    wall: 'concrete', wallColor: COL.EC_PRECAST, floorH: 4.2, glazing: 'punched', winW: 1.8, winH: 2.0, bayW: 3.0,
    bands: { surface: 'concrete', color: COL.EC_BRICK, h: 0.5 },
    parapet: { surface: 'concrete', color: COL.EC_PRECAST, h: 0.8 }, seed: 33,
  },
  brickyard: { wall: 'brick', wallColor: COL.BRYARD_BRICK, floorH: 4.0, glazing: 'none' }, // drawn by brickyard()
  brickyardLow: {
    wall: 'brick', wallColor: COL.BRYARD_BRICK, floorH: 5.5, glazing: 'curtain', groundGlass: true,
    parapet: { surface: 'concrete', color: COL.BRYARD_PRECAST, h: 0.8 }, seed: 35,
  },
  tooker: {
    wall: 'brick', wallColor: COL.TOOKER_BRICK, floorH: 3.6, glazing: 'punched', winW: 1.6, winH: 1.9, bayW: 3.4,
    groundGlass: true, bands: { surface: 'concrete', color: COL.EC_PRECAST, h: 0.3 },
    parapet: { surface: 'metal', color: COL.PANEL_DARK, h: 1.0 }, seed: 36,
  },
  tookerLow: {
    wall: 'brick', wallColor: COL.TOOKER_BRICK, floorH: 5.5, glazing: 'curtain', groundGlass: true,
    parapet: { surface: 'metal', color: COL.PANEL_DARK, h: 0.8 }, seed: 37,
  },
  fultonCenter: {
    wall: 'brick', wallColor: COL.FULTON_BRICK, floorH: 3.65, glazing: 'punched', winW: 2.2, winH: 2.0, bayW: 3.6,
    groundGlass: true, bands: { surface: 'concrete', color: COL.EC_PRECAST, h: 0.4 },
    parapet: { surface: 'concrete', color: COL.EC_PRECAST, h: 1.0 },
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

/** Shrink any simple footprint by d metres, mitring each corner (works for concave outlines). */
function insetPoly(poly: Poly, d: number): Poly {
  const n = poly.length;
  const lines = poly.map(([ax, az], i) => {
    const [bx, bz] = poly[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    let nx = uz, nz = -ux; // outward normal, checked against the outline
    if (pointInPolygon((ax + bx) / 2 + nx * 0.05, (az + bz) / 2 + nz * 0.05, poly)) { nx = -nx; nz = -nz; }
    return { px: ax - nx * d, pz: az - nz * d, ux, uz };
  });
  return poly.map((_, i) => {
    const a = lines[(i + n - 1) % n], b = lines[i];
    const den = a.ux * b.uz - a.uz * b.ux;
    if (Math.abs(den) < 1e-6) return [b.px, b.pz];
    const t = ((b.px - a.px) * b.uz - (b.pz - a.pz) * b.ux) / den;
    return [a.px + a.ux * t, a.pz + a.uz * t];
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
    if (b.kind === 'brickyard') { brickyard(kit, poly, base); continue; }
    polyBuilding(kit, poly, base, h, STYLES[b.kind] ?? STYLES.wing);
    if (b.kind === 'ecg') entryCanopies(kit, poly, base);
    if (b.kind === 'tooker') { tookerBays(kit, poly, base, h); tookerLouvres(kit, poly, base, h); }
    if (b.kind === 'wing') slotSurrounds(kit, poly, base, h);
    if (b.kind === 'fultonCenter') fultonFront(kit, poly, base, h);
  }
  return { id: lm.id, group: kit.build('fulton'), footprints };
}

/**
 * Brickyard Engineering: arcade podium, blue-glass bays in precast frames, arched top floor, bracketed cornice.
 * Heights from the photo, scaled by its 1.4 m piers and 4 m floors: podium top 9.6 m, cornice 25 m.
 */
function brickyard(kit: LandmarkKit, poly: Poly, base: number): void {
  const brick = kit.s('brick'), pre = kit.s('concrete'), metal = kit.s('plain');
  const yF2 = 4.3, yPod = 9.6, yTop = 22.4, yCor = 25.0;
  const inner = insetPoly(poly, 2.6), tower = insetPoly(poly, 2.0);

  // podium: storefront core set back behind the arcade, floor-2 balcony slab, brick beam over the arcade
  polyBuilding(kit, inner, base, yPod - 0.3, { wall: 'brick', wallColor: COL.BRYARD_BRICK, roofColor: COL.SLAB, floorH: yF2, glazing: 'curtain', groundGlass: true, seed: 34 });
  metal.geometry(prismGeometry(poly, base + yF2, base + yF2 + 0.55), 0, 0, 0, COL.SLAB);
  brick.geometry(prismGeometry(poly, base + yPod - 1.6, base + yPod), 0, 0, 0, COL.BRYARD_BRICK);
  for (const e of polyEdges(poly)) {
    pre.box(e.len + 0.4, 0.28, 0.6, e.mx + e.nx * 0.1, base + yPod, e.mz + e.nz * 0.1, COL.BRYARD_PRECAST, { rotY: e.rotY });
    if (e.len < 4) continue;
    const n = Math.max(1, Math.round(e.len / 7.4));
    for (let i = 0; i < n; i++) {
      const t = -e.len / 2 + (i * e.len) / n;
      const [px, pz] = [e.mx + e.ux * t - e.nx * 0.7, e.mz + e.uz * t - e.nz * 0.7];
      brick.box(1.4, yPod - 1.6, 1.4, px, base, pz, COL.BRYARD_BRICK, { rotY: e.rotY });
      pre.box(1.6, 0.3, 1.6, px, base, pz, COL.BRYARD_PRECAST, { rotY: e.rotY });
    }
    // balcony rails: a top rail and three horizontal bars, standing on the slab edge
    for (const [y, hh] of [[1.05, 0.07], [0.75, 0.04], [0.5, 0.04], [0.25, 0.04]] as const) {
      metal.box(e.len - 0.6, hh, 0.06, e.mx - e.nx * 0.1, base + yF2 + 0.55 + y, e.mz - e.nz * 0.1, COL.RAIL, { rotY: e.rotY });
    }
  }

  // tower: brick, framed blue-glass bays on floors 3-5, arched windows on floor 6, deep cornice with brackets
  brick.geometry(prismGeometry(tower, base + yPod, base + yCor), 0, 0, 0, COL.BRYARD_BRICK);
  pre.geometry(prismGeometry(insetPoly(tower, 0.6), base + yCor + 2.4, base + yCor + 2.55), 0, 0, 0, COL.SLAB);
  metal.box(18, 3.2, 14, (tower[0][0] + tower[4][0]) / 2, base + yCor + 0.6, (tower[0][1] + tower[4][1]) / 2, COL.PANEL_METAL);
  let seed = 0;
  for (const e of polyEdges(tower)) {
    const at = (t: number, o: number): [number, number] => [e.mx + e.ux * t + e.nx * o, e.mz + e.uz * t + e.nz * o];
    const P = (t: number, o: number, y: number): [number, number, number] => [e.mx + e.ux * t + e.nx * o, y, e.mz + e.uz * t + e.nz * o];
    // cornice: deep grey slab and its brackets, and a band at the top of the bays
    const [cx, cz] = at(0, 0.7);
    pre.box(e.len + 2.8, 0.75, 1.6, cx, base + yCor + 1.65, cz, COL.BRYARD_CORNICE, { rotY: e.rotY });
    pre.box(e.len + 1.2, 0.5, 0.9, ...P(0, 0.35, base + yCor + 1.2), COL.BRYARD_CORNICE, { rotY: e.rotY });
    pre.box(e.len + 0.3, 0.35, 0.3, ...P(0, 0.1, base + yTop - 0.2), COL.BRYARD_PRECAST, { rotY: e.rotY });
    if (e.len < 6) continue;
    const nb = Math.round(e.len / 1.0);
    for (let i = 0; i < nb; i++) pre.box(0.22, 0.45, 1.1, ...P(-e.len / 2 + (i + 0.5) * (e.len / nb), 0.55, base + yCor + 0.75), COL.BRYARD_CORNICE, { rotY: e.rotY });
    const bays = Math.max(1, Math.round(e.len / 7.4)), bw = e.len / bays;
    for (let i = 0; i < bays; i++) {
      const t = -e.len / 2 + (i + 0.5) * bw;
      const ow = bw - 2.4, oy0 = base + yPod + 0.7, oy1 = base + yTop - 1.7;
      // precast surround, recessed glass, two spandrels and two mullions: a 3 x 3 grid
      for (const s of [-1, 1]) pre.box(0.3, oy1 - oy0 + 0.3, 0.3, ...P(t + s * (ow / 2 + 0.15), 0.12, oy0 - 0.15), COL.BRYARD_PRECAST, { rotY: e.rotY });
      pre.box(ow + 0.6, 0.3, 0.3, ...P(t, 0.12, oy0 - 0.3), COL.BRYARD_PRECAST, { rotY: e.rotY });
      pre.box(ow + 0.6, 0.3, 0.3, ...P(t, 0.12, oy1), COL.BRYARD_PRECAST, { rotY: e.rotY });
      kit.glass(ow, oy1 - oy0, 0.12, ...P(t, -0.05, oy0), (seed++ * 0.31) % 1, { rotY: e.rotY });
      for (const k of [1, 2]) pre.box(ow, 0.75, 0.16, ...P(t, 0.02, oy0 + (k * (oy1 - oy0)) / 3 - 0.4), COL.BRYARD_PRECAST, { rotY: e.rotY });
      pre.box(0.14, oy1 - oy0, 0.12, ...P(t, 0.04, oy0), COL.BRYARD_PRECAST, { rotY: e.rotY }); // two lights wide
      // top floor: four narrow round-arched windows per bay
      for (const k of [-1.5, -0.5, 0.5, 1.5]) {
        const [wx, wz] = at(t + k * (bw / 4.4), 0.03);
        kit.glassGeom(archOutlineGeometry(0.95, 2.15, 0.1, 'round'), wx, base + yTop + 0.35, wz, (seed++ * 0.43) % 1, { rotY: Math.atan2(e.nx, e.nz) });
        pre.box(1.2, 0.12, 0.25, wx + e.nx * 0.05, base + yTop + 0.25, wz + e.nz * 0.05, COL.BRYARD_PRECAST, { rotY: e.rotY });
      }
    }
  }

  // "Ira A. Fulton Schools of Engineering" on the Mill Avenue (west) face, ASU marks at the corners
  const west = polyEdges(tower).filter((e) => e.nx < -0.8).sort((a, b) => b.len - a.len)[0];
  if (west) {
    const sign = (text: string, t: number, y: number, h: number) =>
      addText(text, { x: west.mx + west.ux * t + west.nx * 0.05, y, z: west.mz + west.uz * t + west.nz * 0.05, nx: west.nx, nz: west.nz, h, depth: 0.08 },
        (geo, m) => kit.s('plain').add(geo, m, COL.LETTERS));
    sign('IRA A. FULTON SCHOOLS OF ENGINEERING', west.len * 0.12, base + yTop - 1.2, 0.55);
    sign('ASU', -west.len * 0.36, base + yTop - 1.32, 0.8);
  }
  const north = polyEdges(tower).filter((e) => e.nz < -0.8).sort((a, b) => b.len - a.len)[0];
  if (north) {
    addText('ASU', { x: north.mx - north.ux * north.len * 0.3 + north.nx * 0.05, y: base + yTop - 1.32, z: north.mz - north.uz * north.len * 0.3 + north.nz * 0.05, nx: north.nx, nz: north.nz, h: 0.8, depth: 0.08 },
      (geo, m) => kit.s('plain').add(geo, m, COL.LETTERS));
  }
}

/** Flat metal canopies over the long-face entries, lit from below. */
function entryCanopies(kit: LandmarkKit, poly: Poly, base: number): void {
  const edges = polyEdges(poly).filter((e) => e.len > 25).sort((a, b) => b.len - a.len).slice(0, 2);
  for (const e of edges) {
    kit.s('plain').box(9, 0.35, 3.2, e.mx + e.nx * 1.6, base + 4.2, e.mz + e.nz * 1.6, COL.PANEL_DARK, { rotY: e.rotY });
    for (const s of [-1, 1]) kit.s('plain').cylinder(0.12, 0.12, 4.2, e.mx + e.ux * s * 4 + e.nx * 3, base + 2.1, e.mz + e.uz * s * 4 + e.nz * 3, COL.LAMP_POLE, { segments: 8 });
    kit.glow(8, 0.06, 0.4, e.mx + e.nx * 1.6, base + 4.14, e.mz + e.nz * 1.6, COL.LIGHT, { rotY: e.rotY });
  }
}

/** EC wings: projecting light precast surrounds on the slot windows (paired with STYLES.wing). */
function slotSurrounds(kit: LandmarkKit, poly: Poly, base: number, h: number): void {
  const st = STYLES.wing, floors = Math.max(1, Math.round(h / st.floorH));
  for (const e of polyEdges(poly)) {
    if (e.len < 3) continue;
    const bay = st.bayW ?? 2.6, n = Math.floor((e.len - 1) / bay);
    for (let f = 0; f < floors; f++) {
      const y = base + f * st.floorH + (st.floorH - (st.winH ?? 2.3)) * 0.55;
      for (let i = 0; i < n; i++) {
        const t = -((n - 1) * bay) / 2 + i * bay;
        const x = e.mx + e.ux * t + e.nx * 0.12, z = e.mz + e.uz * t + e.nz * 0.12;
        kit.s('concrete').box(1.25, 0.18, 0.3, x, y - 0.18, z, COL.EC_PRECAST, { rotY: e.rotY });
        kit.s('concrete').box(1.25, 0.18, 0.3, x, y + (st.winH ?? 2.3), z, COL.EC_PRECAST, { rotY: e.rotY });
      }
    }
  }
}

/** Tooker House: projecting metal-panel bays every ~18 m break up the long brick faces. */
function tookerBays(kit: LandmarkKit, poly: Poly, base: number, h: number): void {
  for (const e of polyEdges(poly)) {
    if (e.len < 30 || e.nz > 0.6) continue; // the south faces carry the louvre array instead
    const n = Math.floor(e.len / 18);
    for (let i = 0; i < n; i++) {
      const t = -e.len / 2 + (i + 0.5) * (e.len / n);
      const x = e.mx + e.ux * t + e.nx * 0.45, z = e.mz + e.uz * t + e.nz * 0.45;
      kit.s('plain').box(5.2, h - 4.2, 0.9, x, base + 3.8, z, i % 2 ? COL.PANEL_METAL : COL.PANEL_DARK, { rotY: e.rotY });
      for (let f = 0; f < Math.floor((h - 4.6) / 3.6); f++) {
        kit.glass(3.8, 2.2, 0.1, x + e.nx * 0.47, base + 4.5 + f * 3.6, z + e.nz * 0.47, ((i * 7 + f * 3) % 10) / 10, { rotY: e.rotY });
      }
    }
  }
}

/** Tooker House south faces: an array of earth-toned perforated aluminium fins, angled in a slow wave. */
function tookerLouvres(kit: LandmarkKit, poly: Poly, base: number, h: number): void {
  const m = kit.s('plain');
  for (const e of polyEdges(poly) as Edge[]) {
    if (e.len < 10 || e.nz < 0.6) continue;
    const n = Math.floor(e.len / 0.75);
    for (let i = 1; i < n; i++) {
      const t = -e.len / 2 + i * (e.len / n);
      const wave = Math.sin(i * 0.37) * 0.45;
      m.box(0.1, h - 4.6, 0.5, e.mx + e.ux * t + e.nx * 0.45, base + 4.0, e.mz + e.uz * t + e.nz * 0.45, COL.LOUVRES[i % COL.LOUVRES.length], { rotY: e.rotY + wave });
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
  const [gx, gz] = at(0, 0.9);
  kit.glass(e.len - 6, h - 1.4, 0.2, gx, base + 0.4, gz, 0.45, { rotY: e.rotY });
  kit.s('plain').box(e.len - 5.6, h - 0.9, 0.06, gx - e.nx * 0.14, base + 0.2, gz - e.nz * 0.14, COL.FULTON_GREEN_GLASS, { rotY: e.rotY });
  // green spandrel glass at every floor line gives the plane its green cast
  for (let f = 1; f * 3.65 < h - 1.2; f++) {
    kit.s('plain').box(e.len - 6, 0.95, 0.1, gx + e.nx * 0.16, base + f * 3.65 - 0.5, gz + e.nz * 0.16, COL.FULTON_GREEN_GLASS, { rotY: e.rotY });
  }
  for (let t = -(e.len - 6) / 2; t <= (e.len - 6) / 2 + 0.01; t += 1.5) {
    const [mx, mz] = at(t, 1.04);
    kit.s('plain').box(0.08, h - 1.4, 0.12, mx, base + 0.4, mz, COL.PANEL_METAL, { rotY: e.rotY });
  }
  for (const s of [-1, 1]) {
    const [fx, fz] = at(s * (e.len / 2 - 2.6), 0.7);
    kit.s('plain').box(0.6, h + 0.8, 1.6, fx, base, fz, COL.PANEL_DARK, { rotY: e.rotY });
  }
  const [tx, tz] = at(0, 0.7);
  kit.s('plain').box(e.len - 4.6, 0.8, 1.6, tx, base + h, tz, COL.PANEL_DARK, { rotY: e.rotY });
  // crystalline prism: a wedge of glass leaning out of the wall from the third storey, about three storeys tall
  const y0 = base + 2 * 3.65;
  const [px, pz] = at(-e.len * 0.18, 3.0);
  kit.glass(16, 3 * 3.65, 4.2, px, y0, pz, 0.6, { rotY: e.rotY + 0.12 });
  kit.s('plain').box(16.6, 0.45, 4.8, px, y0 - 0.45, pz, COL.PANEL_DARK, { rotY: e.rotY + 0.12 });
  kit.s('plain').box(16.6, 0.45, 4.8, px, y0 + 3 * 3.65, pz, COL.PANEL_DARK, { rotY: e.rotY + 0.12 });
  // entrance canopy and paved forecourt toward University Drive
  const [cx, cz] = at(e.len * 0.22, 4.2);
  kit.s('plain').box(14, 0.4, 6.5, cx, base + 4.6, cz, COL.PANEL_METAL, { rotY: e.rotY });
  kit.glow(13, 0.06, 5.8, cx, base + 4.54, cz, COL.LIGHT, { rotY: e.rotY });
  for (const s of [-1, 1]) {
    const [qx, qz] = at(e.len * 0.22 + s * 6, 6.8);
    kit.s('plain').cylinder(0.18, 0.18, 4.6, qx, base + 2.3, qz, COL.LAMP_POLE, { segments: 10 });
  }
  const [fx, fz] = at(0, 7.5);
  kit.s('pavers').box(e.len, 0.16, 12, fx, base + 0.02, fz, COL.PAVING, { rotY: e.rotY });
}
