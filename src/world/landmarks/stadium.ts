import * as THREE from 'three';
import { GOLD_A, GOLD_A_SPEC, LM_COLORS as C } from '../../config/landmarks';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { floodFrameUniform, floodSizeUniform, floodUniform, nightUniform, patch } from '../../engine/materials';
import type { Poly } from '../geom';
import { toLocal } from '../projection';
import { LandmarkKit, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Mountain America Stadium (Sun Devil Stadium, 1958; 2014-2019 renovation by HNTB / Gould Evans) and the "A"
 * on Tempe (Hayden) Butte.
 * Sources: https://en.wikipedia.org/wiki/Sun_Devil_Stadium (lower bowl, loge, upper deck; north end zone upper
 * deck removed 2013, upper-deck sections removed 2015; west lower bowl and loge rebuilt 2016; north end-zone
 * athletic facility and video board 2017; standing-only sun deck on the north side; a planned roof was dropped),
 * https://en.wikipedia.org/wiki/Tempe_Butte (east side of the butte excavated for the stadium in 1958; the "A"
 * is reinforced concrete, gold, whitewashed each year), https://fronterasdesk.org/node/39042 (A: 55 x 60 ft),
 * https://www.hntb.com/projects/mountain-america-stadium-renovation-and-expansion/.
 * The bowl's centre, size and its ~11 degree tilt from north are fitted to the OpenStreetMap outline. No roof.
 */

/** Field-local frame fitted to the OSM outline: centre offset from the landmark point and yaw (radians). */
export const STADIUM_FRAME = { dx: 6.0, dz: -33.5, yaw: -0.191 };
/** Real field elevation 1,160 ft (353.6 m) against the terrain origin of 354.43 m. */
export const REAL_FIELD_Y = -0.8;
const A0 = 34, B0 = 66; // inner bowl boundary half-axes (field 48.8 x 109.7 m plus sidelines)
const EXP = 0.5; // superellipse exponent 2/n with n = 4 (rounded rectangle)

/**
 * Where the bowl sits, for terrain shaping: flatten heightAt to `y` inside the ellipse
 * (cx, cz, half-axes rx, rz, rotated by yaw) and the stadium reads as dug into the saddle.
 */
export function stadiumCarve(lmX: number, lmZ: number): { cx: number; cz: number; yaw: number; rx: number; rz: number; y: number } {
  return { cx: lmX + STADIUM_FRAME.dx, cz: lmZ + STADIUM_FRAME.dz, yaw: STADIUM_FRAME.yaw, rx: A0 + 30, rz: B0 + 24, y: REAL_FIELD_Y };
}

/** Collects quads in three colour classes and orients each triangle to a wanted normal. */
class QuadSink {
  readonly sets = new Map<string, number[]>();
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private n = new THREE.Vector3();
  quad(key: string, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, want: THREE.Vector3): void {
    let arr = this.sets.get(key);
    if (!arr) { arr = []; this.sets.set(key, arr); }
    for (const [u, v, w] of [[p0, p1, p2], [p0, p2, p3]]) {
      this.n.crossVectors(this.a.subVectors(v, u), this.b.subVectors(w, u));
      if (this.n.lengthSq() < 1e-10) continue;
      if (this.n.dot(want) >= 0) arr.push(u.x, u.y, u.z, v.x, v.y, v.z, w.x, w.y, w.z);
      else arr.push(u.x, u.y, u.z, w.x, w.y, w.z, v.x, v.y, v.z);
    }
  }
  geometry(key: string): THREE.BufferGeometry | null {
    const arr = this.sets.get(key);
    if (!arr?.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
    g.computeVertexNormals();
    return g;
  }
}

export function buildStadium({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const kit = new LandmarkKit();
  const conc = kit.s('concrete'), metal = kit.s('metal');
  const F = new THREE.Vector2(lm.x + STADIUM_FRAME.dx, lm.z + STADIUM_FRAME.dz);
  const yaw = STADIUM_FRAME.yaw;
  const ex = new THREE.Vector2(Math.cos(yaw), -Math.sin(yaw)); // local +x (east-ish)
  const ez = new THREE.Vector2(Math.sin(yaw), Math.cos(yaw)); // local +z (south-ish)
  const W = (lx: number, lz: number): [number, number] => [F.x + ex.x * lx + ez.x * lz, F.y + ex.y * lx + ez.y * lz];
  const V = (lx: number, lz: number, y: number) => { const [x, z] = W(lx, lz); return new THREE.Vector3(x, y, z); };

  // Field level: the real field is ~0.8 m below the origin, but the 28 m terrain grid smooths the
  // bowl into a hump, so sit the field on the highest terrain under it (see stadiumCarve for the fix).
  let fieldY = REAL_FIELD_Y;
  for (let i = -3; i <= 3; i++) for (let j = -6; j <= 6; j++) {
    const [x, z] = W(i * 10, j * 10.5);
    fieldY = Math.max(fieldY, heightAt(x, z) + 0.15);
  }

  // Superellipse ring point at parameter phi (0 = local east, pi/2 = local south), offset d outward
  const ringXZ = (phi: number, d: number): [number, number] => {
    const c = Math.cos(phi), s = Math.sin(phi);
    return [(A0 + d) * Math.sign(c) * Math.abs(c) ** EXP, (B0 + d) * Math.sign(s) * Math.abs(s) ** EXP];
  };
  const P = (phi: number, d: number, y: number) => { const [lx, lz] = ringXZ(phi, d); return V(lx, lz, y); };
  const inward = (phi: number) => { const [lx, lz] = ringXZ(phi, 0); const [ox, oz] = ringXZ(phi, 10); const w = V(lx, lz, 0).sub(V(ox, oz, 0)); return w.normalize(); };
  const UP = new THREE.Vector3(0, 1, 0);

  // ---- Field: striped grass, white yard lines, maroon end zones, gold midfield disc ----
  const grass = kit.s('grass');
  const [fcx, fcz] = W(0, 0);
  const lowAround = Math.min(heightAt(fcx, fcz), ...[0, 1, 2, 3].map((k) => { const [x, z] = W(Math.cos(k * 1.57) * 70, Math.sin(k * 1.57) * 100); return heightAt(x, z); }));
  conc.box(A0 * 2 + 2, fieldY - lowAround + 3, B0 * 2 + 2, fcx, lowAround - 3, fcz, C.STADIUM_CONCRETE, { rotY: yaw }); // pad under the field
  for (let i = -12; i < 12; i++) {
    const lz = (i + 0.5) * 4.572;
    const [x, z] = W(0, lz);
    grass.box(A0 * 2 - 0.5, 0.12, 4.572, x, fieldY, z, i % 2 ? C.FIELD_GRASS : C.FIELD_STRIPE, { rotY: yaw });
  }
  for (const s of [-1, 1]) {
    const [x, z] = W(0, s * (B0 - 3.5));
    grass.box(A0 * 2 - 0.5, 0.12, 7, x, fieldY, z, C.FIELD_GRASS, { rotY: yaw });
    const [ex2, ez2] = W(0, s * 50.3);
    kit.s('plain').box(48.8, 0.13, 9.14, ex2, fieldY + 0.01, ez2, C.SEAT_MAROON, { rotY: yaw });
    const [bx, bz] = W(0, s * 45.72);
    kit.s('plain').box(48.8, 0.135, 0.12, bx, fieldY + 0.02, bz, C.A_WHITE, { rotY: yaw });
  }
  for (let i = -10; i <= 10; i++) {
    const [x, z] = W(0, i * 4.572);
    kit.s('plain').box(48.8, 0.135, 0.12, x, fieldY + 0.02, z, C.A_WHITE, { rotY: yaw });
  }
  for (const sx of [-1, 1]) { const [x, z] = W(sx * 24.4, 0); kit.s('plain').box(0.12, 0.135, 109.7, x, fieldY + 0.02, z, C.A_WHITE, { rotY: yaw }); }
  kit.s('plain').cylinder(4.6, 4.6, 0.14, fcx, fieldY + 0.07, fcz, C.SEAT_GOLD, { segments: 28 });
  kit.s('plain').cylinder(3.2, 3.2, 0.15, fcx, fieldY + 0.075, fcz, C.SEAT_MAROON, { segments: 28 });

  // ---- Seating tiers ----
  const sink = new QuadSink();
  const N = 112;
  const phiAt = (i: number) => (i / N) * Math.PI * 2;
  const southTunnel = (phi: number) => Math.abs(Math.atan2(Math.sin(phi - Math.PI / 2), Math.cos(phi - Math.PI / 2))) < 0.075;
  const northEnd = (phi: number) => Math.abs(Math.atan2(Math.sin(phi + Math.PI / 2), Math.cos(phi + Math.PI / 2))) < 0.62;
  const groundAt = (phi: number, d: number) => { const p = P(phi, d, 0); return heightAt(p.x, p.z); };

  /**
   * One tier swept over angles [i0, i1): rows of (concrete walk, maroon seat riser, maroon seat top),
   * a front wall down to `frontBottom`, a back wall down to the ground (or a soffit for a deck),
   * and end caps where the sweep stops.
   */
  const tier = (i0: number, i1: number, o: { d0: number; depth: (phi: number) => number; y0: number; rise: number; rows: (phi: number) => number; frontBottom: number; deck?: boolean; aisleEvery?: number; tunnel?: (phi: number) => boolean }) => {
    const prof = (phi: number) => {
      const rows = o.rows(phi), T = o.depth(phi) / rows;
      return { rows, T, top: o.y0 + rows * o.rise, dEnd: o.d0 + o.depth(phi) };
    };
    for (let i = i0; i < i1; i++) {
      const a = phiAt(i), b = phiAt(i + 1), m = (a + b) / 2;
      const pa = prof(a), pb = prof(b);
      const rows = Math.min(pa.rows, pb.rows);
      const aisle = o.aisleEvery ? i % o.aisleEvery === 0 : false;
      const tunnel = o.tunnel?.(m) ?? false;
      const startRow = tunnel ? 9 : 0;
      for (let r = startRow; r < rows; r++) {
        const y = o.y0 + r * o.rise;
        const sA0 = o.d0 + r * pa.T, sA1 = sA0 + 0.42 * pa.T, sA2 = sA0 + pa.T;
        const sB0 = o.d0 + r * pb.T, sB1 = sB0 + 0.42 * pb.T, sB2 = sB0 + pb.T;
        sink.quad('walk', P(a, sA0, y), P(b, sB0, y), P(b, sB1, y), P(a, sA1, y), UP);
        sink.quad(aisle ? 'walk' : 'seat', P(a, sA1, y), P(b, sB1, y), P(b, sB1, y + o.rise), P(a, sA1, y + o.rise), inward(m));
        sink.quad(aisle ? 'walk' : 'seat', P(a, sA1, y + o.rise), P(b, sB1, y + o.rise), P(b, sB2, y + o.rise), P(a, sA2, y + o.rise), UP);
      }
      const yS = o.y0 + startRow * o.rise;
      // front wall (field-side)
      sink.quad('wall', P(a, o.d0 + startRow * pa.T, o.frontBottom), P(b, o.d0 + startRow * pb.T, o.frontBottom), P(b, o.d0 + startRow * pb.T, yS), P(a, o.d0 + startRow * pa.T, yS), inward(m));
      if (startRow > 0) {
        // tunnel mouth: dark recess with a lintel over it
        sink.quad('dark', P(a, o.d0 + 6, o.frontBottom), P(b, o.d0 + 6, o.frontBottom), P(b, o.d0 + 6, yS), P(a, o.d0 + 6, yS), inward(m));
      }
      // concourse strip behind the top row, back wall / soffit
      const topA = o.y0 + pa.rows * o.rise, topB = o.y0 + pb.rows * o.rise;
      sink.quad('walk', P(a, pa.dEnd, topA), P(b, pb.dEnd, topB), P(b, pb.dEnd + 4, topB), P(a, pa.dEnd + 4, topA), UP);
      const out = inward(m).negate();
      sink.quad('wall', P(a, pa.dEnd + 4, topA), P(b, pb.dEnd + 4, topB), P(b, pb.dEnd + 4, topB + 1.2), P(a, pa.dEnd + 4, topA + 1.2), out);
      sink.quad('wall', P(a, pa.dEnd + 4, topA + 1.2), P(b, pb.dEnd + 4, topB + 1.2), P(b, pb.dEnd + 3.7, topB + 1.2), P(a, pa.dEnd + 3.7, topA + 1.2), UP);
      if (o.deck) {
        const fy = o.frontBottom;
        sink.quad('wall', P(a, o.d0, fy), P(b, o.d0, fy), P(b, pb.dEnd + 4, topB - 3), P(a, pa.dEnd + 4, topA - 3), UP.clone().negate());
        sink.quad('wall', P(a, pa.dEnd + 4, topA - 3), P(b, pb.dEnd + 4, topB - 3), P(b, pb.dEnd + 4, topB), P(a, pa.dEnd + 4, topA), out);
      } else {
        const gA = Math.min(groundAt(a, pa.dEnd + 4), fieldY) - 1.5, gB = Math.min(groundAt(b, pb.dEnd + 4), fieldY) - 1.5;
        sink.quad('wall', P(a, pa.dEnd + 4, gA), P(b, pb.dEnd + 4, gB), P(b, pb.dEnd + 4, topB), P(a, pa.dEnd + 4, topA), out);
      }
    }
    // end caps when the sweep does not close
    if (i1 - i0 < N) {
      for (const [i, sgn] of [[i0, -1], [i1, 1]] as const) {
        const phi = phiAt(i), p = prof(phi);
        const t = P(phi + 0.01 * sgn, 0, 0).sub(P(phi, 0, 0)).normalize();
        const bottom = o.deck ? o.frontBottom : Math.min(groundAt(phi, p.dEnd), fieldY) - 1.5;
        for (let r = 0; r <= p.rows; r++) {
          const s0 = r === 0 ? o.d0 : o.d0 + r * p.T - p.T, s1 = r === p.rows ? p.dEnd + 4 : o.d0 + r * p.T;
          const y = o.y0 + r * o.rise;
          const b0 = o.deck ? THREE.MathUtils.lerp(o.frontBottom, p.top - 3, (s0 - o.d0) / (p.dEnd + 4 - o.d0)) : bottom;
          const b1 = o.deck ? THREE.MathUtils.lerp(o.frontBottom, p.top - 3, (s1 - o.d0) / (p.dEnd + 4 - o.d0)) : bottom;
          sink.quad('wall', P(phi, s0, b0), P(phi, s1, b1), P(phi, s1, y), P(phi, s0, y), t);
        }
      }
    }
  };

  // Lower bowl all the way round (thin at the north end, where the sun deck and the athletic facility sit)
  const sideW = (phi: number) => Math.abs(Math.cos(phi));
  tier(0, N, {
    d0: 0, y0: fieldY + 1.6, rise: 0.44, frontBottom: fieldY,
    depth: (phi) => (northEnd(phi) ? 9 : 22 + 8 * sideW(phi)),
    rows: (phi) => (northEnd(phi) ? 10 : 32),
    aisleEvery: 7, tunnel: southTunnel,
  });
  const lowerTop = fieldY + 1.6 + 32 * 0.44;
  // East upper deck (kept after the 2015 removals), cantilevered over the concourse
  const eastI0 = Math.round(N * -0.11), eastI1 = Math.round(N * 0.11);
  tier(eastI0 + N, eastI1 + N, {
    d0: 33, y0: lowerTop + 5.5, rise: 0.62, frontBottom: lowerTop + 3.2,
    depth: () => 22, rows: () => 26, deck: true, aisleEvery: 6,
  });

  // Turn the quad sets into geometry
  const I = new THREE.Matrix4();
  for (const [key, color] of [['walk', C.STADIUM_CONCRETE], ['wall', C.STADIUM_CONCRETE]] as const) {
    const g = sink.geometry(key);
    if (g) { conc.add(g, I, color); g.dispose(); }
  }
  for (const [key, color] of [['seat', C.SEAT_MAROON], ['dark', C.VIDEO_BOARD]] as const) {
    const g = sink.geometry(key);
    if (g) { kit.s('plain').add(g, I, color); g.dispose(); }
  }
  // gold fascia band on the upper deck front
  for (let i = eastI0; i < eastI1; i++) {
    const a = phiAt(i), b = phiAt(i + 1);
    const pa = P(a, 32.8, lowerTop + 4.2), pb = P(b, 32.8, lowerTop + 4.2);
    kit.s('plain').segment(pa, pb, 0.15, 1.0, C.SEAT_GOLD);
  }

  // West: the rebuilt loge / suites and press tower, glass toward the field, built against cut bedrock
  const westI0 = Math.round(N * 0.39), westI1 = Math.round(N * 0.61);
  const towerSink = new QuadSink();
  const tFront = 31.5, tBack = 46, tTop = lowerTop + 24;
  const bands: [number, number, boolean][] = [[lowerTop + 0.5, lowerTop + 4.5, true], [lowerTop + 4.5, lowerTop + 5.6, false], [lowerTop + 5.6, lowerTop + 9.6, true], [lowerTop + 9.6, lowerTop + 10.7, false], [lowerTop + 10.7, lowerTop + 15.5, true], [lowerTop + 15.5, tTop, false]];
  for (let i = westI0; i < westI1; i++) {
    const a = phiAt(i), b = phiAt(i + 1), m = (a + b) / 2;
    const inw = inward(m);
    for (const [y0, y1, glass] of bands) towerSink.quad(glass ? 'glass' : 'wall', P(a, tFront, y0), P(b, tFront, y0), P(b, tFront, y1), P(a, tFront, y1), inw);
    towerSink.quad('wall', P(a, tFront - 1.5, tTop), P(b, tFront - 1.5, tTop), P(b, tBack, tTop), P(a, tBack, tTop), UP); // roof with overhang
    towerSink.quad('wall', P(a, tFront - 1.5, tTop - 0.8), P(b, tFront - 1.5, tTop - 0.8), P(b, tFront - 1.5, tTop), P(a, tFront - 1.5, tTop), inw);
    towerSink.quad('wall', P(a, tFront - 1.5, tTop - 0.8), P(b, tFront - 1.5, tTop - 0.8), P(b, tFront, tTop - 0.8), P(a, tFront, tTop - 0.8), UP.clone().negate());
    const gA = Math.min(groundAt(a, tBack), fieldY) - 1, gB = Math.min(groundAt(b, tBack), fieldY) - 1;
    towerSink.quad('wall', P(a, tBack, gA), P(b, tBack, gB), P(b, tBack, tTop), P(a, tBack, tTop), inw.clone().negate());
  }
  for (const [i, sgn] of [[westI0, -1], [westI1, 1]] as const) {
    const phi = phiAt(i);
    const t = P(phi + 0.01 * sgn, 0, 0).sub(P(phi, 0, 0)).normalize();
    towerSink.quad('wall', P(phi, tFront, lowerTop), P(phi, tBack, lowerTop), P(phi, tBack, tTop), P(phi, tFront, tTop), t);
  }
  const tw = towerSink.geometry('wall');
  if (tw) { conc.add(tw, I, C.STADIUM_CONCRETE); tw.dispose(); }
  const tg = towerSink.geometry('glass');
  if (tg) { kit.glassGeom(tg, 0, 0, 0, 0.35); tg.dispose(); }

  // Cut bedrock rising behind the west stands (the butte's east side was excavated in 1958)
  const rock = kit.s('rocky');
  for (let i = Math.round(N * 0.3); i < Math.round(N * 0.7); i++) {
    const phi = phiAt(i + 0.5);
    const d = i >= westI0 && i < westI1 ? tBack + 2.5 : 30 + 8 * sideW(phi) + 7;
    const p = P(phi, d, 0);
    const tH = heightAt(p.x, p.z);
    const top = Math.max(tH + 1.2, lowerTop - 2 + ((i * 53) % 7) * 0.6);
    const bottom = Math.min(tH, fieldY) - 1;
    const chord = P(phiAt(i), d, 0).distanceTo(P(phiAt(i + 1), d, 0));
    const face = inward(phi);
    rock.box(chord + 1.2, top - bottom, 4 + ((i * 31) % 5) * 0.4, p.x, bottom, p.z, i % 3 ? C.BUTTE_ROCK_CUT : C.BUTTE_ROCK, { rotY: Math.atan2(face.x, face.z), rotX: (((i * 17) % 5) - 2) * 0.03 });
  }

  // North end: athletic performance facility with the sun deck on its roof and the video board above
  const nb = (lx: number, lz: number) => W(lx, lz);
  const [nx, nz] = nb(0, -(B0 + 17));
  const nH = 14;
  const nBase = Math.min(fieldY, heightAt(nx, nz)) - 0.5;
  conc.box(78, fieldY + nH - nBase, 16, nx, nBase, nz, C.STADIUM_CONCRETE, { rotY: yaw });
  for (let f = 0; f < 3; f++) {
    for (const s of [-1, 1]) {
      const [gx, gz] = nb(0, -(B0 + 17) + s * 8.05);
      kit.glass(74, 3.2, 0.12, gx, fieldY + 0.6 + f * 4.4, gz, 0.2 + f * 0.25, { rotY: yaw });
    }
  }
  metal.box(78.4, 1.1, 0.25, nx, fieldY + nH, nz + 0, C.PANEL_METAL, { rotY: yaw }); // sun-deck rail line
  const [vx, vz] = nb(0, -(B0 + 21));
  const vy = fieldY + nH + 1.2;
  metal.box(38, 15.5, 2.2, vx, vy, vz, C.VIDEO_BOARD, { rotY: yaw });
  for (const s of [-1, 1]) { const [px, pz] = nb(s * 12, -(B0 + 21)); metal.box(1.6, 3, 1.6, px, fieldY + nH, pz, C.PANEL_DARK, { rotY: yaw }); }
  const [sx, sz] = nb(0, -(B0 + 21) + 1.15);
  kit.glow(35, 11.5, 0.12, sx, vy + 1.8, sz, C.SEAT_MAROON, { rotY: yaw });
  kit.glow(35, 1.6, 0.14, sx, vy + 13.4, sz, C.SEAT_GOLD, { rotY: yaw });
  kit.glow(12, 6, 0.15, sx, vy + 4.6, sz, C.SEAT_GOLD, { rotY: yaw }); // score panel

  // LED light banks on the east deck rim and the west tower roof (no stadium roof). Housings and masts go in
  // the merged metal channel; the fixture lenses are one mesh of their own (1 draw call)
  // whose glow follows the time of day and game day (updateFloodlights).
  const lenses: THREE.BufferGeometry[] = [];
  const lensBox = new THREE.BoxGeometry(1.25, 0.85, 0.12);
  const lm4 = new THREE.Matrix4(), lq = new THREE.Quaternion(), le = new THREE.Euler(0, 0, 0, 'YXZ');
  for (const [phi, d, y] of [[-0.25, 60, lowerTop + 5.5 + 26 * 0.62 + 1.2], [0.25, 60, lowerTop + 5.5 + 26 * 0.62 + 1.2], [Math.PI - 0.2, 40, tTop], [Math.PI + 0.2, 40, tTop]] as const) {
    const p = P(phi, d, y);
    // aim the bank at the field centre: yaw toward it, pitched down by the drop over the distance
    const to = new THREE.Vector3(fcx - p.x, 0, fcz - p.z);
    const dist = to.length();
    to.normalize();
    const ry = Math.atan2(to.x, to.z);
    const pitch = Math.atan2(y + 9.5 - fieldY, dist) * 0.8;
    metal.box(0.5, 9, 0.5, p.x, y, p.z, C.PANEL_DARK, { rotY: ry });
    metal.box(10, 4.4, 0.6, p.x, y + 7.3, p.z, C.PANEL_DARK, { rotY: ry, rotX: pitch });
    // 7 x 4 LED fixtures on the field side of the frame
    le.set(pitch, ry, 0);
    lq.setFromEuler(le);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(lq), up = new THREE.Vector3(0, 1, 0).applyQuaternion(lq), fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(lq);
    const c0 = new THREE.Vector3(p.x, y + 7.3 + 2.2, p.z).addScaledVector(fwd, 0.36);
    for (let i = 0; i < 7; i++) for (let j = 0; j < 4; j++) {
      const c = c0.clone().addScaledVector(right, (i - 3) * 1.38).addScaledVector(up, (j - 1.5) * 1.0);
      lenses.push(lensBox.clone().applyMatrix4(lm4.compose(c, lq, new THREE.Vector3(1, 1, 1))));
    }
  }
  lensBox.dispose();

  // Collision: the bowl ring (tunnel gaps at both ends), the north facility, the west tower
  const footprints: Poly[] = [];
  for (let i = 0; i < N; i++) {
    const a = phiAt(i), b = phiAt(i + 1), m = (a + b) / 2;
    if (southTunnel(m) || Math.abs(Math.atan2(Math.sin(m + Math.PI / 2), Math.cos(m + Math.PI / 2))) < 0.06) continue;
    const dEnd = (northEnd(m) ? 9 : 22 + 8 * sideW(m)) + 4;
    const q = [P(a, 0.3, 0), P(b, 0.3, 0), P(b, dEnd, 0), P(a, dEnd, 0)];
    footprints.push(q.map((v) => [v.x, v.z]) as Poly);
  }
  for (let i = westI0; i < westI1; i++) {
    const q = [P(phiAt(i), tFront, 0), P(phiAt(i + 1), tFront, 0), P(phiAt(i + 1), tBack, 0), P(phiAt(i), tBack, 0)];
    footprints.push(q.map((v) => [v.x, v.z]) as Poly);
  }
  for (const s of [-1, 1]) {
    const q = [nb(s * 3, -(B0 + 9)), nb(s * 39, -(B0 + 9)), nb(s * 39, -(B0 + 25)), nb(s * 3, -(B0 + 25))];
    footprints.push(q as Poly);
  }

  const group = kit.build('stadium');
  group.add(buildGoldA(heightAt));
  const lensGeo = mergeGeometries(lenses, false);
  lenses.forEach((g) => g.dispose());
  if (lensGeo) {
    const heads = new THREE.Mesh(lensGeo, floodLensMaterial);
    heads.name = 'stadium:floodlights';
    group.add(heads);
  }
  // the flood pool covers the pitch and the stands, in the bowl's own frame
  floodFrameUniform.value.set(fcx, fcz, ex.x, ex.y);
  floodSizeUniform.value.set(A0 + 38, B0 + 24, fieldY, 46);
  floodLights.level = 0;
  floodLights.night = -1;
  return { id: lm.id, group, footprints, update: (dt) => updateFloodlights(dt) };
}

// ---------------------------------------------------------------------------
// Floodlights
// ---------------------------------------------------------------------------

/**
 * Mountain America Stadium is lit by white LED banks on its light standards; for night games the pitch reads
 * bright white-green on TV while the "A" on the butte glows gold above the west stands. Here the banks are
 * emissive lenses (bloom picks them up) and the light on the pitch and stands is the flood pool in
 * materials.ts: no real lights, no shadow maps.
 *  - day: off;
 *  - dusk and night: on at a low "practice" level, so the pitch reads as a dim lit field;
 *  - game day (?gameday=1 or G) at dusk and night: full power.
 */
export const FLOOD_LEVELS = { practice: 0.24, game: 1.15, lensPractice: 1.6, lensGame: 7.5 } as const;
const floodLights = { gameDay: false, level: 0, night: -1 };
const lensUniform = { value: 0 };
/** "A" floodlight strength (its emissive per unit night), brighter on game day. */
const aLitUniform = { value: 0.55 };

export function setStadiumGameDay(on: boolean): void { floodLights.gameDay = on; }
export function stadiumGameDay(): boolean { return floodLights.gameDay; }

/** Target flood strength for a night amount (0 day .. 1 night) and game day. */
export function floodTarget(night: number, gameDay: boolean): number {
  const dark = THREE.MathUtils.smoothstep(night, 0.3, 0.6);
  return dark * (gameDay ? FLOOD_LEVELS.game : FLOOD_LEVELS.practice);
}

/** Lens glow for a flood level: fades in up to the practice level, then rises to full game-day glare. */
export function lensLevel(level: number): number {
  const { practice, game, lensPractice, lensGame } = FLOOD_LEVELS;
  if (level <= practice) return (Math.max(0, level) / practice) * lensPractice;
  return THREE.MathUtils.lerp(lensPractice, lensGame, Math.min(1, (level - practice) / (game - practice)));
}

function updateFloodlights(dt: number): void {
  const target = floodTarget(nightUniform.value, floodLights.gameDay);
  // LED banks are instant-on: follow a lighting preset change at once, but bring the game-day switch up
  // over about a second so it reads as the banks firing
  if (nightUniform.value !== floodLights.night) { floodLights.night = nightUniform.value; floodLights.level = target; }
  floodLights.level += (target - floodLights.level) * Math.min(1, dt * 3);
  if (Math.abs(target - floodLights.level) < 1e-3) floodLights.level = target;
  floodUniform.value = floodLights.level;
  lensUniform.value = lensLevel(floodLights.level);
  aLitUniform.value = floodLights.gameDay ? 0.95 : 0.55;
}

/** LED fixture lenses: pale grey glass by day, cool white light (above the bloom threshold) when on. */
const floodLensMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color('#c9cdd2'), roughness: 0.25, metalness: 0.1 });
patch(floodLensMaterial, {
  key: 'asu-flood-lens',
  uniforms: { uLens: lensUniform },
  fragmentDecl: 'uniform float uLens;',
  emissive: 'totalEmissiveRadiance += uFloodColor * uLens * (0.35 + 0.65 * max(dot(normal, normalize(vViewPosition)), 0.0));',
});

// ---------------------------------------------------------------------------
// The "A" on Tempe Butte
// ---------------------------------------------------------------------------

const A_COLORS = { gold: new THREE.Color(C.A_GOLD), white: new THREE.Color(C.A_WHITE) };

/** Painted reinforced concrete: smooth paint with faint wear, floodlit at night. One draw call. */
export const goldAMaterial = new THREE.MeshStandardMaterial({ color: A_COLORS[GOLD_A_SPEC.paint].clone(), roughness: 0.62, metalness: 0 });
patch(goldAMaterial, {
  key: 'asu-goldA',
  diffuse: /* glsl */ `
  {
    float wear = asuFbm(vWPos.xz * 0.9 + vWPos.y * 0.6);
    float drip = asuNoise(vec2(vWPos.x * 2.3 + vWPos.z * 1.7, vWPos.y * 0.35));
    diffuseColor.rgb *= 0.9 + wear * 0.14 - smoothstep(0.75, 0.95, drip) * 0.08 * uDetail;
  }`,
  uniforms: { uALit: aLitUniform },
  fragmentDecl: 'uniform float uALit;',
  emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uNight * uALit;',
});

/** Repaint the "A": gold most of the year, white after the freshman whitewash. */
export function setGoldAPaint(paint: 'gold' | 'white'): void {
  goldAMaterial.color.copy(A_COLORS[paint]);
}

/** Letter outline in its own plane: x right, y up the slope, base at y = 0. */
export function goldAShape(): THREE.Shape {
  const { height: H, width: Wd, stroke } = GOLD_A_SPEC;
  const k = (Wd / 2 - stroke * 0.55) / H; // slant of the outer edges (flat top, 1.1 strokes wide)
  const legBase = stroke / Math.cos(Math.atan(k)); // horizontal leg width that gives the stroke normal to the edge
  const inner = (y: number) => Wd / 2 - legBase - k * y; // inner edge x at height y
  const cb0 = H * 0.22, cb1 = cb0 + stroke * 0.72; // crossbar
  const apex = (Wd / 2 - legBase) / k; // where the inner edges meet
  const s = new THREE.Shape();
  s.moveTo(-Wd / 2, 0);
  s.lineTo(-inner(0), 0);
  s.lineTo(-inner(cb0), cb0);
  s.lineTo(inner(cb0), cb0);
  s.lineTo(inner(0), 0);
  s.lineTo(Wd / 2, 0);
  s.lineTo(Wd / 2 - k * H, H);
  s.lineTo(-(Wd / 2 - k * H), H);
  s.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-inner(cb1), cb1);
  hole.lineTo(0, Math.min(apex, H - stroke * 0.9));
  hole.lineTo(inner(cb1), cb1);
  hole.closePath();
  s.holes.push(hole);
  return s;
}

/** Fit a plane to the terrain under the letter: returns origin height, slope normal and the worst misfit. */
function fitSlope(heightAt: (x: number, z: number) => number, x: number, z: number, r: number) {
  let sx = 0, sz = 0, sxx = 0, szz = 0, sxz = 0, sh = 0, shx = 0, shz = 0, n = 0;
  const pts: [number, number, number][] = [];
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    const dx = (i / 3) * r, dz = (j / 3) * r, h = heightAt(x + dx, z + dz);
    pts.push([dx, dz, h]);
    sx += dx; sz += dz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; sh += h; shx += h * dx; shz += h * dz; n++;
  }
  // symmetric grid: sx = sz = sxz = 0, so the least-squares plane separates
  const gx = shx / sxx, gz = shz / szz, h0 = sh / n;
  void sx; void sz; void sxz;
  let above = 0, below = 0; // terrain above / below the fitted plane
  for (const [dx, dz, h] of pts) {
    const r = h - (h0 + gx * dx + gz * dz);
    above = Math.max(above, r); below = Math.max(below, -r);
  }
  return { h0, gx, gz, above, below };
}

/**
 * The 1955 concrete "A": a bevelled slab GOLD_A_SPEC.relief proud of the slope and sunk GOLD_A_SPEC.embed
 * (more where the coarse terrain is uneven), upright for viewers below, its top pointing straight up the slope.
 */
export function buildGoldA(heightAt: (x: number, z: number) => number): THREE.Mesh {
  const spec = GOLD_A_SPEC;
  const a = toLocal(GOLD_A.lat, GOLD_A.lon);
  const fit = fitSlope(heightAt, a.x, a.z, spec.width * 0.6);
  // Lift the plane over any bump so the face stays GOLD_A_SPEC.relief proud everywhere, and sink the
  // slab past any dip so it never floats.
  const embed = spec.embed + fit.above + fit.below;
  const depth = embed + spec.relief - spec.bevel;
  const geo = new THREE.ExtrudeGeometry(goldAShape(), { depth, bevelEnabled: true, bevelThickness: spec.bevel, bevelSize: spec.bevel * 0.8, bevelSegments: 2, curveSegments: 1 });
  geo.translate(0, -spec.height / 2, -embed); // centre the letter on the anchor, sink the slab
  // Basis: n = slope normal, u = straight up the slope, r = u x n (viewer's right when looking uphill)
  const n = new THREE.Vector3(-fit.gx, 1, -fit.gz).normalize();
  const g2 = Math.hypot(fit.gx, fit.gz);
  const u = g2 > 1e-4 ? new THREE.Vector3(fit.gx / g2, g2, fit.gz / g2).normalize() : new THREE.Vector3(0, 0, -1);
  u.addScaledVector(n, -u.dot(n)).normalize();
  const r = new THREE.Vector3().crossVectors(u, n).normalize();
  const m = new THREE.Matrix4().makeBasis(r, u, n).setPosition(a.x, fit.h0 + fit.above, a.z);
  geo.applyMatrix4(m);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, goldAMaterial);
  mesh.name = 'stadium:goldA';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.aSpec = { ...spec, embed, depth: depth + spec.bevel * 2 };
  return mesh;
}
