import * as THREE from 'three';
import { LANDMARK_SHAPES } from '../../config/landmarks';
import { circlePoly, rectPoly, type Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, prismGeometry, ringGeometry, type LandmarkBuild, type LandmarkContext } from './common';
import { addText } from './letters';

/**
 * Charles Trumbull Hayden Library (1966, Weaver & Drover; 2020 reinvention by Ayers Saint Gross) and Hayden Lawn.
 *
 * Modelled from photographs (Wikimedia Commons: "2021 Arizona State University, Tempe Campus, Hayden Library.jpg"
 * and "... Hayden Library entrance 1.jpg" and "... Beacon of Knowledge, Hayden Lawn.jpg", Beyond My Ken, CC BY-SA 4.0;
 * "Hayden Library - Arizona State University - Tempe, AZ - DSC05959.JPG", Daderot, CC0; "Hayden Library-2.jpg",
 * Visitor7, CC BY-SA 3.0) and https://ayerssaintgross.com/ideas/read/asu-hayden-library-reinvention-of-a-mid-century-icon/:
 *  - a temple-like precast box: full-height square pilasters about 5 m apart, the bays between them filled
 *    above the second level with deep cast-stone lattice screens whose undersides slope back to the wall;
 *  - below the screens a dark, recessed glazed band, so the screened box reads as floating;
 *  - a thin flat roof slab that overhangs about 3 m all round, with a coffered soffit and a fascia edged in
 *    dentil blocks;
 *  - the old moat, mostly infilled in 2020 into a plaza with board-formed concrete planters;
 *  - on Hayden Lawn to the west, the stepped sandstone "Beacon" skylight drum and the steel pergola gateway
 *    on sandstone piers carrying the "HAYDEN LIBRARY" sign, over the sunken court of the 1989 concourse.
 * Tower and concourse outlines: OpenStreetMap (LANDMARK_SHAPES.hayden). Colours are sampled from the photographs.
 */
/** One raised diamond per lattice cell (shared geometry; the kit copies it into the merged mesh). */
const DIAMOND = new THREE.BoxGeometry(0.44, 0.44, 0.16);

const COL = {
  PRECAST: '#D6CBB8',
  LATTICE: '#CFC3AD',
  LATTICE_SHADOW: '#857C70',
  LATTICE_GLOW: '#76634D',
  SOFFIT: '#C7BAA3',
  COFFER: '#A99B85',
  PLINTH: '#B9AC97',
  PLANTER: '#A39E95',
  PAVING: '#C2B6A3',
  SANDSTONE: '#B98466',
  SANDSTONE_SHADE: '#A26F55',
  STEEL: '#8E8A84',
  SIGN: '#ECE6D8',
  SIGN_TEXT: '#2B2622',
  CANOPY: '#3A3D40',
  LAWN: '#5F8048',
  SHRUB: '#6F7F4E',
} as const;

export function buildHayden({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.hayden;
  const ox = lm.x, oz = lm.z;
  const kit = new LandmarkKit();
  const shell = kit.s('concrete'), lattice = kit.s('aggregate'), metal = kit.s('plain'), paving = kit.s('pavers');
  const sand = kit.s('rocky'), board = kit.s('granite');
  const tower = offsetPoly(S.footprint, ox, oz);
  const g = groundRange(heightAt, tower);
  const base = g.min - 0.1;
  const B = (y: number) => base + y;

  // The OSM outline traces the roof slab. Walls stand 3.2 m inside it.
  const rx0 = ox - 27.7, rx1 = ox + 27.7, rz0 = oz - 49.8, rz1 = oz + 49.9;
  const ins = 3.2;
  const x0 = rx0 + ins, x1 = rx1 - ins, z0 = rz0 + ins, z1 = rz1 - ins;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, W = x1 - x0, D = z1 - z0;
  const ySoffit = 17.4, yFascia = 19.5; // underside of the roof slab, top of the fascia
  const yScr0 = 7.0, yScr1 = 16.9; // lattice screens
  const pil = 1.0, scrOut = 0.9; // pilaster width; screen face distance in front of the wall plane

  // --- Plaza (the infilled moat) with board-formed planters and low desert planting ------------------
  paving.box(W + 2 * ins + 16, 0.2, D + 2 * ins + 16, cx, base - 0.02, cz, COL.PAVING);
  for (const s of [-1, 1]) {
    for (const t of [-0.3, 0.3]) {
      board.box(4.2, 0.75, D * 0.24, cx + s * (W / 2 + ins + 4.5), base, cz + t * D, COL.PLANTER);
      kit.s('grass').box(3.6, 0.1, D * 0.24 - 0.6, cx + s * (W / 2 + ins + 4.5), base + 0.75, cz + t * D, COL.SHRUB);
      board.box(W * 0.26, 0.75, 4.2, cx + t * W, base, cz + s * (D / 2 + ins + 4.5), COL.PLANTER);
      kit.s('grass').box(W * 0.26 - 0.6, 0.1, 3.6, cx + t * W, base + 0.75, cz + s * (D / 2 + ins + 4.5), COL.SHRUB);
    }
  }
  // two light wells kept from the old moat along the west side, behind steel railings
  for (const t of [-0.22, 0.22]) {
    const wz = cz + t * D, wx = x0 - 2.1;
    board.box(3.0, 0.15, 14, wx, base + 0.18, wz, COL.LATTICE_SHADOW);
    for (const dx of [-1.5, 1.5]) metal.box(0.06, 1.05, 14, wx + dx, base + 0.18, wz, COL.STEEL);
    for (const dz of [-7, 7]) metal.box(3.0, 1.05, 0.06, wx, base + 0.18, wz + dz, COL.STEEL);
  }

  // --- Tower ------------------------------------------------------------------------------------------
  // plinth course, recessed dark glazing below the screens, and the core wall behind the screens
  shell.box(W + 0.6, 0.5, D + 0.6, cx, base, cz, COL.PLINTH);
  // the ground floor sits about 2.5 m behind the pilasters, in the shade of the screens above
  kit.glass(W - 5, yScr0 - 1.3, D - 5, cx, B(0.5), cz, 0.6);
  shell.box(W - 0.4, 0.3, D - 0.4, cx, B(yScr0 - 0.95), cz, COL.SOFFIT);
  shell.box(W, ySoffit - yScr0 + 0.2, D, cx, B(yScr0 - 0.2), cz, COL.LATTICE_SHADOW);
  shell.box(W + 0.2, 0.5, D + 0.2, cx, B(yScr0 - 0.7), cz, COL.PRECAST); // spandrel over the glazed band

  const faces = [
    { len: W, cxF: cx, czF: z0, nx: 0, nz: -1 },
    { len: W, cxF: cx, czF: z1, nx: 0, nz: 1 },
    { len: D, cxF: x0, czF: cz, nx: -1, nz: 0 },
    { len: D, cxF: x1, czF: cz, nx: 1, nz: 0 },
  ];
  let seed = 0;
  for (const f of faces) {
    const ux = -f.nz, uz = f.nx; // along the face
    const rotY = Math.atan2(f.nx, f.nz);
    const bays = Math.round(f.len / 5.1);
    const bay = f.len / bays;
    const at = (t: number, o: number): [number, number] => [f.cxF + ux * t + f.nx * o, f.czF + uz * t + f.nz * o];
    // full-height pilasters, standing proud of the screens
    for (let i = 0; i <= bays; i++) {
      const t = -f.len / 2 + i * bay;
      const [px, pz] = at(t, scrOut + 0.45 - pil / 2);
      shell.box(pil, ySoffit, pil, px, B(0.45), pz, COL.PRECAST, { rotY });
    }
    for (let i = 0; i < bays; i++) {
      const t = -f.len / 2 + (i + 0.5) * bay;
      const sw = bay - pil;
      // lattice screen: light cast-stone ribs over a deep shadowed backing
      const [bx, bz] = at(t, scrOut - 0.35);
      // the backing is the reading-room light seen through the screen: shadowed by day, a warm glow at night
      kit.glow(sw, yScr1 - yScr0, 0.7, bx, B(yScr0), bz, COL.LATTICE_GLOW, { rotY });
      const nV = 4, nH = 8, rib = 0.3;
      for (let k = 0; k <= nV; k++) {
        const [vx, vz] = at(t - sw / 2 + rib / 2 + (k * (sw - rib)) / nV, scrOut + 0.04);
        lattice.box(rib, yScr1 - yScr0, 0.16, vx, B(yScr0), vz, COL.LATTICE, { rotY });
      }
      for (let k = 0; k <= nH; k++) {
        const [hx, hz] = at(t, scrOut + 0.06);
        lattice.box(sw, rib, 0.18, hx, B(yScr0 + (k * (yScr1 - yScr0 - rib)) / nH), hz, COL.LATTICE, { rotY });
      }
      // a diamond set back in every opening gives the cast-stone screens their star pattern
      const cw = (sw - rib) / nV, chh = (yScr1 - yScr0 - rib) / nH;
      for (let a = 0; a < nV; a++) {
        for (let b = 0; b < nH; b++) {
          const [dx, dz] = at(t - sw / 2 + rib / 2 + (a + 0.5) * cw, scrOut - 0.12);
          lattice.geometry(DIAMOND, dx, B(yScr0 + rib / 2 + (b + 0.5) * chh), dz, COL.LATTICE, { rotY, rotZ: Math.PI / 4 });
        }
      }
      // sloped underside of the screen box, back to the wall
      const [ax, az] = at(t, scrOut + 0.1), [cx2, cz2] = at(t, 0);
      shell.segment(new THREE.Vector3(ax, B(yScr0), az), new THREE.Vector3(cx2, B(yScr0 - 1.3), cz2), sw, 0.25, COL.PRECAST);
      // cap under the slab
      const [tx, tz] = at(t, scrOut / 2);
      shell.box(sw, 0.5, scrOut + 0.3, tx, B(yScr1), tz, COL.PRECAST, { rotY });
      // ground-level storefront mullions in the glazed band
      const [gx, gz] = at(t, -2.45);
      for (const m of [-sw / 4, sw / 4]) {
        const [mx, mz] = [gx + ux * m, gz + uz * m];
        shell.box(0.14, yScr0 - 1.1, 0.2, mx, B(0.5), mz, COL.CANOPY, { rotY });
      }
      seed++;
    }
  }

  // --- Roof slab: 3.2 m overhang, coffered soffit, dentilled fascia -----------------------------------
  const RW = rx1 - rx0, RD = rz1 - rz0;
  shell.box(RW, yFascia - ySoffit, RD, cx, B(ySoffit), cz, COL.PRECAST);
  shell.box(RW - 0.3, 0.05, RD - 0.3, cx, B(ySoffit - 0.05), cz, COL.SOFFIT);
  for (const f of faces) {
    const ux = -f.nz, uz = f.nx;
    const rotY = Math.atan2(f.nx, f.nz);
    const L = f.len + 2 * ins;
    // coffer ribs from the wall to the fascia, about 1.7 m apart, and one rib running along the face
    const n = Math.round(L / 1.7);
    for (let i = 0; i <= n; i++) {
      const t = -L / 2 + (i * L) / n;
      const mx = f.cxF + ux * t + f.nx * ins / 2, mz = f.czF + uz * t + f.nz * ins / 2;
      shell.box(0.22, 0.45, ins, mx, B(ySoffit - 0.45), mz, COL.COFFER, { rotY });
    }
    shell.box(L, 0.45, 0.22, f.cxF + f.nx * ins * 0.5, B(ySoffit - 0.45), f.czF + f.nz * ins * 0.5, COL.COFFER, { rotY });
    // dentils along the bottom of the fascia; its top edge is a plain coping
    const fx = f.cxF + f.nx * (ins + 0.08), fz = f.czF + f.nz * (ins + 0.08);
    const nd = Math.round(L / 0.62);
    for (let i = 0; i < nd; i++) {
      const t = -L / 2 + (i + 0.5) * (L / nd);
      shell.box(0.32, 0.36, 0.18, fx + ux * t, B(ySoffit + 0.1), fz + uz * t, COL.PRECAST, { rotY });
    }
    shell.box(L, 0.12, 0.2, fx, B(ySoffit + 0.62), fz, COL.SOFFIT, { rotY: rotY + 0 * seed }); // shadow line
  }
  // roof: membrane, PV rows, mechanical penthouse (barely visible from the ground)
  shell.box(RW - 1.5, 0.1, RD - 1.5, cx, B(yFascia - 0.02), cz, COL.COFFER);
  for (let r = 0; r < 12; r++) metal.box(W - 10, 0.08, 3.0, cx, B(yFascia + 0.5), z0 + 6 + r * ((D - 12) / 11), '#2C3442', { rotX: -0.3 });
  shell.box(11, 3.0, 8, cx - 8, B(yFascia), cz + 10, COL.PLINTH);

  // slim 2020 entry canopies at the north and south doors
  for (const s of [-1, 1]) {
    const ez = s < 0 ? z0 - 3.5 : z1 + 3.5;
    metal.box(12, 0.3, 4.6, cx, B(4.2), ez, COL.CANOPY);
    kit.glow(10.6, 0.05, 3.6, cx, B(4.15), ez, '#F3E6CC');
    for (const dx of [-5.5, 5.5]) metal.cylinder(0.1, 0.1, 4.2, cx + dx, B(2.1), ez + s * 1.9, COL.CANOPY, { segments: 8 });
  }

  // --- Hayden Lawn over the 1989 concourse -------------------------------------------------------------
  const conc = offsetPoly(S.concourse, ox, oz);
  const ly = groundRange(heightAt, conc).min;
  kit.s('grass').geometry(prismGeometry(conc, ly - 0.2, ly + 0.08), 0, 0, 0, COL.LAWN);

  // "Beacon": stepped sandstone base, conical sandstone skirt, glazed drum with sandstone piers, metal cap
  const bx = ox - 62, bz = oz - 4;
  const by = heightAt(bx, bz);
  for (let i = 0; i < 6; i++) sand.cylinder(5.3 - i * 0.55, 5.3 - i * 0.55, 0.42, bx, by + 0.21 + i * 0.42, bz, i % 2 ? COL.SANDSTONE : COL.SANDSTONE_SHADE, { segments: 36 });
  sand.cylinder(2.55, 3.5, 1.2, bx, by + 2.52 + 0.6, bz, COL.SANDSTONE, { segments: 28 });
  kit.glassGeom(new THREE.CylinderGeometry(2.3, 2.3, 3.0, 16, 1, true), bx, by + 3.72 + 1.5, bz, 0.9);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    sand.box(0.8, 3.0, 0.6, bx + Math.cos(a) * 2.4, by + 3.72, bz + Math.sin(a) * 2.4, COL.SANDSTONE, { rotY: -a + Math.PI / 2 });
  }
  sand.geometry(ringGeometry(2.1, 2.75, 1.0, 28), bx, by + 6.72, bz, COL.SANDSTONE);
  metal.cylinder(0.3, 2.55, 0.9, bx, by + 8.17, bz, '#B9BDC0', { segments: 16 });

  // sunken court of the concourse entry (OSM notch), ringed by a pink sandstone balustrade, with the
  // steel pergola gateway on four sandstone piers and the "HAYDEN LIBRARY" sign across it
  const court: [number, number, number, number] = [ox - 52, ox - 41.6, oz - 3.5, oz + 9.2];
  const [ca, cb, cc, cd] = court;
  board.box(cb - ca, 0.12, cd - cc, (ca + cb) / 2, ly + 0.02, (cc + cd) / 2, COL.LATTICE_SHADOW);
  for (const [len, mx, mz, alongZ] of [[cb - ca, (ca + cb) / 2, cc, false], [cd - cc, ca, (cc + cd) / 2, true], [cd - cc, cb, (cc + cd) / 2, true]] as const) {
    sand.box(alongZ ? 0.3 : len, 0.18, alongZ ? len : 0.3, mx, ly + 0.95, mz, COL.SANDSTONE);
    sand.box(alongZ ? 0.35 : len, 0.2, alongZ ? len : 0.35, mx, ly, mz, COL.SANDSTONE);
    const n = Math.floor(len / 0.4);
    for (let i = 0; i <= n; i++) {
      const t = -len / 2 + (i * len) / n;
      sand.cylinder(0.08, 0.1, 0.75, alongZ ? mx : mx + t, ly + 0.575, alongZ ? mz + t : mz, COL.SANDSTONE, { segments: 6 });
    }
  }
  // pylons in the court
  for (const px of [ca + 3.3, cb - 3.3]) sand.box(1.0, 5.6, 1.0, px, ly - 0.2, cc + 2.5, COL.SANDSTONE);
  // pergola gateway on the south edge of the sunken court, its sign facing south toward Hayden Lawn
  const gx = (ca + cb) / 2, gz = cd + 3.0;
  for (const [dx, dz] of [[-3.2, -1.6], [3.2, -1.6], [-3.2, 1.6], [3.2, 1.6]]) {
    sand.box(1.3, 4.2, 1.3, gx + dx, ly, gz + dz, COL.SANDSTONE);
    sand.box(1.45, 0.25, 1.45, gx + dx, ly + 4.2, gz + dz, COL.SANDSTONE_SHADE);
  }
  for (const dz of [-1.9, 0, 1.9]) metal.box(9.4, 0.35, 0.3, gx, ly + 4.45, gz + dz, COL.STEEL);
  for (let i = 0; i < 11; i++) metal.box(0.12, 0.25, 4.8, gx - 4.2 + i * 0.84, ly + 4.8, gz, COL.STEEL);
  for (const dx of [-4.7, 4.7]) metal.box(0.3, 0.3, 4.6, gx + dx, ly + 4.6, gz, COL.STEEL, { rotZ: dx < 0 ? -0.35 : 0.35 });
  // sign panel facing the lawn, lettering as dark glyph blocks
  kit.s('plain').box(5.4, 0.9, 0.12, gx, ly + 3.35, gz + 1.95, COL.SIGN);
  kit.glow(5.0, 0.05, 0.05, gx, ly + 3.3, gz + 2.05, '#FFE6B8');
  addText('HAYDEN LIBRARY', { x: gx, y: ly + 3.5, z: gz + 2.01, nx: 0, nz: 1, h: 0.42, stroke: 0.08, depth: 0.03 }, (geo, m) => kit.s('plain').add(geo, m, COL.SIGN_TEXT));
  metal.box(7.2, 0.25, 0.3, gx, ly + 3.0, gz + 1.95, COL.STEEL);

  // small concourse skylights on the lawn
  for (const [sx, sz] of [[-72, 14], [-84, -14]]) {
    kit.glass(3, 1.0, 3, ox + sx, ly + 0.08, oz + sz, 0.7);
    metal.box(3.3, 0.12, 3.3, ox + sx, ly + 1.08, oz + sz, COL.STEEL);
  }

  const fps: Poly[] = [
    tower,
    circlePoly(bx, bz, 5.3, 18),
    ...[[-3.2, -1.6], [3.2, -1.6], [-3.2, 1.6], [3.2, 1.6]].map(([dx, dz]) => rectPoly(gx + dx, gz + dz, 1.3, 1.3)),
    rectPoly((ca + cb) / 2, (cc + cd) / 2, cb - ca, cd - cc),
  ];
  return { id: lm.id, group: kit.build('hayden'), footprints: fps };
}
