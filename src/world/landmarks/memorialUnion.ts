import * as THREE from 'three';
import { LANDMARK_SHAPES } from '../../config/landmarks';
import { circlePoly, rectPoly, type Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, polyBuilding, type LandmarkBuild, type LandmarkContext } from './common';
import { addText } from './letters';

/**
 * Memorial Union (1955; additions 1972 and 1984; renovated about 2008 by Studio Ma).
 *
 * Modelled from photographs (davidpinter's 2012 and 2014 panoramio set on Wikimedia Commons, "Arizona State
 * University ... panoramio (60), (62), (66), (101), (106), (124).jpg", CC BY 3.0) and
 * https://eoss.asu.edu/student-services/facilities/memorial-union:
 *  - low tan/buff brick volumes, two storeys over the plaza, mostly blank walls with small square windows;
 *  - over the north entry, a deep upper brick box cantilevered on round tan-brick columns, a cream concrete
 *    band along its underside, raised "MEMORIAL UNION" letters and a row of small square windows above them;
 *  - on the north-east, a dark green fascia beam on round green columns forming a storefront arcade, with the
 *    second-floor terrace above it under a steel frame of scalloped tan fabric shades, and a pale sea-green
 *    panelled wall with a cream band behind the terrace;
 *  - a sunken west patio with maroon umbrellas, white mast shade sails and stainless rails;
 *  - the North Plaza (stage, lighted shade canopies, seating) and a cast concrete "MEMORIAL UNION" sign wall.
 * Footprint: OpenStreetMap (LANDMARK_SHAPES.memorialUnion). The north entry box fills the OSM notch at
 * x -19.3..0.9, the terrace the setback at x 20.6..47.8. Colours are sampled from the photographs.
 */
const COL = {
  BRICK: '#BF9C80',
  BRICK_SHADE: '#A88870',
  CREAM: '#E6DED0',
  GREEN: '#3F6B55',
  SEAFOAM: '#8FB0A2',
  FABRIC: '#D8C49A',
  STEEL: '#CFCFCB',
  UMBRELLA: '#8C1D40',
  PAVING: '#BDB8AE',
  LETTERS: '#F4F2EC',
  SAIL: '#F2F2EE',
  DARK: '#3A3D40',
  ROOF: '#A39C92',
} as const;

export function buildMemorialUnion({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.memorialUnion;
  const ox = lm.x, oz = lm.z;
  const X = (x: number) => ox + x, Z = (z: number) => oz + z;
  const kit = new LandmarkKit();
  const brick = kit.s('brick'), precast = kit.s('concrete'), metal = kit.s('plain'), fabric = kit.s('stucco'), paving = kit.s('pavers');
  const poly = offsetPoly(S.footprint, ox, oz);
  const g = groundRange(heightAt, poly);
  const base = g.min - 0.1;
  const B = (y: number) => base + y;
  const H = 12.4, yF2 = 5.6;

  // --- Main brick mass: storefront at plaza level, small punched windows upstairs ------------------------
  polyBuilding(kit, poly, base, H, {
    wall: 'brick', wallColor: COL.BRICK, roofColor: COL.ROOF, floorH: yF2, glazing: 'punched', winH: 1.15, winW: 1.3, bayW: 3.6,
    groundGlass: true,
    bands: { surface: 'concrete', color: COL.CREAM, h: 0.45 },
    parapet: { surface: 'concrete', color: COL.CREAM, h: 0.5 },
    seed: 21,
  });
  metal.box(14, 2.4, 9, X(10), B(H), Z(12), COL.STEEL); // rooftop mechanical screens
  metal.box(9, 2.0, 7, X(-14), B(H), Z(20), COL.STEEL);

  // --- North entry: cantilevered upper box on round brick columns ----------------------------------------
  const ex0 = -19.3, ex1 = 0.85, eBack = -37.3, eFront = -44.1;
  const eW = ex1 - ex0, eD = eBack - eFront, ecx = (ex0 + ex1) / 2, ecz = (eBack + eFront) / 2;
  const yBox = 6.0, yTop = H + 0.6;
  brick.box(eW + 0.4, yTop - yBox, eD, X(ecx), B(yBox), Z(ecz), COL.BRICK);
  precast.box(eW + 0.7, 0.85, eD + 0.3, X(ecx), B(yBox - 0.1), Z(ecz - 0.15), COL.CREAM); // band along the underside
  precast.box(eW + 0.7, 0.4, eD + 0.3, X(ecx), B(yTop), Z(ecz - 0.15), COL.CREAM); // coping
  for (let x = ex0 + 1.5; x < ex1 - 1; x += 3.1) precast.box(0.4, 0.55, eD - 0.4, X(x), B(yBox - 0.6), Z(ecz), COL.CREAM); // soffit beams
  // raised letters just above the band, and the row of small square windows near the top
  addText('MEMORIAL UNION', { x: X(ecx), y: B(yBox + 1.05), z: Z(eFront), nx: 0, nz: -1, h: 1.1, stroke: 0.17, depth: 0.14 },
    (geo, m) => kit.s('glow').add(geo, m, COL.LETTERS, 'glow')); // lit letters: white by day, glowing at night
  for (let i = 0; i < 9; i++) {
    const wx = ex0 + 1.4 + (i * (eW - 2.8)) / 8;
    kit.glass(1.15, 1.0, 0.12, X(wx), B(yTop - 2.6), Z(eFront - 0.02), (i * 0.37) % 1, { rotY: 0 });
    precast.box(1.35, 0.12, 0.3, X(wx), B(yTop - 2.72), Z(eFront - 0.08), COL.CREAM);
  }
  for (const s of [-1, 1]) {
    // window slots on the box ends
    const sx = s < 0 ? ex0 - 0.2 : ex1 + 0.2;
    for (const t of [0.3, 0.7]) kit.glass(0.12, 1.0, 1.15, X(sx), B(yTop - 2.6), Z(eFront + t * eD), 0.4);
  }
  for (const cx of [-18.4, -12.0, -5.5, 0.0]) {
    brick.cylinder(0.48, 0.48, yBox - 0.1, X(cx), B((yBox - 0.1) / 2), Z(eFront + 0.9), COL.BRICK, { segments: 14 });
    precast.cylinder(0.56, 0.5, 0.45, X(cx), B(yBox - 0.35), Z(eFront + 0.9), COL.CREAM, { segments: 14 });
    precast.cylinder(0.56, 0.56, 0.3, X(cx), B(0.15), Z(eFront + 0.9), COL.CREAM, { segments: 14 });
  }
  // glass entry doors and a grid of grouped windows on the wall under the box (as in the photographs)
  kit.glass(8, 3.4, 0.2, X(ecx), B(0.2), Z(eBack - 0.08), 0.8);
  for (const gx of [ecx - 7, ecx + 7]) {
    kit.glass(2.6, 2.4, 0.12, X(gx), B(yF2 + 0.3), Z(eBack - 0.04), 0.5);
    precast.box(0.3, 3.2, 0.2, X(gx), B(yF2), Z(eBack - 0.1), COL.CREAM);
    precast.box(3.2, 0.3, 0.2, X(gx), B(yF2 + 1.35), Z(eBack - 0.1), COL.CREAM);
  }

  // --- North-east: green arcade with the fabric-shaded terrace on top --------------------------------
  const tx0 = 20.6, tx1 = 47.8, tBack = -37.8, tFront = -43.9;
  const tW = tx1 - tx0, tD = tBack - tFront, tcx = (tx0 + tx1) / 2, tcz = (tBack + tFront) / 2;
  const yDeck = 5.2;
  precast.box(tW, 0.35, tD, X(tcx), B(yDeck - 0.35), Z(tcz), COL.CREAM); // deck slab
  metal.box(tW + 0.3, 1.05, 0.5, X(tcx), B(yDeck - 0.75), Z(tFront + 0.2), COL.GREEN); // green fascia beam
  metal.box(0.5, 1.05, tD, X(tx1 + 0.05), B(yDeck - 0.75), Z(tcz), COL.GREEN);
  const bays = 4, bay = tW / bays;
  for (let i = 0; i <= bays; i++) {
    const cx = tx0 + 0.6 + i * ((tW - 1.2) / bays);
    metal.cylinder(0.32, 0.32, yDeck - 0.75, X(cx), B((yDeck - 0.75) / 2), Z(tFront + 0.7), COL.GREEN, { segments: 12 });
  }
  // glass guard with a stainless top rail
  kit.glass(tW - 0.2, 1.05, 0.06, X(tcx), B(yDeck), Z(tFront + 0.1), 0.0);
  metal.box(tW, 0.06, 0.08, X(tcx), B(yDeck + 1.08), Z(tFront + 0.1), COL.STEEL);
  // steel frame and scalloped fabric shades
  const yShade = yDeck + 3.4;
  for (let i = 0; i <= bays; i++) {
    const cx = tx0 + 0.3 + i * ((tW - 0.6) / bays);
    metal.cylinder(0.12, 0.12, yShade - yDeck, X(cx), B((yDeck + yShade) / 2), Z(tFront + 0.35), COL.STEEL, { segments: 8 });
    metal.box(0.16, 0.2, tD, X(cx), B(yShade), Z(tcz), COL.STEEL);
  }
  metal.box(tW, 0.2, 0.16, X(tcx), B(yShade), Z(tFront + 0.35), COL.STEEL);
  const pleats = 5, pd = (tD - 0.5) / pleats;
  for (let i = 0; i < bays; i++) {
    const bx = tx0 + 0.3 + (i + 0.5) * ((tW - 0.6) / bays);
    for (let k = 0; k < pleats; k++) {
      // each pleat sags between cables: two tilted strips meeting low in the middle
      const z0p = tFront + 0.35 + k * pd;
      fabric.box(bay - 0.4, 0.05, pd / 2 + 0.05, X(bx), B(yShade - 0.05), Z(z0p + pd / 4), COL.FABRIC, { rotX: 0.42 });
      fabric.box(bay - 0.4, 0.05, pd / 2 + 0.05, X(bx), B(yShade - 0.05 - (pd / 4) * 0.9), Z(z0p + (3 * pd) / 4), COL.FABRIC, { rotX: -0.42 });
    }
  }
  // the wall behind the terrace: sea-green panels with a cream band on the west half, taller brick on the east
  metal.box(13.2, H - yDeck - 1.0, 0.2, X(27.2), B(yDeck), Z(tBack - 0.1), COL.SEAFOAM);
  for (let x = 21.2; x < 33.8; x += 1.6) metal.box(0.04, H - yDeck - 1.0, 0.24, X(x), B(yDeck), Z(tBack - 0.12), '#7FA092');
  precast.box(13.4, 1.0, 0.3, X(27.2), B(H - 1.0), Z(tBack - 0.15), COL.CREAM);
  brick.box(14.0, 2.4, 12, X(40.8), B(H), Z(tBack + 6), COL.BRICK);
  precast.box(14.3, 0.35, 12.3, X(40.8), B(H + 2.4), Z(tBack + 6), COL.CREAM);
  for (const [a, b] of [[34.2, 47.6]]) kit.glass(b - a - 1.0, 3.0, 0.12, X((a + b) / 2), B(yDeck + 0.3), Z(tBack - 0.06), 0.6);
  for (let i = 0; i < 2; i++) metal.box(0.5, 0.3, 0.3, X(24 + i * 18), B(yF2 - 1.2), Z(tFront + 0.5), '#F3E6CC'); // arcade lights
  kit.glow(tW - 2, 0.05, 0.4, X(tcx), B(yDeck - 0.8), Z(tFront + 1.6), '#F3E6CC');

  // --- Sunken west patio (OSM notch x -33.6..-20.4, z -23.2..-3.5) ---------------------------------------
  const px0 = -33.6, px1 = -20.4, pz0 = -23.2, pz1 = -3.5;
  const pcx = (px0 + px1) / 2, pcz = (pz0 + pz1) / 2;
  const py = heightAt(X(pcx), Z(pcz));
  paving.box(px1 - px0, 0.15, pz1 - pz0, X(pcx), py - 0.05, Z(pcz), COL.PAVING);
  brick.box(0.4, 1.0, pz1 - pz0, X(px0 + 0.2), py, Z(pcz), COL.BRICK_SHADE); // knee wall on the open side
  metal.box(0.06, 0.06, pz1 - pz0, X(px0 + 0.2), py + 1.05, Z(pcz), COL.STEEL);
  for (const [ux, uz] of [[-30.8, -19.5], [-26.5, -19.5], [-30.8, -14.5], [-26.5, -14.5], [-30.8, -9.5], [-26.5, -9.5]]) {
    metal.cylinder(0.04, 0.04, 2.5, X(ux), py + 1.25, Z(uz), COL.STEEL, { segments: 6 });
    fabric.cylinder(0.08, 1.35, 0.55, X(ux), py + 2.45, Z(uz), COL.UMBRELLA, { segments: 8 });
    metal.cylinder(0.45, 0.45, 0.05, X(ux), py + 0.74, Z(uz), COL.STEEL, { segments: 10 });
  }
  // white mast shade sail over the patio
  for (const [mx, mz] of [[-23, -21.5], [-23, -5.5]]) metal.cylinder(0.12, 0.14, 6.5, X(mx), py + 3.25, Z(mz), COL.SAIL, { segments: 8 });
  fabric.geometry(sailGeometry([[-23, 5.6, -21.5], [-23, 5.6, -5.5], [-32.5, 3.6, -13.5]]), X(0), py, Z(0), COL.SAIL);

  // --- North Plaza: stage, lighted shade canopies, seating, and the cast concrete sign wall -----------------
  const qz = oz - 60, qx = ox + 6;
  const qy = heightAt(qx, qz);
  paving.box(76, 0.18, 30, qx, qy - 0.02, qz, COL.PAVING);
  precast.box(14, 0.9, 7, qx - 26, qy, qz - 6, COL.CREAM); // stage
  metal.box(15, 0.25, 8, qx - 26, qy + 5.4, qz - 6, COL.DARK);
  for (const [dx, dz] of [[-6.8, -3.6], [6.8, -3.6], [-6.8, 3.6], [6.8, 3.6]]) metal.cylinder(0.12, 0.12, 4.5, qx - 26 + dx, qy + 3.15, qz - 6 + dz, COL.DARK, { segments: 8 });
  for (let i = 0; i < 4; i++) {
    const sx = qx - 6 + i * 13, sz = qz + (i % 2 ? 3 : -3);
    fabric.box(11, 0.12, 8, sx, qy + 5.2, sz, COL.SAIL, { rotZ: (i % 2 ? 1 : -1) * 0.12, rotX: 0.08 });
    for (const [dx, dz] of [[-4.8, -3.4], [4.8, 3.4]]) metal.cylinder(0.14, 0.16, 5.6, sx + dx, qy + 2.8, sz + dz, COL.STEEL, { segments: 8 });
    kit.glow(9, 0.06, 0.2, sx, qy + 5.0, sz, '#F3E6CC');
    for (const dx of [-2.5, 2.5]) {
      metal.cylinder(0.6, 0.6, 0.08, sx + dx, qy + 0.75, sz, COL.DARK, { segments: 12 });
      metal.cylinder(0.06, 0.06, 0.75, sx + dx, qy + 0.37, sz, COL.DARK, { segments: 6 });
      precast.box(1.8, 0.45, 0.45, sx + dx, qy, sz + 1.2, COL.CREAM);
    }
  }
  const wx = ox - 8, wz = oz - 50.5, wy = heightAt(wx, wz);
  precast.box(9.5, 2.0, 0.7, wx, wy, wz, COL.CREAM);
  addText('MEMORIAL UNION', { x: wx, y: wy + 0.75, z: wz - 0.35, nx: 0, nz: -1, h: 0.55, stroke: 0.09, depth: 0.04 },
    (geo, m) => kit.s('plain').add(geo, m, COL.DARK));

  const fps: Poly[] = [
    poly,
    rectPoly(qx - 26, qz - 6, 14, 7),
    rectPoly(wx, wz, 9.5, 0.7),
    ...[-18.4, -12.0, -5.5, 0.0].map((cx) => circlePoly(X(cx), Z(eFront + 0.9), 0.5, 8)),
    ...Array.from({ length: bays + 1 }, (_, i) => circlePoly(X(tx0 + 0.6 + i * ((tW - 1.2) / bays)), Z(tFront + 0.7), 0.35, 8)),
  ];
  // a row of palms west of the sunken patio, in the ground strip beyond the footway that runs past its knee wall
  // (planted by the vegetation module, so they are real palms and not posts)
  const palms = [-21.5, -15.5, -9.5, -3.5].map((pz) => ({ x: X(px0 - 7.0), z: Z(pz) }));
  return { id: lm.id, group: kit.build('memorialUnion'), footprints: fps, palms };
}

/** A single-sided-looking sail: one triangle, doubled so it shows from both sides. Points in local metres. */
function sailGeometry(p: readonly (readonly [number, number, number])[]): THREE.BufferGeometry {
  const [a, b, c] = p;
  const pos = new Float32Array([...a, ...b, ...c, ...a, ...c, ...b]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
