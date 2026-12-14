import * as THREE from 'three';
import { LANDMARK_SHAPES } from '../../config/landmarks';
import { EXTENDED } from '../../config/styleGuide';
import { timeUniform } from '../../engine/materials';
import { circlePoly, rectPoly, type Poly } from '../geom';
import {
  archOutlineGeometry, gableRoofGeometry, gableWallGeometry, groundRange, hipRoofGeometry, LandmarkKit, offsetPoly, ringGeometry,
  type LandmarkBuild, type LandmarkContext,
} from './common';

/**
 * Old Main (1894-98), the oldest building on campus, restored in 2006.
 *
 * Modelled from photographs of the north front (Wikimedia Commons: "2021 Arizona State University, Tempe Campus,
 * Old Main.jpg", Beyond My Ken, CC BY-SA 4.0; "Old Main - daylight.jpg", CC BY-SA 4.0; davidpinter's 2012
 * panoramio set, CC BY 3.0) and https://en.wikipedia.org/wiki/Old_Main_(Arizona_State_University):
 *  - a raised basement of rusticated red sandstone with small arched windows, two tall brick storeys, eave
 *    about 14 m above grade;
 *  - two steep front gables (apex about 21 m) with copper finials, four windows wide: square-headed windows
 *    downstairs, upstairs windows under round brick arches with lattice tympana, basketweave brick panels
 *    between the storeys, a triple round-arched window in each gable with the middle light taller;
 *  - between them a recessed two-storey veranda painted oxblood, its posts in line with the gable faces, a bowed
 *    upper balcony, three doors at porch level (two arched), and a dormer above with three arched windows under
 *    a verdigris gablet;
 *  - a steep hipped roof of red pressed-metal shingles rising to a flat deck ringed by cresting, brick chimneys;
 *  - a red-sandstone stair with brick cheek walls and stone coping down to the lawn, and the tiered fountain in
 *    a round red-brick basin to the north-west.
 * Footprint and fountain position: OpenStreetMap (LANDMARK_SHAPES.oldMain). Colours are sampled from the sunlit
 * parts of the photographs and tint the PBR sets.
 */
const COL = {
  BRICK: '#A35842',
  BRICK_SHADE: '#9A5240',
  BRICK_PANEL: '#8A4736',
  SANDSTONE: '#A86A52',
  SANDSTONE_LIGHT: '#BC876C',
  ROOF: '#A8442F',
  OXBLOOD: '#6E2A25',
  COPPER: '#6FA58F',
  FRAME: '#2F3B33',
  SOFFIT: '#7E3A30',
  DOOR: '#3E4A3E',
  FOUNTAIN: '#7A6A5C',
  BASIN_BRICK: '#A4553F',
  PAVER: '#A2604A',
} as const;

export function buildOldMain({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.oldMain;
  const ox = lm.x, oz = lm.z;
  const kit = new LandmarkKit();
  const brick = kit.s('brick'), panel = kit.s('brick2'), stone = kit.s('rocky'), trim = kit.s('concrete'), roof = kit.s('metal');
  const paint = kit.s('stucco'), paving = kit.s('brickPavers');
  const osm = offsetPoly(S.footprint, ox, oz);
  const g = groundRange(heightAt, osm);
  const base = g.min - 0.15;
  const relief = g.max - g.min;

  // Main block in local metres (x east, z south, origin = OSM reference point). The north front is at z0.
  const x0 = -20.6, x1 = 20.8, z0 = -20.5, z1 = 4.2;
  const W = x1 - x0, D = z1 - z0, xc = (x0 + x1) / 2, zc = (z0 + z1) / 2;
  const X = (x: number) => ox + x, Z = (z: number) => oz + z;
  const yBase = 3.4, yF2 = 8.5, yEave = 13.7; // porch floor, upper floor, eave (above `base`)
  const B = (y: number) => base + y;

  // North front, measured off the straight-on photo: end bay 3.4, gable 12, veranda 10.6, gable 12, end bay 3.4.
  const pavW = 12.0, pavProj = 1.3, porchW = 10.6, recess = 1.7;
  const pav = [xc - porchW / 2 - pavW / 2, xc + porchW / 2 + pavW / 2];
  const xa = xc - porchW / 2, xb = xc + porchW / 2;
  const fzP = z0 - pavProj; // gable faces; the veranda posts stand on this line
  const zWall = z0 + recess; // the brick wall behind the veranda

  /** One brick volume on the sandstone basement with its belt courses and bracketed oxblood cornice. */
  const block = (ax: number, bx: number, az: number, bz: number, top = yEave, cornice = true) => {
    const w = bx - ax, d = bz - az, cx = (ax + bx) / 2, cz = (az + bz) / 2;
    stone.box(w + 0.3, yBase + relief + 0.2, d + 0.3, X(cx), base - relief - 0.05, Z(cz), COL.SANDSTONE);
    trim.box(w + 0.5, 0.28, d + 0.5, X(cx), B(yBase - 0.1), Z(cz), COL.SANDSTONE_LIGHT); // water table
    brick.box(w, top - yBase, d, X(cx), B(yBase), Z(cz), COL.BRICK);
    for (const y of [yBase + 1.0, yF2 - 0.15, yF2 + 0.85]) if (y < top - 1) brick.box(w + 0.16, 0.2, d + 0.16, X(cx), B(y), Z(cz), COL.BRICK_SHADE);
    if (!cornice) return;
    brick.box(w + 0.45, 0.45, d + 0.45, X(cx), B(top - 0.55), Z(cz), COL.BRICK_SHADE);
    paint.box(w + 1.2, 0.38, d + 1.2, X(cx), B(top - 0.1), Z(cz), COL.OXBLOOD);
  };
  /** Paired-bracket row under a cornice along x. */
  const brackets = (ax: number, bx: number, fz: number, step = 0.8) => {
    for (let x = ax + 0.4; x <= bx - 0.3; x += step) paint.box(0.15, 0.34, 0.5, X(x), B(yEave - 0.45), Z(fz), COL.OXBLOOD);
  };

  // --- Body: two flanks and a recessed centre behind the veranda -----------------------------------
  block(x0, xa, z0, z1);
  block(xb, x1, z0, z1);
  block(xa, xb, zWall, z1);
  brackets(x0, pav[0] - pavW / 2, z0 - 0.25);
  brackets(pav[1] + pavW / 2, x1, z0 - 0.25);
  brackets(x0, x1, z1 + 0.25, 0.9);

  // East wing step (OSM x 20.8..25.4, z -6.5..4.3) and the rear service annex with its glazed bridge.
  block(20.8, 25.4, -6.5, 4.3, yF2 + 2.6, false);
  paint.box(5.4, 0.3, 11.6, X(23.1), B(yF2 + 2.45), Z(-1.1), COL.OXBLOOD);
  roof.geometry(hipRoofGeometry(5.4, 11.6, 2.4), X(23.1), B(yF2 + 2.75), Z(-1.1), COL.ROOF);
  brick.box(14.4, 6.8, 5.6, X(3.3), base, Z(12.7), COL.BRICK_SHADE);
  roof.geometry(hipRoofGeometry(15, 6.2, 2.0), X(3.3), B(6.8), Z(12.7), COL.ROOF);
  brick.box(4.0, 3.2, 5.8, X(2.9), B(3.4), Z(7.1), COL.BRICK_SHADE);
  kit.glass(4.1, 1.6, 5.0, X(2.9), B(4.4), Z(7.1), 0.3);

  // --- Roof: steep hip rising to a flat deck ringed by cresting -------------------------------------
  const roofRise = 5.4, over = 0.6;
  const RW = W + over * 2, RD = D + over * 2;
  roof.geometry(deckRoofGeometry(RW, RD, roofRise), X(xc), B(yEave + 0.28), Z(zc), COL.ROOF);
  const deckY = B(yEave + 0.28 + roofRise);
  const dw = RW - 2 * roofRise, dd = RD - 2 * roofRise;
  roof.box(dw, 0.1, dd, X(xc), deckY - 0.02, Z(zc), COL.ROOF);
  for (const [len, cx, cz, alongZ] of [[dw, xc, zc - dd / 2, false], [dw, xc, zc + dd / 2, false], [dd, xc - dw / 2, zc, true], [dd, xc + dw / 2, zc, true]] as const) {
    paint.box(alongZ ? 0.07 : len, 0.07, alongZ ? len : 0.07, X(cx), deckY + 0.62, Z(cz), COL.OXBLOOD);
    const n = Math.floor(len / 0.34);
    for (let i = 0; i <= n; i++) {
      const t = -len / 2 + (i * len) / n;
      paint.box(0.05, i % 2 ? 0.5 : 0.72, 0.05, X(alongZ ? cx : cx + t), deckY, Z(alongZ ? cz + t : cz), COL.OXBLOOD);
    }
  }
  for (const [cx, cz] of [[xc - 14.2, zc + 4.6], [xc + 14.6, zc + 4.6], [xc + 4.2, zc + 6.4]]) {
    const top = deckY + 2.0;
    brick.box(1.1, top - B(yEave), 0.9, X(cx), B(yEave), Z(cz), COL.BRICK_SHADE);
    brick.box(1.4, 0.3, 1.2, X(cx), top - 0.55, Z(cz), COL.BRICK);
    trim.box(1.5, 0.15, 1.3, X(cx), top, Z(cz), COL.SANDSTONE_LIGHT);
  }

  // --- Windows ---------------------------------------------------------------------------------------
  let seed = 0;
  /** Double-hung window: dark green frame, stone sill, and a head of the given kind. */
  const win = (fx: number, fz: number, nx: number, nz: number, y: number, w: number, h: number, head: 'flat' | 'round' | 'segment' | 'archLattice') => {
    const rotY = Math.atan2(nx, nz);
    const kind = head === 'archLattice' ? 'flat' : head;
    const at = (o: number): [number, number] => [fx + nx * o, fz + nz * o];
    paint.geometry(archOutlineGeometry(w + 0.16, h + 0.08, 0.06, kind), ...xyz(at(0.02), y - 0.04), COL.FRAME, { rotY });
    kit.glassGeom(archOutlineGeometry(w - 0.1, h - 0.1, 0.05, kind), ...xyz(at(0.05), y + 0.05), (seed++ * 0.37) % 1, { rotY });
    paint.box(w - 0.1, 0.07, 0.06, ...xyz(at(0.09), y + h * 0.5), COL.FRAME, { rotY }); // meeting rail
    trim.box(w + 0.45, 0.14, 0.3, ...xyz(at(0.14), y - 0.2), COL.SANDSTONE_LIGHT, { rotY }); // sill
    if (head === 'round' || head === 'segment') {
      brick.geometry(archOutlineGeometry(w + 0.6, h + 0.32, 0.16, head, 0.3), ...xyz(at(0.08), y - 0.02), COL.BRICK_SHADE, { rotY });
    } else if (head === 'archLattice') {
      const aw = w + 0.5, ah = aw / 2 + 0.2;
      brick.geometry(archOutlineGeometry(aw + 0.4, ah + 0.22, 0.18, 'round', 0.24), ...xyz(at(0.09), y + h - 0.05), COL.BRICK_SHADE, { rotY });
      panel.geometry(archOutlineGeometry(aw - 0.05, ah - 0.05, 0.06, 'round'), ...xyz(at(0.03), y + h), COL.BRICK_PANEL, { rotY });
      paint.box(w + 0.1, 0.12, 0.08, ...xyz(at(0.07), y + h), COL.FRAME, { rotY });
    } else {
      brick.box(w + 0.4, 0.3, 0.14, ...xyz(at(0.08), y + h), COL.BRICK_SHADE, { rotY }); // flat brick lintel
    }
  };
  /** Recessed basketweave panel. */
  const basket = (fx: number, fz: number, nz: number, y: number, w: number, h: number) =>
    panel.box(w, h, 0.06, fx, y, fz + nz * 0.01, COL.BRICK_PANEL);
  /** Small segmental-arched window in the sandstone basement. */
  const basement = (fx: number, fz: number, nx: number, nz: number) => {
    const rotY = Math.atan2(nx, nz);
    const at = (o: number): [number, number] => [fx + nx * o, fz + nz * o];
    paint.geometry(archOutlineGeometry(1.15, 1.5, 0.05, 'segment'), ...xyz(at(0.18), B(0.95)), COL.FRAME, { rotY });
    kit.glassGeom(archOutlineGeometry(1.0, 1.35, 0.05, 'segment'), ...xyz(at(0.21), B(1.02)), ((seed++ * 0.29) % 1) * 0.4, { rotY });
    trim.geometry(archOutlineGeometry(1.55, 1.8, 0.12, 'segment', 0.22), ...xyz(at(0.19), B(0.85)), COL.SANDSTONE_LIGHT, { rotY });
  };

  const yW1 = B(yBase + 1.25), hW1 = 2.7; // ground floor
  const yW2 = B(yF2 + 0.95), hW2 = 2.2; // upper floor
  const col4 = [-3.75, -1.25, 1.25, 3.75];

  // --- North gable pavilions --------------------------------------------------------------------------
  const gableRise = 7.1, gBase = yEave + 0.26;
  for (const px of pav) {
    block(px - pavW / 2, px + pavW / 2, fzP, z0 + 0.5);
    brackets(px - pavW / 2, px + pavW / 2, fzP - 0.25, 0.75);
    // gable wall with oxblood barge boards, a hatched panel at the peak and a copper finial
    brick.geometry(gableWallGeometry(pavW, gableRise, 0.6), X(px), B(gBase), Z(fzP + 0.3), COL.BRICK);
    const slope = Math.atan2(gableRise, pavW / 2), len = Math.hypot(pavW / 2, gableRise) + 0.6;
    for (const s of [-1, 1]) {
      paint.box(len, 0.36, 0.3, X(px + (s * pavW) / 4), B(gBase + gableRise / 2 - 0.3), Z(fzP - 0.12), COL.OXBLOOD, { rotZ: -s * slope });
    }
    panel.geometry(gableWallGeometry(3.0, 1.75, 0.08), X(px), B(gBase + gableRise - 2.25), Z(fzP - 0.02), COL.OXBLOOD);
    roof.geometry(gableRoofGeometry(pavW + 1.0, 10.2, gableRise + 0.45), X(px), B(yEave + 0.1), Z(fzP + 0.62 + 5.1), COL.ROOF);
    finial(kit, X(px), B(gBase + gableRise + 0.3), Z(fzP + 0.15));

    for (const dx of col4) {
      basement(X(px + dx), Z(fzP), 0, -1);
      basket(X(px + dx), Z(fzP), -1, B(yBase + 0.35), 1.4, 0.5);
      win(X(px + dx), Z(fzP), 0, -1, yW1, 1.3, hW1, 'flat');
      basket(X(px + dx), Z(fzP), -1, B(yF2 - 0.72), 1.5, 0.55);
      win(X(px + dx), Z(fzP), 0, -1, yW2, 1.3, hW2, 'archLattice');
    }
    for (const [dx, h] of [[-1.55, 2.0], [0, 2.5], [1.55, 2.0]] as const) win(X(px + dx), Z(fzP), 0, -1, B(yEave + 1.3), 1.05, h, 'round');
  }

  // --- End bays: one window per floor ------------------------------------------------------------------
  for (const ex of [(x0 + pav[0] - pavW / 2) / 2, (x1 + pav[1] + pavW / 2) / 2]) {
    basement(X(ex), Z(z0), 0, -1);
    win(X(ex), Z(z0), 0, -1, yW1, 1.25, hW1, 'flat');
    basket(X(ex), Z(z0), -1, B(yF2 - 0.72), 1.4, 0.55);
    win(X(ex), Z(z0), 0, -1, yW2, 1.25, hW2 + 0.4, 'flat');
  }

  // --- South front (10 bays, segmental heads) and the east and west ends (5 bays) -----------------------
  for (let i = 0; i < 10; i++) {
    const wx = x0 + 2.3 + i * ((W - 4.6) / 9);
    if (Math.abs(wx - 3.0) < 2.4) continue; // the bridge to the annex
    basement(X(wx), Z(z1), 0, 1);
    win(X(wx), Z(z1), 0, 1, yW1, 1.25, hW1, 'segment');
    win(X(wx), Z(z1), 0, 1, yW2, 1.25, hW2 + 0.4, 'segment');
  }
  for (const [fx, nx] of [[x0, -1], [x1, 1]] as const) {
    for (let i = 0; i < 5; i++) {
      const wz = z0 + 2.8 + i * ((D - 5.6) / 4);
      if (nx > 0 && wz > -7) continue; // east wing step
      basement(X(fx), Z(wz), nx, 0);
      win(X(fx), Z(wz), nx, 0, yW1, 1.25, hW1, 'flat');
      win(X(fx), Z(wz), nx, 0, yW2, 1.25, hW2 + 0.4, 'flat');
    }
  }
  for (const wz of [-4.5, 1.2]) win(X(25.4), Z(wz), 1, 0, yW1, 1.2, hW1, 'flat');

  // --- Recessed two-storey veranda ------------------------------------------------------------------
  const pd = zWall - fzP;
  stone.box(porchW, yBase - 0.25 + relief, pd, X(xc), base - relief, Z(fzP + pd / 2), COL.SANDSTONE);
  for (const [dx, arch] of [[-3.4, true], [0, false], [3.4, true]] as const) {
    const w = arch ? 1.9 : 1.6, h = arch ? 3.3 : 3.0;
    paint.geometry(archOutlineGeometry(w, h, 0.08, arch ? 'round' : 'flat'), X(xc + dx), B(yBase), Z(zWall - 0.04), COL.DOOR, { rotY: Math.PI });
    if (arch) kit.glassGeom(archOutlineGeometry(w - 0.3, 0.95, 0.05, 'round'), X(xc + dx), B(yBase + h - 1.0), Z(zWall - 0.1), 0.85, { rotY: Math.PI });
    else paint.box(1.0, 0.75, 0.05, X(xc), B(yBase + 1.4), Z(zWall - 0.1), '#8F7E5C'); // bronze plaque
    brick.geometry(archOutlineGeometry(w + 0.6, h + 0.3, 0.12, arch ? 'round' : 'flat', 0.3), X(xc + dx), B(yBase - 0.02), Z(zWall - 0.05), COL.BRICK_SHADE, { rotY: Math.PI });
  }
  for (const dx of [-3.4, 0, 3.4]) win(X(xc + dx), Z(zWall), 0, -1, B(yF2 + 0.2), 1.3, 2.9, 'flat');
  // decks, soffits, and the flat roof band tucked under the main eave
  paint.box(porchW, 0.25, pd, X(xc), B(yBase - 0.25), Z(fzP + pd / 2), COL.OXBLOOD);
  paint.box(porchW, 0.34, pd, X(xc), B(yF2 - 0.34), Z(fzP + pd / 2), COL.OXBLOOD);
  paint.box(porchW - 0.1, 0.04, pd - 0.1, X(xc), B(yF2 - 0.38), Z(fzP + pd / 2), COL.SOFFIT);
  paint.box(porchW + 0.2, 0.55, pd + 0.3, X(xc), B(yEave - 0.75), Z(fzP + pd / 2 - 0.15), COL.OXBLOOD);
  paint.box(porchW - 0.1, 0.04, pd - 0.1, X(xc), B(yEave - 0.79), Z(fzP + pd / 2), COL.SOFFIT);
  // upper balcony: a bowed fascia band, rail and balusters
  const bow = 0.4;
  const arc = Array.from({ length: 11 }, (_, i) => {
    const t = i / 10;
    return [X(xa + 0.15 + t * (porchW - 0.3)), Z(fzP - 0.05 - bow * Math.sin(Math.PI * t))] as const;
  });
  for (let i = 0; i < arc.length - 1; i++) {
    const [ax, az] = arc[i], [bx, bz] = arc[i + 1];
    paint.segment(new THREE.Vector3(ax, B(yF2 - 0.62), az), new THREE.Vector3(bx, B(yF2 - 0.62), bz), 0.22, 0.6, COL.OXBLOOD);
    paint.segment(new THREE.Vector3(ax, B(yF2 + 0.95), az), new THREE.Vector3(bx, B(yF2 + 0.95), bz), 0.12, 0.09, COL.OXBLOOD);
    paint.segment(new THREE.Vector3(ax, B(yF2 + 0.08), az), new THREE.Vector3(bx, B(yF2 + 0.08), bz), 0.08, 0.06, COL.OXBLOOD);
    for (let k = 1; k < 4; k++) paint.box(0.03, 0.8, 0.03, ax + ((bx - ax) * k) / 4, B(yF2 + 0.14), az + ((bz - az) * k) / 4, COL.OXBLOOD);
  }
  paint.box(porchW - 0.3, 0.3, Math.max(0.1, bow), X(xc), B(yF2 - 0.34), Z(fzP - bow / 2), COL.OXBLOOD);
  // lower balustrade either side of the stair
  const stairW = 5.0;
  for (const s of [-1, 1]) {
    const ea = xc + s * (stairW / 2 + 0.6), eb = s < 0 ? xa + 0.15 : xb - 0.15;
    const lo = Math.min(ea, eb), hi = Math.max(ea, eb);
    paint.box(hi - lo, 0.1, 0.1, X((lo + hi) / 2), B(yBase + 0.9), Z(fzP), COL.OXBLOOD);
    for (let x = lo; x <= hi; x += 0.16) paint.box(0.03, 0.82, 0.03, X(x), B(yBase + 0.08), Z(fzP), COL.OXBLOOD);
  }
  // posts: two slender columns between the stair and the gables, both storeys, with curved brackets
  for (const px of [xc - 2.4, xc + 2.4]) {
    for (const [y0, y1, zf] of [[yBase, yF2 - 0.34, fzP], [yF2, yEave - 0.75, fzP - bow * 0.9]] as const) {
      paint.cylinder(0.1, 0.12, y1 - y0, X(px), B((y0 + y1) / 2), Z(zf), COL.OXBLOOD, { segments: 8 });
      paint.box(0.3, 0.16, 0.3, X(px), B(y0), Z(zf), COL.OXBLOOD);
      for (const s of [-1, 1]) paint.box(0.6, 0.08, 0.08, X(px + s * 0.3), B(y1 - 0.34), Z(zf), COL.OXBLOOD, { rotZ: s * 0.55 });
    }
  }
  for (const px of [xa + 0.12, xb - 0.12]) paint.box(0.24, yEave - 0.75 - yBase, 0.24, X(px), B(yBase), Z(fzP + 0.12), COL.OXBLOOD); // pilasters on the gable returns
  for (const y of [yBase + 2.7, yF2 + 2.4]) for (const dx of [-4.7, 4.7]) kit.glow(0.4, 0.6, 0.4, X(xc + dx), B(y), Z(zWall - 0.35), '#FFD9A0'); // lanterns

  // central dormer over the veranda: three round-arched windows under a verdigris gablet
  const dW = 4.8, dH = 3.0, dzF = fzP + 0.2;
  brick.box(dW, dH + 0.6, 3.6, X(xc), B(yEave - 0.3), Z(dzF + 1.8), COL.BRICK);
  paint.box(dW + 0.5, 0.3, 4.0, X(xc), B(yEave + dH), Z(dzF + 1.8), COL.OXBLOOD);
  for (const dx of [-1.35, 0, 1.35]) win(X(xc + dx), Z(dzF), 0, -1, B(yEave + 0.55), 0.85, 2.05, 'round');
  brick.geometry(gableWallGeometry(dW, 2.6, 0.4), X(xc), B(yEave + dH + 0.3), Z(dzF + 0.2), COL.BRICK);
  panel.geometry(gableWallGeometry(2.4, 1.2, 0.06), X(xc), B(yEave + dH + 0.6), Z(dzF - 0.02), COL.OXBLOOD);
  roof.geometry(gableRoofGeometry(dW + 0.9, 4.6, 2.85), X(xc), B(yEave + dH + 0.25), Z(dzF + 0.42 + 2.3), COL.COPPER);
  finial(kit, X(xc), B(yEave + dH + 3.1), Z(dzF + 0.15));

  // --- Red-sandstone stair: 11 risers, brick cheek walls with stone coping, round newels ---------------
  const risers = 11, run = 0.34, stepH = yBase / risers;
  for (let k = 1; k < risers; k++) {
    const top = yBase - k * stepH;
    trim.box(stairW, top + relief + 0.1, run + 0.02, X(xc), base - relief - 0.1, Z(fzP - (k - 0.5) * run), COL.SANDSTONE_LIGHT);
  }
  const foot = fzP - (risers - 1) * run;
  for (const s of [-1, 1]) {
    const cx = xc + s * (stairW / 2 + 0.3);
    brick.segment(new THREE.Vector3(X(cx), B(yBase - 0.4), Z(fzP)), new THREE.Vector3(X(cx), base - 0.4, Z(foot)), 0.6, 1.45, COL.BRICK);
    trim.segment(new THREE.Vector3(X(cx), B(yBase + 1.05), Z(fzP)), new THREE.Vector3(X(cx), base + 1.05, Z(foot)), 0.72, 0.16, COL.SANDSTONE_LIGHT);
    trim.cylinder(0.4, 0.44, 1.45, X(cx), base + 0.72, Z(foot - 0.3), COL.SANDSTONE_LIGHT, { segments: 12 });
    trim.geometry(new THREE.SphereGeometry(0.38, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), X(cx), base + 1.45, Z(foot - 0.3), COL.SANDSTONE_LIGHT);
  }

  // --- The fountain: tiered cast fountain in a round red-brick basin on a brick-paver plaza -------------
  const [fx, fzW] = [X(S.fountain[0]), Z(S.fountain[1])];
  const fy = heightAt(fx, fzW);
  paving.cylinder(8.6, 8.6, 0.14, fx, fy + 0.09, fzW, COL.PAVER, { segments: 40 });
  const walkFrom = fzW + 8.4, walkTo = Z(foot - 0.6);
  if (walkTo - walkFrom > 0.5) paving.box(stairW + 1.6, 0.14, walkTo - walkFrom, X(xc), fy + 0.02, (walkFrom + walkTo) / 2, COL.PAVER);
  brick.geometry(ringGeometry(5.9, 6.35, 0.6, 48), fx, fy + 0.12, fzW, COL.BASIN_BRICK);
  trim.geometry(ringGeometry(5.85, 6.45, 0.08, 48), fx, fy + 0.72, fzW, COL.SANDSTONE_LIGHT);
  const ft = kit.s('concrete');
  // the fountain itself is small and dark against the brick: a weathered cast-stone pedestal with three
  // shallow bowls, about 3.8 m to the finial (measured against the 1.1 m basin rim in the photographs)
  ft.cylinder(1.15, 1.4, 0.45, fx, fy + 0.4, fzW, COL.FOUNTAIN, { segments: 16 });
  ft.cylinder(0.38, 0.55, 1.1, fx, fy + 1.15, fzW, COL.FOUNTAIN, { segments: 12 });
  ft.cylinder(1.75, 0.75, 0.32, fx, fy + 1.86, fzW, COL.FOUNTAIN, { segments: 24 }); // lower bowl
  ft.geometry(ringGeometry(1.65, 1.82, 0.22, 28), fx, fy + 1.9, fzW, COL.FOUNTAIN);
  ft.cylinder(0.22, 0.3, 0.8, fx, fy + 2.42, fzW, COL.FOUNTAIN, { segments: 10 });
  ft.cylinder(1.0, 0.42, 0.24, fx, fy + 2.9, fzW, COL.FOUNTAIN, { segments: 18 }); // middle bowl
  ft.cylinder(0.14, 0.2, 0.55, fx, fy + 3.27, fzW, COL.FOUNTAIN, { segments: 8 });
  ft.cylinder(0.48, 0.2, 0.16, fx, fy + 3.58, fzW, COL.FOUNTAIN, { segments: 14 }); // top bowl
  ft.geometry(new THREE.SphereGeometry(0.14, 8, 6), fx, fy + 3.8, fzW, COL.FOUNTAIN);

  const group = kit.build('oldMain');
  const water = fountainWater(5.85);
  water.position.set(fx, fy + 0.55, fzW);
  const upper = fountainWater(1.62);
  upper.position.set(fx, fy + 2.06, fzW);
  const spray = fountainSpray();
  spray.position.set(fx, fy + 3.75, fzW);
  group.add(water, upper, spray);

  const stairPoly: Poly = rectPoly(X(xc), Z((fzP + foot) / 2 - 0.3), stairW + 1.4, fzP - foot + 0.6);
  return {
    id: lm.id,
    group,
    footprints: [
      osm,
      rectPoly(X(pav[0]), Z(z0 - pavProj / 2), pavW, pavProj),
      rectPoly(X(pav[1]), Z(z0 - pavProj / 2), pavW, pavProj),
      rectPoly(X(xc), Z(fzP - bow / 2), porchW, bow + 0.2),
      stairPoly,
      circlePoly(fx, fzW, 6.4, 20),
    ],
    update: (_dt, t) => {
      const pos = spray.geometry.attributes.position as THREE.BufferAttribute;
      const seeds = spray.geometry.attributes.seed as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const s = seeds.getX(i);
        const life = (t * 0.9 + s) % 1;
        const a = s * 97.0;
        const r = life * 1.6;
        pos.setXYZ(i, Math.cos(a) * r, 1.2 * life - 4.6 * life * life, Math.sin(a) * r);
      }
      pos.needsUpdate = true;
    },
  };
}

const xyz = ([x, z]: [number, number], y: number): [number, number, number] => [x, y, z];

/** Copper finial: a stepped spire with a ball, as on both gables and the dormer. */
function finial(kit: LandmarkKit, x: number, y: number, z: number): void {
  const m = kit.s('metal');
  m.cylinder(0.32, 0.36, 0.5, x, y + 0.25, z, COL.COPPER, { segments: 8 });
  m.cylinder(0.14, 0.3, 0.8, x, y + 0.9, z, COL.COPPER, { segments: 8 });
  m.geometry(new THREE.SphereGeometry(0.18, 8, 6), x, y + 1.45, z, COL.COPPER);
  m.cylinder(0.01, 0.06, 1.0, x, y + 2.0, z, COL.COPPER, { segments: 6 });
}

/** A 45-degree hipped roof over w (x) by d (z) whose slopes stop at a flat deck, eaves at y = 0, rise h. */
function deckRoofGeometry(w: number, d: number, h: number): THREE.BufferGeometry {
  const ex = w / 2, ez = d / 2, tx = Math.max(0.2, ex - h), tz = Math.max(0.2, ez - h);
  const e = [[-ex, 0, -ez], [ex, 0, -ez], [ex, 0, ez], [-ex, 0, ez]];
  const t = [[-tx, h, -tz], [tx, h, -tz], [tx, h, tz], [-tx, h, tz]];
  const tris: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    tris.push(e[i], t[i], t[j], e[i], t[j], e[j]);
  }
  // each face turned away from a point inside the roof
  const out: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
  for (let i = 0; i < tris.length; i += 3) {
    a.fromArray(tris[i]); b.fromArray(tris[i + 1]); c.fromArray(tris[i + 2]);
    n.subVectors(b, a).cross(m.subVectors(c, a));
    m.copy(a).add(b).add(c).divideScalar(3).sub(new THREE.Vector3(0, h * 0.3, 0));
    out.push(...tris[i], ...(n.dot(m) < 0 ? [...tris[i + 2], ...tris[i + 1]] : [...tris[i + 1], ...tris[i + 2]]));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3));
  geo.computeVertexNormals();
  return geo;
}

/** Animated ripple water disc. Exported for the lab. */
export function fountainWater(radius: number): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeUniform, uDeep: { value: new THREE.Color(EXTENDED.WATER) }, uFoam: { value: new THREE.Color(EXTENDED.WATER_FOAM) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uDeep; uniform vec3 uFoam; varying vec2 vUv;
      void main() {
        vec2 p = vUv - 0.5; float r = length(p) * 2.0;
        float ring = sin(r * 26.0 - uTime * 3.2) * 0.5 + 0.5;
        float cross = sin((p.x + p.y) * 40.0 + uTime * 1.3) * 0.5 + 0.5;
        float foam = smoothstep(0.82, 1.0, ring) * (1.0 - r) + smoothstep(0.92, 1.0, cross) * 0.15;
        vec3 col = mix(uDeep, uFoam, clamp(foam + (1.0 - r) * 0.12, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const geo = new THREE.CircleGeometry(radius, 32).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.name = 'fountain:water';
  return m;
}

/** Fountain spray as a small Points cloud. Exported for the lab. */
export function fountainSpray(count = 220): THREE.Points {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) seeds[i] = (i * 0.618034) % 1;
  geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
  const mat = new THREE.PointsMaterial({ color: EXTENDED.WATER_FOAM, size: 0.1, transparent: true, opacity: 0.6, depthWrite: false });
  const p = new THREE.Points(geo, mat);
  p.name = 'fountain:spray';
  p.frustumCulled = false;
  return p;
}
