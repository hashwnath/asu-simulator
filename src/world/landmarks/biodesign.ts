import * as THREE from 'three';
import type { PbrKey } from '../../engine/textures';
import { rng, type Poly } from '../geom';
import { groundRange, groundUnder, LandmarkKit, place, polyEdges, prismGeometry, type Edge, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Biodesign Institute, ASU Tempe.
 *
 * Buildings A (2005) and B (2006), Gould Evans with Lord Aeck Sargent: two four-storey laboratory blocks
 * stacked end to end along McAllister Ave, each a taller ribbed-brick lab core wrapped by lower glass
 * office wings. The garden (east) faces are long blue-green curtain walls with slatted sun-shade blades
 * at the roofline and brick joints between the wings; the sun faces carry silver screens of tall
 * vertical fins filled with horizontal slats, hung over a recessed glass ground floor and a concrete
 * soffit. The street (west) faces have a colonnade, atrium glass with hanging panels behind it and a
 * projecting clerestory band; a glass bridge crosses the loading-dock gap between the blocks.
 *
 * Building C (2018), ZGF with BWS Architects: a five-storey box skinned in dark reddish perforated
 * copper panels with scattered slot windows and a few tall glazed bays, lifted one storey on white
 * round columns (some raked) over a recessed glass ground floor and a shaded plaza.
 *
 * The garden holds James Turrell's "Air Apparent" skyspace (2012): a 45 ft square steel plate with a
 * 15 ft oculus hung from a 90 ft square, 30 ft tall frame, rotated about 11 degrees.
 *
 * Sources: https://en.wikipedia.org/wiki/Biodesign_Institute (areas, structure, materials);
 * https://www.lordaecksargent.com/assets/news_releases/BIODES_2005.pdf (atrium spine, east curtain wall,
 * louvers, campus brick); https://www.asla.org/2009awards/487.html (garden);
 * https://www.archdaily.com/906453/arizona-state-university-biodesign-institute-c-zgf-architects and
 * https://buildingenclosureonline.com/articles/88184-reducing-energy-use-with-an-intricate-double-skin-façade
 * (C copper double skin); https://cfo.asu.edu/Skyspace (skyspace dimensions).
 * Plan dimensions: OpenStreetMap footprints (LANDMARK_SHAPES.biodesign), squared up and checked against
 * Esri imagery (about 0.43 m per pixel); heights estimated from photos.
 */

// ---------------------------------------------------------------------------
// Dimensions (metres, relative to the landmark point; +x east, -z north)
// ---------------------------------------------------------------------------

/** Floor-to-floor height of the A/B office wings, wing roof, lab-core roof and atrium skylight. */
const FLOOR = 4.5;
const H_WING = 18;
const H_CORE = 24;
const H_ATRIUM = 19.6;

interface LabBlock {
  /** main west (street) plane, east (garden) plane, north and south ends */
  Wm: number; E: number; N: number; S: number;
  /** lab core and atrium x ranges; the west wing runs Wm..core[0], the east wing atrium[1]..E */
  core: [number, number]; atrium: [number, number];
}

/** Building A (south block, toward Terrace Rd). */
const BLOCK_A: LabBlock = { Wm: -14.8, E: 34.3, N: -29, S: 46, core: [-6.8, 16.5], atrium: [16.5, 22.4] };
/** Building B (north block, on Tyler St). */
const BLOCK_B: LabBlock = { Wm: -16.6, E: 33.8, N: -105.5, S: -37.6, core: [-8.6, 16.2], atrium: [16.2, 21.9] };
/** Brick link between A and B (the loading-dock gap lies west of it, a recessed brick joint east of it). */
const LINK = { x0: 9.3, x1: 26.9, z0: -37.6, z1: -29 };

/** Building C outline, simplified from LANDMARK_SHAPES.biodesign (a long bar with a kink). */
const C_POLY: readonly (readonly [number, number])[] = [
  [45.5, -107.4], [78, -108.2], [115.6, -117], [155, -117.9], [152.6, -88.6], [115, -86.8], [93.5, -79.3], [44.6, -79.1],
];
/** C: lifted ground storey, upper floor height, top of the copper parapet. */
const C_LIFT = 5.6;
const C_FLOOR = 5.05;
const C_TOP = C_LIFT + 4 * C_FLOOR + 0.75;

/** Skyspace: centre of the OSM "SkySpace Ramada" square, rotated 11.2 degrees east of north. */
const SKY = { dx: 112.65, dz: -27.85, yaw: -0.196, frame: 27.43, frameH: 9.14, plate: 13.72, oculus: 4.57, plateY: 6.3 };
/**
 * Garden trees (palo verde and mesquite bosque), offsets from the landmark point. Laid out on a
 * jittered 8.5 m grid inside the mapped garden lawn, clear of every mapped walk, of C and of the skyspace.
 */
const GARDEN_TREES: readonly (readonly [number, number])[] = [
  [48, 11.4], [51.7, -14.4], [52.8, -1.9], [51.3, 4.5], [55.9, 14.7], [53.2, 23], [63.3, -28.9], [60.3, -5.2], [64, 3.7], [62.8, 12.3],
  [65, 20.9], [61.3, 28], [73.7, -37], [71.3, -28], [69.8, -2.2], [68.5, 5.5], [73.5, 11.4], [71, 23], [78.9, -44.1], [78.7, -35.6],
  [76.8, -26.5], [80.4, 4.2], [77.9, 10.6], [80.5, 19.2], [85.6, -53.2], [89.8, -44.9], [88.9, -37.1], [86.4, -29.6], [85.9, -23.4], [87.9, 14.9],
  [98.9, -65.2], [96.4, -53.6], [94.7, -48.3], [96.9, -36.6], [95.5, -21.8], [97.6, -14.8], [105.6, -63.5], [103.4, -54.6], [104, -45.7], [103.3, -11.5],
  [116.4, -69.8], [114.5, -62.3], [116.5, -55.5], [113.8, -48.7], [112.8, -5.4], [119.7, -60.7], [122.4, -56.9], [129.5, -69.5], [133.4, -64.9], [131.6, -52.7],
  [129.1, -47.4], [129.3, -39.5], [133.3, -19.6], [132.2, -9.7], [141.7, -64.7], [139.7, -53.6], [136.7, -47.6], [141.7, -35.1], [136.2, -27.5], [140.6, -19.9],
  [146, -62.2], [146.7, -52.1], [150.4, -45.9], [148.3, -34.9], [146.8, -32.1], [148.2, -19.3], [154.7, -71.1], [156.2, -65.3], [154.5, -57.6], [155.7, -46.2],
  [155.9, -40.4], [155.5, -27.4], [155.3, -23.2], [165.9, -95.8], [166.5, -90.8], [165, -83], [163.6, -73.5], [166.6, -66.1], [166.3, -54.2], [165.8, -44.4],
  [162.9, -35.4], [163.6, -27.3], [163.3, -22.8], [173.7, -112.1], [171.1, -105.6], [170.2, -97.6], [175.6, -87.6], [174.8, -79.6], [175, -69], [172.8, -65.4],
  [171.6, -54.9], [172.4, -44.6], [174.3, -35.8], [172.5, -32.1], [173.1, -23.4],
];

// ---------------------------------------------------------------------------
// Colours (albedo; texture sets only add detail)
// ---------------------------------------------------------------------------
const COL = {
  brick: '#985846', brickRib: '#7A4537', cap: '#C9C3B8',
  wing: '#B7BCBE', soffit: '#C4BFB6', slab: '#B4AFA6', darkFrame: '#4C5256', column: '#5A5F63',
  mullion: '#C9CED1', fin: '#C3C8CB', slat: '#B5BABD', blade: '#BFC4C7',
  roof: '#D3D1CC', solar: '#2B3340', skylight: '#5F7B8C',
  hangBlue: '#B3C3CC', hangTan: '#CDB896', door: '#D8D8D4', dock: '#3C3F42', spandrel: '#56636B',
  cuBody: '#2C1D18', cuFrame: '#3A271F', cu: ['#4C312B', '#432C27', '#56372F', '#4A302A'],
  cSoffit: '#DAD6CE', cColumn: '#ECEAE5', cFin: '#E3E3DF', light: '#FFE6BE',
  pavers: '#C8BFB1', concreteWall: '#B9B2A6', dg: '#B79C7C', table: '#9FA4A8',
  steel: '#C2BDB3', frameWhite: '#E2E3E0', stainless: '#A9AEB1', stainless2: '#BFC3C5', plateGlow: '#BDB2A2',
};

// ---------------------------------------------------------------------------
// Face helpers: a face is a wall line with an outward normal. s runs along it, d outward from it.
// ---------------------------------------------------------------------------

interface Face { ax: number; az: number; ux: number; uz: number; nx: number; nz: number; len: number; rotY: number; sh0: number; shs: number }

function mkFace(ax: number, az: number, bx: number, bz: number, nx: number, nz: number): Face {
  const len = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / len, uz = (bz - az) / len;
  // the window shader measures panes along t = (-nz, nx) from the world origin
  return { ax, az, ux, uz, nx, nz, len, rotY: Math.atan2(-uz, ux), sh0: ax * -nz + az * nx, shs: ux * -nz + uz * nx };
}
const fromEdge = (e: Edge): Face => mkFace(e.ax, e.az, e.bx, e.bz, e.nx, e.nz);
const at = (f: Face, s: number, d: number): [number, number] => [f.ax + f.ux * s + f.nx * d, f.az + f.uz * s + f.nz * d];

type Key = PbrKey | 'plain';

function bx(kit: LandmarkKit, key: Key, w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, rotY = 0): void {
  if (key === 'plain') kit.s('plain').box(w, h, d, x, y, z, color, { rotY });
  else kit.s(key).box(w, h, d, x, y, z, color, { rotY });
}

/** Box on a face: s0..s1 along it, d0..d1 out from it, base y0, height h. */
function fbox(kit: LandmarkKit, key: Key, f: Face, s0: number, s1: number, y0: number, h: number, d0: number, d1: number, color: THREE.ColorRepresentation): void {
  const [x, z] = at(f, (s0 + s1) / 2, (d0 + d1) / 2);
  bx(kit, key, s1 - s0, h, d1 - d0, x, y0, z, color, f.rotY);
}

function fglass(kit: LandmarkKit, f: Face, s0: number, s1: number, y0: number, h: number, d0: number, d1: number, lit: number): void {
  const [x, z] = at(f, (s0 + s1) / 2, (d0 + d1) / 2);
  kit.glass(s1 - s0, h, d1 - d0, x, y0, z, lit, { rotY: f.rotY });
}

/** Positions along a face where the window shader draws a vertical mullion (every 1.6 m in world space). */
function paneLines(f: Face, s0: number, s1: number, every = 1): number[] {
  const u0 = f.sh0 + s0 * f.shs, u1 = f.sh0 + s1 * f.shs;
  const out: number[] = [];
  for (let k = Math.ceil(Math.min(u0, u1) / 1.6); k <= Math.floor(Math.max(u0, u1) / 1.6); k++) {
    if (k % every !== 0) continue;
    out.push((k * 1.6 - f.sh0) * f.shs);
  }
  return out;
}

/**
 * Curtain wall: glass (front at d) with silver caps laid over the shader's pane grid (1.6 x 2.2 m),
 * a thin intermediate rail, and a perimeter frame.
 */
function curtain(kit: LandmarkKit, f: Face, s0: number, s1: number, y0: number, y1: number, d: number, lit: number, opts: { every?: number; mid?: boolean } = {}): void {
  fglass(kit, f, s0, s1, y0, y1 - y0, d - 0.2, d, lit);
  for (const s of paneLines(f, s0 + 0.12, s1 - 0.12, opts.every ?? 1)) fbox(kit, 'metal', f, s - 0.07, s + 0.07, y0, y1 - y0, d, d + 0.13, COL.mullion);
  for (let y = Math.ceil(y0 / 2.2) * 2.2; y < y1 - 0.1; y += 2.2) {
    if (y > y0 + 0.1) fbox(kit, 'metal', f, s0, s1, y - 0.1, 0.2, d, d + 0.1, COL.mullion);
    if ((opts.mid ?? true) && y + 1.1 < y1 - 0.1 && y + 1.1 > y0 + 0.1) fbox(kit, 'metal', f, s0, s1, y + 1.07, 0.06, d, d + 0.05, COL.mullion);
  }
  fbox(kit, 'metal', f, s0 - 0.08, s0 + 0.1, y0, y1 - y0, d - 0.1, d + 0.16, COL.mullion);
  fbox(kit, 'metal', f, s1 - 0.1, s1 + 0.08, y0, y1 - y0, d - 0.1, d + 0.16, COL.mullion);
  fbox(kit, 'metal', f, s0 - 0.08, s1 + 0.08, y1 - 0.16, 0.2, d - 0.1, d + 0.16, COL.mullion);
}

/**
 * The A/B sun screen: tall vertical aluminium fins about 1.85 m apart with tilted horizontal slats
 * between them, standing d out from the face, with head and sill channels.
 */
function louverScreen(kit: LandmarkKit, f: Face, s0: number, s1: number, y0: number, y1: number, d: number): void {
  const n = Math.max(1, Math.round((s1 - s0) / 1.85));
  for (let i = 0; i <= n; i++) {
    const s = s0 + (i * (s1 - s0)) / n;
    fbox(kit, 'metal', f, s - 0.04, s + 0.04, y0, y1 - y0, d - 0.7, d, COL.fin);
  }
  // slats run through the fins; tilt them so the outer edge drops
  const outSign = -f.uz * f.nx + f.ux * f.nz;
  const g = new THREE.BoxGeometry(s1 - s0 - 0.1, 0.024, 0.36).rotateX(outSign * 0.55);
  const [cx, cz] = at(f, (s0 + s1) / 2, d - 0.36);
  for (let y = y0 + 0.3; y < y1 - 0.15; y += 0.27) kit.s('metal').geometry(g, cx, y, cz, COL.slat, { rotY: f.rotY });
  g.dispose();
  fbox(kit, 'metal', f, s0 - 0.05, s1 + 0.05, y0 - 0.05, 0.22, d - 0.75, d + 0.02, COL.fin);
  fbox(kit, 'metal', f, s0 - 0.05, s1 + 0.05, y1 - 0.2, 0.24, d - 0.75, d + 0.02, COL.fin);
  // brackets back to the wall at each floor
  for (let y = y0 + FLOOR - 0.2; y < y1 - 0.5; y += FLOOR) {
    for (let i = 0; i <= n; i += 2) {
      const s = s0 + (i * (s1 - s0)) / n;
      fbox(kit, 'metal', f, s - 0.05, s + 0.05, y, 0.12, 0, d - 0.65, COL.darkFrame);
    }
  }
}

/** Thin slatted sun-shade blade at a roofline: outriggers, an edge beam and slats parallel to the face. */
function roofBlade(kit: LandmarkKit, f: Face, s0: number, s1: number, y: number, depth: number): void {
  for (let s = s0 + 0.2; s <= s1 - 0.1; s += 3.2) fbox(kit, 'metal', f, s - 0.05, s + 0.05, y - 0.32, 0.34, -0.1, depth, COL.darkFrame);
  fbox(kit, 'metal', f, s0, s1, y - 0.34, 0.34, depth - 0.14, depth, COL.blade);
  for (let d = 0.28; d < depth - 0.18; d += 0.24) fbox(kit, 'metal', f, s0, s1, y - 0.08, 0.035, d - 0.07, d + 0.07, COL.slat);
}

/** Campus brick mass with horizontal ribbed coursing on the listed faces ('n','s','e','w') and a coping. */
function brickMass(kit: LandmarkKit, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, ribs: string, ribFrom = -Infinity): void {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  kit.s('brick').box(w, y1 - y0, d, cx, y0, cz, COL.brick);
  for (let y = y0 + 0.62; y < y1 - 0.45; y += 0.62) {
    if (y < ribFrom) continue;
    if (ribs.includes('n')) kit.s('brick').box(w + 0.1, 0.12, 0.1, cx, y, z0, COL.brickRib);
    if (ribs.includes('s')) kit.s('brick').box(w + 0.1, 0.12, 0.1, cx, y, z1, COL.brickRib);
    if (ribs.includes('w')) kit.s('brick').box(0.1, 0.12, d + 0.1, x0, y, cz, COL.brickRib);
    if (ribs.includes('e')) kit.s('brick').box(0.1, 0.12, d + 0.1, x1, y, cz, COL.brickRib);
  }
  kit.s('metal').box(w + 0.24, 0.32, d + 0.24, cx, y1, cz, COL.cap);
}

/** Pale panels hanging inside atrium glass (drawn just behind the mullion caps). */
function hangingPanels(kit: LandmarkKit, f: Face, s0: number, s1: number, y0: number, y1: number, d: number, color: string, seed: number): void {
  const r = rng(seed);
  for (let s = s0 + 0.4; s < s1 - 1.0;) {
    const step = 1.05 + r() * 0.4;
    for (let y = y0 + 0.2 + r() * 0.8; y < y1 - 1.2; y += 1.6 + r() * 1.2) {
      if (r() < 0.22) continue;
      const w = step - 0.15 - r() * 0.3, h = Math.min(1.3 + r() * 1.6, y1 - 0.2 - y);
      const tone = new THREE.Color(color).multiplyScalar(0.88 + r() * 0.2);
      const [x, z] = at(f, s + w / 2, d + 0.021);
      kit.glow(w, h, 0.018, x, y, z, tone, { rotY: f.rotY });
    }
    s += step;
  }
}

// ---------------------------------------------------------------------------
// Buildings A and B
// ---------------------------------------------------------------------------

interface BlockCtx { kit: LandmarkKit; ox: number; oz: number; base: number; b: LabBlock; seed: number }

/** Masses common to both lab blocks: west wing (ground storey recessed 3 m), brick core, atrium, east wing, roofs. */
function blockBody(c: BlockCtx, ribsCore: string, recessS = 0): void {
  const { kit, ox, oz, base, b } = c;
  const X = (x: number) => ox + x, Z = (z: number) => oz + z;
  const wingX1 = b.core[0], len = b.S - b.N, zc = Z((b.N + b.S) / 2);
  // the ground storey can stop short of the south end (recessed under a soffit)
  const lenG = len - recessS, zcG = Z((b.N + b.S - recessS) / 2);
  const ax = X((b.atrium[0] + b.atrium[1]) / 2), aw = b.atrium[1] - b.atrium[0];
  // west wing: ground storey set back 3 m for the colonnade, upper floors on the street line
  kit.s('plain').box(wingX1 - b.Wm - 3, FLOOR, lenG, X((b.Wm + 3 + wingX1) / 2), base, zcG, COL.wing);
  kit.s('plain').box(wingX1 - b.Wm, H_WING - FLOOR, len, X((b.Wm + wingX1) / 2), base + FLOOR, zc, COL.wing);
  kit.s('concrete').box(3.1, 0.35, len, X(b.Wm + 1.5), base + FLOOR - 0.35, zc, COL.soffit);
  // lab core in ribbed brick; ribs on the long sides only above the wings
  kit.s('brick').box(b.core[1] - b.core[0], FLOOR, lenG, X((b.core[0] + b.core[1]) / 2), base, zcG, COL.brick);
  brickMass(kit, X(b.core[0]), X(b.core[1]), Z(b.N), Z(b.S), base + FLOOR, base + H_CORE, 'nsew', base + H_WING);
  for (const [side, z] of [['n', Z(b.N)], ['s', Z(b.S)]] as [string, number][]) {
    if (!ribsCore.includes(side)) continue;
    for (let y = base + 0.62; y < base + H_WING; y += 0.62) kit.s('brick').box(b.core[1] - b.core[0] + 0.1, 0.12, 0.1, X((b.core[0] + b.core[1]) / 2), y, z, COL.brickRib);
  }
  // atrium spine: glass box with a ridged skylight
  kit.glass(aw, FLOOR, lenG, ax, base, zcG, 0.37);
  kit.glass(aw, H_ATRIUM - FLOOR, len, ax, base + FLOOR, zc, 0.41);
  kit.s('plain').box(aw + 0.3, 0.14, len - 0.6, ax, base + H_ATRIUM + 0.05, zc, COL.skylight);
  for (let z = b.N + 1.6; z < b.S - 1; z += 3.2) kit.s('metal').box(aw, 0.18, 0.12, ax, base + H_ATRIUM + 0.15, Z(z), COL.mullion);
  // east wing
  kit.s('plain').box(b.E - b.atrium[1], FLOOR, lenG, X((b.atrium[1] + b.E) / 2), base, zcG, COL.wing);
  kit.s('plain').box(b.E - b.atrium[1], H_WING - FLOOR, len, X((b.atrium[1] + b.E) / 2), base + FLOOR, zc, COL.wing);
  // white membrane roofs, parapet caps, a photovoltaic field on the core
  kit.s('plain').box(wingX1 - b.Wm - 0.4, 0.08, len - 0.4, X((b.Wm + wingX1) / 2), base + H_WING, zc, COL.roof);
  kit.s('plain').box(b.E - b.atrium[1] - 0.4, 0.08, len - 0.4, X((b.atrium[1] + b.E) / 2), base + H_WING, zc, COL.roof);
  kit.s('plain').box(b.core[1] - b.core[0] - 0.4, 0.1, len - 0.4, X((b.core[0] + b.core[1]) / 2), base + H_CORE, zc, COL.roof);
  for (let z = b.N + 4; z < b.S - 4; z += 2.6) {
    kit.s('plain').box(b.core[1] - b.core[0] - 6, 0.12, 1.7, X((b.core[0] + b.core[1]) / 2 + 1), base + H_CORE + 0.35, Z(z), COL.solar);
  }
  for (const [x0, x1] of [[b.Wm, wingX1], [b.atrium[1], b.E]]) {
    kit.s('metal').box(x1 - x0, 0.75, 0.3, X((x0 + x1) / 2), base + H_WING, Z(b.N + 0.15), COL.cap);
    kit.s('metal').box(x1 - x0, 0.75, 0.3, X((x0 + x1) / 2), base + H_WING, Z(b.S - 0.15), COL.cap);
  }
  // roof plant on the core
  const r = rng(c.seed);
  for (let i = 0; i < 5; i++) {
    const z = b.N + 8 + r() * (len - 16), w = 3 + r() * 3;
    kit.s('metal').box(w, 1.6 + r() * 1.2, 2.6 + r() * 2, X(b.core[0] + 3 + r() * 4), base + H_CORE + 0.1, Z(z), '#A9ADAF');
  }
}

/** Street colonnade: recessed glass storefront, square columns on the face line, soffit fascia. */
function colonnade(kit: LandmarkKit, f: Face, s0: number, s1: number, base: number, lit: number): void {
  curtain(kit, f, s0, s1, base + 0.05, base + FLOOR - 0.35, -2.9, lit, { mid: false });
  const n = Math.max(1, Math.round((s1 - s0) / 7.6));
  for (let i = 0; i <= n; i++) {
    const s = s0 + 0.4 + (i * (s1 - s0 - 0.8)) / n;
    fbox(kit, 'plain', f, s - 0.3, s + 0.3, base, FLOOR - 0.35, -0.9, -0.3, COL.column);
  }
  fbox(kit, 'metal', f, s0, s1, base + FLOOR - 0.5, 0.5, -0.05, 0.12, COL.darkFrame);
}

/** Street face: atrium glass with hanging panels and a projecting clerestory band at the top storey. */
function atriumStreet(kit: LandmarkKit, f: Face, s0: number, s1: number, base: number, seed: number): void {
  const yC = base + H_WING - FLOOR - 0.2;
  curtain(kit, f, s0, s1, base + FLOOR, yC, 0.02, 0.2 + (seed % 7) * 0.05);
  hangingPanels(kit, f, s0 + 0.3, s1 - 0.3, base + FLOOR + 0.2, yC - 0.2, 0.02, COL.hangBlue, seed);
  // clerestory: cantilevered glass band with a dark soffit fascia and a thin cap
  fbox(kit, 'metal', f, s0 - 0.2, s1 + 0.2, yC - 0.45, 0.45, -0.2, 1.35, COL.darkFrame);
  curtain(kit, f, s0 - 0.2, s1 + 0.2, yC, base + H_WING + 0.35, 1.3, 0.55, { mid: false });
  fbox(kit, 'metal', f, s0 - 0.3, s1 + 0.3, base + H_WING + 0.3, 0.3, -0.2, 1.5, COL.cap);
  colonnade(kit, f, s0, s1, base, 0.31 + (seed % 5) * 0.04);
}

/** Garden face glass wing with the slatted roofline blade. */
function gardenWing(kit: LandmarkKit, f: Face, s0: number, s1: number, base: number, lit: number): void {
  curtain(kit, f, s0, s1, base + 0.15, base + H_WING - 0.1, 0.05, lit);
  roofBlade(kit, f, s0 - 0.2, s1 + 0.2, base + H_WING + 0.1, 2.3);
  fbox(kit, 'concrete', f, s0, s1, base - 0.2, 0.4, -0.2, 0.4, COL.slab);
}

/** Atrium entry corner: glass with tan panels hung inside, entry canopy and a cantilevered glass box on top. */
function entryCorner(kit: LandmarkKit, f: Face, s0: number, s1: number, base: number, seed: number): void {
  curtain(kit, f, s0, s1, base + 0.1, base + H_WING - FLOOR, 0.05, 0.6, { every: 2 });
  hangingPanels(kit, f, s0 + 0.3, s1 - 0.3, base + FLOOR, base + H_WING - FLOOR - 0.2, 0.05, COL.hangTan, seed);
  // glass box cantilevered at the top storey
  curtain(kit, f, s0 - 0.6, s1 + 0.6, base + H_WING - FLOOR, base + H_WING + 0.6, 1.6, 0.7, { mid: false });
  fbox(kit, 'plain', f, s0 - 0.6, s1 + 0.6, base + H_WING - FLOOR - 0.35, 0.35, -0.2, 1.6, COL.slab);
  // flat entry canopy on two posts
  fbox(kit, 'metal', f, s0 - 1, s1 + 1, base + FLOOR - 0.6, 0.3, 0, 3.4, '#D9DBDB');
  fbox(kit, 'plain', f, s0 - 0.6, s0 - 0.35, base, FLOOR - 0.6, 3.0, 3.25, COL.column);
  fbox(kit, 'plain', f, s1 + 0.35, s1 + 0.6, base, FLOOR - 0.6, 3.0, 3.25, COL.column);
}

/** Glass box projecting from the street face: large panes and a dark spandrel band. */
function glassBox(kit: LandmarkKit, faces: Face[], spans: [number, number][], base: number, lit: number): void {
  faces.forEach((f, i) => {
    const [s0, s1] = spans[i];
    curtain(kit, f, s0, s1, base + FLOOR, base + H_WING + 0.2, 0.05, lit + i * 0.1, { every: 2, mid: false });
    fbox(kit, 'metal', f, s0, s1, base + FLOOR * 2 - 0.4, 0.55, 0.05, 0.2, COL.spandrel);
  });
}

/** Ribbed brick skin on an end wall (x0..x1 at z), facing -z (dir -1) or +z (dir 1). */
function brickEnd(kit: LandmarkKit, x0: number, x1: number, z: number, dir: number, base: number, h: number): void {
  kit.s('brick').box(x1 - x0, h, 0.4, (x0 + x1) / 2, base, z - dir * 0.15, COL.brick);
  for (let y = base + 0.62; y < base + h - 0.4; y += 0.62) kit.s('brick').box(x1 - x0, 0.12, 0.1, (x0 + x1) / 2, y, z + dir * 0.05, COL.brickRib);
}

function buildBlockA(c: BlockCtx): void {
  const { kit, ox, oz, base, b } = c;
  const X = (x: number) => ox + x, Z = (z: number) => oz + z;
  blockBody(c, '', 2.5);
  const west = mkFace(X(b.Wm), Z(b.N), X(b.Wm), Z(b.S), -1, 0);
  // north brick pier on the street, by the loading-dock gap
  brickMass(kit, X(-18.8), X(b.Wm + 0.3), Z(b.N), Z(-19.6), base, base + H_WING + 1.2, 'nws');
  atriumStreet(kit, west, -19.6 - b.N, 30.3 - b.N, base, 11);
  // projecting glass box at the south end of the street face (its ground storey stays recessed)
  colonnade(kit, west, 30.3 - b.N, b.S - b.N, base, 0.43);
  kit.s('plain').box(b.Wm + 19.1, H_WING - FLOOR, b.S - 30.3, X((-19.1 + b.Wm) / 2), base + FLOOR, Z((30.3 + b.S) / 2), COL.wing);
  glassBox(kit, [mkFace(X(-19.1), Z(30.3), X(-19.1), Z(b.S), -1, 0), mkFace(X(-19.1), Z(30.3), X(b.Wm), Z(30.3), 0, -1)], [[0, b.S - 30.3], [0, b.Wm + 19.1]], base, 0.47);
  kit.s('metal').box(b.Wm + 19.1, 0.6, b.S - 30.3, X((-19.1 + b.Wm) / 2), base + H_WING, Z((30.3 + b.S) / 2), COL.cap);
  // garden face: entry corner, glass wing, brick joint, glass wing
  const east = mkFace(X(b.E), Z(b.N), X(b.E), Z(b.S), 1, 0);
  entryCorner(kit, east, 0.6, 9.5, base, 23);
  gardenWing(kit, east, 9.5, 37, base, 0.52);
  brickMass(kit, X(b.E - 1.2), X(b.E + 0.7), Z(b.N + 37), Z(b.N + 43.5), base, base + H_WING + 1.6, 'nse');
  gardenWing(kit, east, 43.5, b.S - b.N - 0.1, base, 0.58);
  // south (Terrace Rd) face: glass behind a full-width louver screen over a recessed ground floor
  const south = mkFace(X(-19.1), Z(b.S), X(b.E), Z(b.S), 0, 1);
  const sw = b.E + 19.1;
  curtain(kit, south, 0.1, sw - 0.1, base + FLOOR, base + H_WING, 0.05, 0.64);
  louverScreen(kit, south, 0, sw, base + FLOOR + 0.1, base + H_WING + 0.5, 1.45);
  fbox(kit, 'concrete', south, -0.2, sw + 0.2, base + FLOOR - 0.55, 0.55, -2.4, 1.55, COL.slab);
  curtain(kit, south, 0.4, sw - 0.4, base + 0.05, base + FLOOR - 0.55, -2.4, 0.66, { mid: false });
  // north face toward the gap: brick on the west wing; the link meets it further east
  brickEnd(kit, X(b.Wm), X(LINK.x0), Z(b.N), -1, base, H_WING);
  // the east wing's north end faces the recessed joint: glass
  const nEnd = mkFace(X(LINK.x1), Z(b.N), X(b.E), Z(b.N), 0, -1);
  curtain(kit, nEnd, 0.2, nEnd.len - 0.2, base + 0.1, base + H_WING, 0.05, 0.69);
}

function buildBlockB(c: BlockCtx): void {
  const { kit, ox, oz, base, b } = c;
  const X = (x: number) => ox + x, Z = (z: number) => oz + z;
  const s = (z: number) => z - b.N;
  blockBody(c, 'n');
  const west = mkFace(X(b.Wm), Z(b.N), X(b.Wm), Z(b.S), -1, 0);
  // north-west glass box (Tyler St corner)
  kit.s('plain').box(b.Wm + 23, H_WING - FLOOR, 12.5, X((-23 + b.Wm) / 2), base + FLOOR, Z(b.N + 6.25), COL.wing);
  glassBox(kit, [
    mkFace(X(-23), Z(b.N), X(-23), Z(b.N + 12.5), -1, 0),
    mkFace(X(-23), Z(b.N + 12.5), X(b.Wm), Z(b.N + 12.5), 0, 1),
    mkFace(X(-23), Z(b.N), X(b.Wm), Z(b.N), 0, -1),
  ], [[0, 12.5], [0, b.Wm + 23], [0, b.Wm + 23]], base, 0.33);
  kit.s('metal').box(b.Wm + 23, 0.6, 12.5, X((-23 + b.Wm) / 2), base + H_WING, Z(b.N + 6.25), COL.cap);
  colonnade(kit, west, 0, s(-90.2), base, 0.36);
  // brick stair tower, atrium street front, brick pier at the gap
  brickMass(kit, X(-20.3), X(b.Wm + 0.3), Z(-90.2), Z(-80.8), base, base + H_WING + 1.4, 'nsw');
  atriumStreet(kit, west, s(-80.8), s(-42), base, 17);
  brickMass(kit, X(-19), X(b.Wm + 0.3), Z(-42), Z(b.S), base, base + H_WING + 1.2, 'nws');
  // garden face
  const east = mkFace(X(b.E), Z(b.N), X(b.E), Z(b.S), 1, 0);
  gardenWing(kit, east, 0.1, s(-75), base, 0.41);
  brickMass(kit, X(b.E - 1.2), X(b.E + 0.7), Z(-75), Z(-68.5), base, base + H_WING + 1.6, 'nse');
  gardenWing(kit, east, s(-68.5), s(-47), base, 0.47);
  entryCorner(kit, east, s(-47), s(-38.2), base, 29);
  // the east wing's south end faces the recessed joint: glass
  const sEnd = mkFace(X(LINK.x1), Z(b.S), X(b.E), Z(b.S), 0, 1);
  curtain(kit, sEnd, 0.2, sEnd.len - 0.2, base + 0.1, base + H_WING, 0.05, 0.52);
  // north face on Tyler St: glass on both wings and the atrium, ribbed brick core end
  const north = mkFace(X(b.Wm), Z(b.N), X(b.E), Z(b.N), 0, -1);
  curtain(kit, north, 0.3, b.core[0] - b.Wm - 0.2, base + 0.2, base + H_WING, 0.05, 0.5);
  curtain(kit, north, b.atrium[0] - b.Wm + 0.2, b.E - b.Wm - 0.3, base + 0.2, base + H_WING, 0.05, 0.55);
  roofBlade(kit, north, b.atrium[0] - b.Wm, b.E - b.Wm, base + H_WING + 0.1, 1.6);
  // south face toward the gap: brick
  brickEnd(kit, X(b.Wm), X(LINK.x0), Z(b.S), 1, base, H_WING);
}

/** Brick link between the blocks, the loading dock under a glass bridge, and the recessed brick joint on the garden side. */
function linkAndDock(kit: LandmarkKit, ox: number, oz: number, base: number): void {
  const X = (x: number) => ox + x, Z = (z: number) => oz + z;
  brickMass(kit, X(LINK.x0), X(LINK.x1), Z(LINK.z0), Z(LINK.z1), base, base + H_WING + 1.0, 'we');
  // loading dock: concrete surround, dark opening, roll-up door
  const w = mkFace(X(LINK.x0), Z(LINK.z0), X(LINK.x0), Z(LINK.z1), -1, 0);
  fbox(kit, 'concrete', w, 0.6, w.len - 0.6, base, FLOOR + 0.2, 0, 0.12, COL.slab);
  fbox(kit, 'plain', w, 1.4, w.len - 1.4, base, 2.9, 0.1, 0.16, COL.dock);
  fbox(kit, 'metal', w, 1.4, w.len - 1.4, base + 2.9, 1.3, 0.1, 0.2, COL.door);
  // glass bridge spanning the gap above the dock
  const x0 = 2.6, zc = Z((LINK.z0 + LINK.z1) / 2), dz = LINK.z1 - LINK.z0;
  const bw = mkFace(X(x0), Z(LINK.z0), X(x0), Z(LINK.z1), -1, 0);
  kit.s('concrete').box(LINK.x0 - x0, 0.7, dz, X((x0 + LINK.x0) / 2), base + 2 * FLOOR - 0.6, zc, COL.slab);
  kit.s('plain').box(LINK.x0 - x0 - 0.2, H_WING - 2 * FLOOR - 0.4, dz - 0.4, X((x0 + LINK.x0) / 2), base + 2 * FLOOR, zc, COL.spandrel);
  curtain(kit, bw, 0, bw.len, base + 2 * FLOOR + 0.1, base + H_WING - 0.4, 0.0, 0.45);
  kit.s('metal').box(LINK.x0 - x0 + 0.2, 0.35, dz, X((x0 + LINK.x0) / 2), base + H_WING - 0.4, zc, COL.cap);
}

// ---------------------------------------------------------------------------
// Building C
// ---------------------------------------------------------------------------

/** Inset a simple polygon by d, or by d(edge) per edge (mitred corners). */
function insetPoly(poly: Poly, d: number | ((e: Edge) => number)): Poly {
  const edges = polyEdges(poly);
  const dd = (e: Edge) => (typeof d === 'number' ? d : d(e));
  const out: Poly = [];
  for (let i = 0; i < edges.length; i++) {
    const e1 = edges[(i - 1 + edges.length) % edges.length], e2 = edges[i];
    const d1 = dd(e1), d2 = dd(e2);
    const p1x = e1.ax - e1.nx * d1, p1z = e1.az - e1.nz * d1, p2x = e2.ax - e2.nx * d2, p2z = e2.az - e2.nz * d2;
    const den = e1.ux * e2.uz - e1.uz * e2.ux;
    if (Math.abs(den) < 1e-3) { out.push([p2x, p2z]); continue; }
    const t = ((p2x - p1x) * e2.uz - (p2z - p1z) * e2.ux) / den;
    out.push([p1x + e1.ux * t, p1z + e1.uz * t]);
  }
  return out;
}

interface Bay { edge: number; c0: number; c1: number; f0: number; f1: number }
/** Tall glazed bays in the copper skin: edge index, panel columns c0..c1, floors f0..f1 (0 = first lifted floor). */
const C_BAYS: Bay[] = [
  { edge: 6, c0: 12, c1: 16, f0: 1, f1: 3 },
  { edge: 6, c0: 24, c1: 25, f0: 0, f1: 3 },
  { edge: 4, c0: 18, c1: 19, f0: 0, f1: 3 },
  { edge: 3, c0: 7, c1: 10, f0: 0, f1: 2 },
  { edge: 7, c0: 6, c1: 10, f0: 0, f1: 3 },
  { edge: 0, c0: 3, c1: 7, f0: 1, f1: 2 },
  { edge: 2, c0: 9, c1: 12, f0: 1, f1: 3 },
  { edge: 5, c0: 5, c1: 7, f0: 0, f1: 2 },
];

function buildC(kit: LandmarkKit, poly: Poly, base: number, heightAt: (x: number, z: number) => number): void {
  const yL = base + C_LIFT, yT = base + C_TOP;
  // dark inner skin (shows in the panel joints), light soffit under the lifted floors, membrane roof
  kit.s('plain').geometry(prismGeometry(poly, yL, yT), 0, 0, 0, COL.cuBody);
  kit.s('plain').geometry(prismGeometry(poly, yL - 0.25, yL), 0, 0, 0, COL.cSoffit);
  kit.s('plain').geometry(prismGeometry(insetPoly(poly, 0.7), yT, yT + 0.08), 0, 0, 0, COL.roof);
  // recessed all-glass ground storey, set deep behind the columns on the plaza (south) side
  const inner = insetPoly(poly, (e) => (e.nz > 0.4 ? 6.5 : 3.2));
  kit.glassGeom(prismGeometry(inner, base, yL - 0.25), 0, 0, 0, 0.62);
  for (const e of polyEdges(inner)) {
    const f = fromEdge(e);
    for (const s of paneLines(f, 0.3, f.len - 0.3, 2)) fbox(kit, 'metal', f, s - 0.06, s + 0.06, base, C_LIFT - 0.25, 0, 0.12, COL.cFin);
    fbox(kit, 'metal', f, 0, f.len, base + 2.95, 0.1, 0, 0.08, COL.cFin);
  }
  const r = rng(73);
  const tone = () => COL.cu[Math.floor(r() * COL.cu.length)];
  polyEdges(poly).forEach((e, ei) => {
    const f = fromEdge(e);
    const n = Math.max(1, Math.round(f.len / 1.6));
    const cw = f.len / n;
    const bays = C_BAYS.filter((b) => b.edge === ei);
    const inBay = (c: number, fl: number) => bays.some((b) => c >= b.c0 && c <= b.c1 && fl >= b.f0 && fl <= b.f1);
    for (let fl = 0; fl < 4; fl++) {
      const y0 = yL + fl * C_FLOOR;
      let lastSlot = -9;
      for (let c = 0; c < n; c++) {
        const s0 = c * cw + 0.03, s1 = (c + 1) * cw - 0.03;
        if (inBay(c, fl)) continue;
        const slot = c > 0 && c < n - 1 && c - lastSlot > 1 && !inBay(c - 1, fl) && !inBay(c + 1, fl) && r() < 0.28;
        if (slot) {
          // narrow vertical slot window cut through the copper
          lastSlot = c;
          const sw = 0.68, sc = (s0 + s1) / 2, sy0 = y0 + 0.9, sh = 3.5, t = tone();
          fbox(kit, 'metal', f, s0, sc - sw / 2, y0, C_FLOOR - 0.04, 0.08, 0.16, t);
          fbox(kit, 'metal', f, sc + sw / 2, s1, y0, C_FLOOR - 0.04, 0.08, 0.16, t);
          fbox(kit, 'metal', f, sc - sw / 2, sc + sw / 2, y0, sy0 - y0, 0.08, 0.16, t);
          fbox(kit, 'metal', f, sc - sw / 2, sc + sw / 2, sy0 + sh, y0 + C_FLOOR - 0.04 - sy0 - sh, 0.08, 0.16, t);
          fglass(kit, f, sc - sw / 2, sc + sw / 2, sy0, sh, -0.1, 0.0, r());
          fbox(kit, 'plain', f, sc - sw / 2 - 0.06, sc + sw / 2 + 0.06, sy0 - 0.08, 0.1, -0.05, 0.2, COL.cuFrame);
          continue;
        }
        // three panels per storey in four copper tones, a little depth jitter for the perforated skin
        for (let k = 0; k < 3; k++) {
          const dj = r() * 0.03;
          fbox(kit, 'metal', f, s0, s1, y0 + k * (C_FLOOR / 3), C_FLOOR / 3 - 0.05, 0.08 + dj, 0.15 + dj, tone());
        }
      }
    }
    // parapet band panels, top and bottom trims
    for (let c = 0; c < n; c++) fbox(kit, 'metal', f, c * cw + 0.03, (c + 1) * cw - 0.03, yL + 4 * C_FLOOR, C_TOP - C_LIFT - 4 * C_FLOOR, 0.08, 0.16, tone());
    fbox(kit, 'metal', f, -0.1, f.len + 0.1, yT - 0.05, 0.12, -0.1, 0.22, COL.cuFrame);
    fbox(kit, 'metal', f, -0.1, f.len + 0.1, yL - 0.35, 0.35, -0.2, 0.2, COL.cuFrame);
    // glazed bays: recessed glass, white fins, copper reveals
    for (const b of bays) {
      const s0 = b.c0 * cw, s1 = (b.c1 + 1) * cw, y0 = yL + b.f0 * C_FLOOR, y1 = yL + (b.f1 + 1) * C_FLOOR;
      fglass(kit, f, s0, s1, y0, y1 - y0, -0.35, -0.15, r());
      const nf = Math.max(1, Math.round((s1 - s0) / 0.8));
      for (let i = 0; i <= nf; i++) {
        const s = s0 + (i * (s1 - s0)) / nf;
        fbox(kit, 'metal', f, s - 0.05, s + 0.05, y0, y1 - y0, -0.15, 0.35, COL.cFin);
      }
      for (let fl = b.f0; fl <= b.f1 + 1; fl++) fbox(kit, 'metal', f, s0, s1, yL + fl * C_FLOOR - 0.12, 0.24, -0.15, 0.2, fl === b.f0 || fl === b.f1 + 1 ? COL.cuFrame : COL.cFin);
      fbox(kit, 'plain', f, s0 - 0.12, s0, y0, y1 - y0, -0.35, 0.2, COL.cuFrame);
      fbox(kit, 'plain', f, s1, s1 + 0.12, y0, y1 - y0, -0.35, 0.2, COL.cuFrame);
    }
    if (f.len > 9) {
      // white round columns under the overhang; on the plaza (south) faces some are raked
      const nc = Math.max(1, Math.round(f.len / 9.5));
      const plaza = f.nz > 0.4;
      for (let i = 0; i < nc; i++) {
        const s = ((i + 0.5) * f.len) / nc;
        const [x, z] = at(f, s, -1.3);
        const yb = heightAt(x, z) - 0.1, h = yL - 0.25 - yb;
        const lean = plaza && i % 3 === 1 ? (i % 2 ? 0.27 : -0.27) : 0;
        if (lean === 0) {
          kit.s('plain').cylinder(0.36, 0.36, h, x, yb + h / 2, z, COL.cColumn, { segments: 12 });
        } else {
          // tilt about the face normal (local z), then turn into the face's direction
          const L = h / Math.cos(lean);
          const [mx, mz] = at(f, s - Math.tan(lean) * h * 0.5, -1.3);
          kit.s('plain').cylinder(0.36, 0.36, L, mx, yb + h / 2, mz, COL.cColumn, { segments: 12, rotZ: lean, rotY: f.rotY });
        }
      }
      // linear downlights in the soffit
      for (const d of plaza ? [-1.9, -4.4] : [-1.9]) {
        const [lx, lz] = at(f, f.len / 2, d);
        kit.glow(f.len - 3, 0.05, 0.22, lx, yL - 0.3, lz, COL.light, { rotY: f.rotY });
      }
    }
  });
}

/** Plaza under C's south faces: pavers, a planter wall at its edge, bistro tables. */
function cPlaza(kit: LandmarkKit, poly: Poly, heightAt: (x: number, z: number) => number): void {
  for (const e of polyEdges(poly)) {
    if (e.nz < 0.4 || e.len < 8) continue;
    const f = fromEdge(e);
    const [x, z] = at(f, f.len / 2, 2.5);
    const y = groundUnder(heightAt, x, z, f.len, 11) - 0.05;
    fbox(kit, 'pavers', f, -1, f.len + 1, y, 0.2, -3.4, 8.5, COL.pavers);
    const r = rng(Math.round(e.len * 10));
    for (let i = 0; i < Math.floor(f.len / 9); i++) {
      const s = 4 + r() * (f.len - 8), d = 1.5 + r() * 5;
      const [tx, tz] = at(f, s, d);
      kit.s('metal').cylinder(0.42, 0.42, 0.04, tx, y + 0.95, tz, COL.table, { segments: 10 });
      kit.s('metal').cylinder(0.04, 0.04, 0.75, tx, y + 0.57, tz, COL.table, { segments: 6 });
      for (const a of [0.4, 2.5, 4.4]) kit.s('metal').box(0.42, 0.85, 0.42, tx + Math.cos(a + s) * 0.75, y + 0.2, tz + Math.sin(a + s) * 0.75, COL.table);
    }
    // cast-in-place planter wall at the plaza edge
    fbox(kit, 'concrete', f, 1, f.len * 0.45, y, 0.75, 8.5, 9.0, COL.concreteWall);
  }
}

/** Mechanical yard on C's east roof, screened in copper fins, with exhaust stacks. */
function cRoofPlant(kit: LandmarkKit, ox: number, oz: number, top: number): void {
  const x0 = ox + 121, x1 = ox + 149, z0 = oz - 113.5, z1 = oz - 92;
  const h = 4.2;
  for (let x = x0; x <= x1 + 0.01; x += 0.9) {
    kit.s('metal').box(0.1, h, 0.5, x, top, z0, COL.cu[1]);
    kit.s('metal').box(0.1, h, 0.5, x, top, z1, COL.cu[1]);
  }
  for (let z = z0; z <= z1 + 0.01; z += 0.9) {
    kit.s('metal').box(0.5, h, 0.1, x0, top, z, COL.cu[1]);
    kit.s('metal').box(0.5, h, 0.1, x1, top, z, COL.cu[1]);
  }
  kit.s('plain').box(x1 - x0, h - 0.4, z1 - z0, (x0 + x1) / 2, top, (z0 + z1) / 2, COL.cuBody);
  kit.s('metal').box(x1 - x0 + 0.3, 0.2, 0.6, (x0 + x1) / 2, top + h, z0, COL.cuFrame);
  kit.s('metal').box(x1 - x0 + 0.3, 0.2, 0.6, (x0 + x1) / 2, top + h, z1, COL.cuFrame);
  for (const dx of [5, 10, 15]) kit.s('metal').cylinder(0.45, 0.45, 3.2, x0 + dx, top + h + 1.4, (z0 + z1) / 2, '#B9BCBE', { segments: 10 });
}

// ---------------------------------------------------------------------------
// Garden: Turrell "Air Apparent" skyspace
// ---------------------------------------------------------------------------

function skyspace(kit: LandmarkKit, ox: number, oz: number, heightAt: (x: number, z: number) => number): void {
  const cx = ox + SKY.dx, cz = oz + SKY.dz, yaw = SKY.yaw;
  const P = (dx: number, dz: number) => place(cx, cz, yaw, dx, dz);
  const g = groundUnder(heightAt, cx, cz, SKY.frame, SKY.frame);
  const half = SKY.frame / 2, H = SKY.frameH;
  // decomposed-granite court
  kit.s('granite').box(SKY.frame + 2, 0.25, SKY.frame + 2, cx, g - 0.12, cz, COL.dg, { rotY: yaw });
  // column-and-beam frame
  for (const [a, b] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]) {
    const [x, z] = P(a * half, b * half);
    kit.s('plain').cylinder(0.2, 0.24, H, x, g + H / 2, z, COL.frameWhite, { segments: 10 });
  }
  for (const s of [-1, 1]) {
    const [x1, z1] = P(0, s * half), [x2, z2] = P(s * half, 0);
    kit.s('metal').box(SKY.frame, 0.45, 0.3, x1, g + H, z1, COL.frameWhite, { rotY: yaw });
    kit.s('metal').box(0.3, 0.45, SKY.frame, x2, g + H, z2, COL.frameWhite, { rotY: yaw });
  }
  // cross beams over the centre, hangers down to the plate, diagonal braces from the corners
  kit.s('metal').box(SKY.frame, 0.4, 0.26, cx, g + H + 0.02, cz, COL.frameWhite, { rotY: yaw });
  kit.s('metal').box(0.26, 0.4, SKY.frame, cx, g + H + 0.02, cz, COL.frameWhite, { rotY: yaw });
  const pt = SKY.plate / 2, oc = SKY.oculus / 2;
  for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const [x, z] = P(a * (oc + 2.2), b * (oc + 2.2));
    kit.s('metal').box(0.06, H - SKY.plateY, 0.06, x, g + SKY.plateY, z, '#9A9C9C', { rotY: yaw });
  }
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const [x0, z0] = P(a * half, b * half), [x1, z1] = P(a * pt * 0.9, b * pt * 0.9);
    kit.s('metal').segment({ x: x0, y: g + H - 3.2, z: z0 }, { x: x1, y: g + H - 0.1, z: z1 }, 0.16, 0.16, COL.frameWhite);
  }
  // the steel plate with its square oculus; its underside is lit at night
  const yP = g + SKY.plateY;
  const strip = (dx: number, dz: number, w: number, d: number) => {
    const [x, z] = P(dx, dz);
    kit.s('plain').box(w, 0.12, d, x, yP, z, COL.steel, { rotY: yaw });
    kit.glow(w - 0.05, 0.02, d - 0.05, x, yP - 0.03, z, COL.plateGlow, { rotY: yaw });
  };
  strip(0, -(pt + oc) / 2, SKY.plate, pt - oc);
  strip(0, (pt + oc) / 2, SKY.plate, pt - oc);
  strip(-(pt + oc) / 2, 0, pt - oc, SKY.oculus);
  strip((pt + oc) / 2, 0, pt - oc, SKY.oculus);
  // folded stainless pavilion under the plate
  const ph = 3.3, pw = 10.4, np = 12;
  for (let side = 0; side < 4; side++) {
    const ang = (side * Math.PI) / 2;
    for (let i = 0; i < np; i++) {
      const t = -pw / 2 + ((i + 0.5) * pw) / np;
      const [x, z] = P(Math.cos(ang) * t - Math.sin(ang) * (pw / 2), Math.sin(ang) * t + Math.cos(ang) * (pw / 2));
      kit.s('metal').box(pw / np + 0.05, ph, 0.12, x, g, z, i % 2 ? COL.stainless : COL.stainless2, { rotY: yaw - ang + (i % 2 ? 0.22 : -0.22) });
    }
  }
  kit.s('metal').box(pw + 0.5, 0.25, pw + 0.5, cx, g + ph, cz, '#C6C9CB', { rotY: yaw });
  kit.s('plain').box(pw - 0.4, ph - 0.2, pw - 0.4, cx, g, cz, '#3E4245', { rotY: yaw });
}

/** Low desert trees: palo verde (green bark, airy yellow-green crown) and mesquite (dark bark, darker crown). */
function gardenTrees(kit: LandmarkKit, ox: number, oz: number, heightAt: (x: number, z: number) => number): void {
  const r = rng(311);
  // a 20-face blob with normals pointing out from its centre, so crowns shade softly instead of faceting
  const blob = new THREE.IcosahedronGeometry(1, 0);
  const pos = blob.attributes.position, nor = blob.attributes.normal;
  for (let k = 0; k < pos.count; k++) {
    const v = new THREE.Vector3(pos.getX(k), pos.getY(k) * 1.6 + 0.4, pos.getZ(k)).normalize();
    nor.setXYZ(k, v.x, v.y, v.z);
  }
  GARDEN_TREES.forEach(([dx, dz], i) => {
    const x = ox + dx, z = oz + dz, y = heightAt(x, z) - 0.1;
    const pv = i % 3 !== 2;
    const s = 0.85 + r() * 0.45;
    const bark = pv ? '#7F9650' : '#4D3D30';
    const leaf = pv ? ['#8E9F52', '#7D8F47', '#9AAA5E'] : ['#5D6B3A', '#536234', '#687743'];
    const th = 1.1 * s;
    kit.s('plain').cylinder(0.11 * s, 0.17 * s, th, x, y + th / 2, z, bark, { segments: 5 });
    // three splayed limbs, a crown of small soft clusters spread wide and low
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + r();
      const lx = Math.cos(a), lz = Math.sin(a);
      kit.s('plain').cylinder(0.05 * s, 0.09 * s, 2.4 * s, x + lx * 0.6 * s, y + th + 0.9 * s, z + lz * 0.6 * s, bark, { segments: 4, rotZ: -lx * 0.55, rotX: lz * 0.55 });
    }
    for (let k = 0; k < 6; k++) {
      const a = r() * Math.PI * 2, d = k === 0 ? 0 : (1.0 + r() * 1.3) * s;
      const cs = (0.9 + r() * 0.5) * s;
      kit.s('plain').geometry(blob, x + Math.cos(a) * d, y + th + 2.0 * s + r() * 0.6 - d * 0.15, z + Math.sin(a) * d, leaf[k % 3], { scale: [cs * 1.35, cs * 0.6, cs * 1.35], rotY: r() * 3 });
    }
  });
  blob.dispose();
}

// ---------------------------------------------------------------------------

export function buildBiodesign({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const kit = new LandmarkKit();
  const ox = lm.x, oz = lm.z;
  const rect = (x0: number, x1: number, z0: number, z1: number): Poly => [[ox + x0, oz + z0], [ox + x1, oz + z0], [ox + x1, oz + z1], [ox + x0, oz + z1]];
  const fpA = rect(-19.1, BLOCK_A.E, BLOCK_A.N, BLOCK_A.S);
  const fpB = rect(-23, BLOCK_B.E, BLOCK_B.N, BLOCK_B.S);
  const fpL = rect(LINK.x0, LINK.x1, LINK.z0, LINK.z1);
  // A, B and the link share one ground line so the bridge and link meet them cleanly
  const baseAB = Math.min(groundRange(heightAt, fpA).min, groundRange(heightAt, fpB).min) - 0.15;
  buildBlockA({ kit, ox, oz, base: baseAB, b: BLOCK_A, seed: 5 });
  buildBlockB({ kit, ox, oz, base: baseAB, b: BLOCK_B, seed: 9 });
  linkAndDock(kit, ox, oz, baseAB);

  const cPoly: Poly = C_POLY.map(([x, z]) => [ox + x, oz + z]);
  const baseC = groundRange(heightAt, cPoly).min - 0.15;
  buildC(kit, cPoly, baseC, heightAt);
  cPlaza(kit, cPoly, heightAt);
  cRoofPlant(kit, ox, oz, baseC + C_TOP);
  skyspace(kit, ox, oz, heightAt);
  gardenTrees(kit, ox, oz, heightAt);
  return { id: lm.id, group: kit.build('biodesign'), footprints: [fpA, fpB, fpL, cPoly] };
}
