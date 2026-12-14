import * as THREE from 'three';
import { GOLD_A, GOLD_A_SPEC, LM_COLORS as C } from '../../config/landmarks';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { floodFrameUniform, floodSizeUniform, floodUniform, nightUniform, patch } from '../../engine/materials';
import { MeshBuilder, UNIT_BOX } from '../../engine/meshBuilder';
import type { Poly } from '../geom';
import { toLocal } from '../projection';
import { LandmarkKit, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Mountain America Stadium (Sun Devil Stadium, 1958; 2014-2019 renovation by HNTB / Gould Evans) and the "A"
 * on Tempe (Hayden) Butte.
 * Sources: https://en.wikipedia.org/wiki/Sun_Devil_Stadium and https://stadiumdb.com (2015 south end, 2016 west
 * lower bowl and club, 2017 north Student-Athlete Facility with sun deck and north video board, 2018 east lower bowl;
 * the planned shade roof was dropped), https://cfo.asu.edu stadium phase pages, https://www.hntb.com (360-degree
 * concourse), 2021 photos on Wikimedia Commons (grey aluminium benches and grey chairbacks with gold club rows,
 * west tower of stacked white boxes with the press box on top and light banks on its roof, Carson building with
 * "ARIZONA STATE UNIVERSITY" and two boards on posts at the south end, "SUN DEVILS" / "ARIZONA STATE" end zones and
 * the pitchfork at midfield), https://en.wikipedia.org/wiki/Tempe_Butte (east side of the butte excavated for the
 * stadium in 1958; the "A" is reinforced concrete, gold, whitewashed each year), https://fronterasdesk.org/node/39042.
 * The bowl's centre, size and its ~11 degree tilt from north are fitted to the OpenStreetMap outline and the 2021
 * overhead image. No roof.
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

/** Local albedos for the renovated stadium (photos 2021: grey seats, white/light concrete, maroon only in signage). */
const SD = {
  concrete: '#d2cdc4', // light precast concrete
  white: '#ecebe6', // white metal panels of the west tower and the end buildings
  greyPanel: '#b9b6b0', // grey metal panels (Carson, north facility)
  walk: '#cdc9c1', // concrete treads, concourses and aisle stairs
  aisle: '#dedad2',
  riser: '#8a9096', // riser faces between rows
  bench: '#b3b8bd', // aluminium benches
  chair: '#a3a9af', // grey chairbacks
  chairBack: '#8c9299',
  goldSeat: '#f5b30f',
  maroon: '#8c1d40',
  gold: '#ffc627',
  grass: '#3f7d32',
  stripe: '#356e2a',
  apron: '#24594a', // teal-green turf around the field
  line: '#f3f3ee',
  lineGlow: '#dcdcd6', // field paint, slightly dimmed so it does not bloom at night
  goldGlow: '#f0b81f',
  maroonGlow: '#7a1a38',
  dark: '#17191d',
  board: '#0f1013',
  screen: '#5a1a2b',
  steel: '#8d9298',
  steelDark: '#454a50',
  lamp: '#f7f3e6',
  red: '#b3222c',
};

/** 5 x 7 block letters for the field and building lettering (rows top to bottom). */
const GLYPHS: Record<string, string[]> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  C: ['.####', '#....', '#....', '#....', '#....', '#....', '.####'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '#####'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  N: ['#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  Y: ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'],
  Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  4: ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
};

/** Horizontal pixel runs of a string, centred on x = 0, rows from y = 0 (bottom) to 7 * pxH (top). */
function textRuns(str: string, pxW: number, pxH: number): { cx: number; cy: number; w: number; h: number }[] {
  const adv = (ch: string) => (ch === ' ' ? 4 : 6);
  let total = -1;
  for (const ch of str) total += adv(ch);
  const runs: { cx: number; cy: number; w: number; h: number }[] = [];
  let x = -total / 2;
  for (const ch of str) {
    const g = GLYPHS[ch];
    if (g) {
      g.forEach((row, k) => {
        let c = 0;
        while (c < 5) {
          if (row[c] !== '#') { c++; continue; }
          let e = c;
          while (e < 5 && row[e] === '#') e++;
          runs.push({ cx: (x + (c + e) / 2) * pxW, cy: (6 - k + 0.5) * pxH, w: (e - c) * pxW, h: pxH });
          c = e;
        }
      });
    }
    x += adv(ch);
  }
  return runs;
}

/** The ASU pitchfork as a closed outline (x across, y along the handle toward the tines), ~1 unit tall. */
function pitchforkOutline(): [number, number][] {
  // right half, from the handle foot up to the centre tine tip; mirrored for the left half
  const half: [number, number][] = [
    [0.055, 0.0], [0.055, 0.46], [0.15, 0.475], [0.245, 0.52], [0.315, 0.59], [0.345, 0.68], [0.345, 0.78],
    [0.42, 0.78], [0.3, 0.97], [0.2, 0.8], [0.25, 0.785], [0.25, 0.69], [0.225, 0.635], [0.155, 0.6], [0.06, 0.59],
    [0.06, 0.8], [0.125, 0.8], [0.0, 1.0],
  ];
  const left = half.slice(0, -1).reverse().map(([x, y]) => [-x, y] as [number, number]);
  return [...half, ...left];
}

const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _bc = new THREE.Vector3(), _bm = new THREE.Matrix4();

export function buildStadium({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const kit = new LandmarkKit();
  const conc = kit.s('concrete'), metal = kit.s('metal'), plain = kit.s('plain'), fx = kit.s('glow');
  const F = new THREE.Vector2(lm.x + STADIUM_FRAME.dx, lm.z + STADIUM_FRAME.dz);
  const yaw = STADIUM_FRAME.yaw;
  const ex = new THREE.Vector2(Math.cos(yaw), -Math.sin(yaw)); // local +x (east-ish)
  const ez = new THREE.Vector2(Math.sin(yaw), Math.cos(yaw)); // local +z (south-ish)
  const W = (lx: number, lz: number): [number, number] => [F.x + ex.x * lx + ez.x * lz, F.y + ex.y * lx + ez.y * lz];
  const V = (lx: number, lz: number, y: number) => { const [x, z] = W(lx, lz); return new THREE.Vector3(x, y, z); };
  const EX = new THREE.Vector3(ex.x, 0, ex.y), EZ = new THREE.Vector3(ez.x, 0, ez.y);
  const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
  const g0 = (lx: number, lz: number) => { const [x, z] = W(lx, lz); return heightAt(x, z); };

  /** Box in the field frame: base centre at local (lx, lz) height y; w along local x, d along local z. */
  type Target = 'conc' | 'metal' | 'plain' | 'glow' | 'rock' | 'grass';
  const tgt = (t: Target) => (t === 'conc' ? conc : t === 'metal' ? metal : t === 'rock' ? kit.s('rocky') : t === 'grass' ? kit.s('grass') : t === 'plain' ? plain : null);
  const lbox = (t: Target, w: number, h: number, d: number, lx: number, y: number, lz: number, color: THREE.ColorRepresentation, rot = 0) => {
    if (w <= 0 || h <= 0 || d <= 0) return;
    const [x, z] = W(lx, lz);
    if (t === 'glow') kit.glow(w, h, d, x, y, z, color, { rotY: yaw + rot });
    else tgt(t)!.box(w, h, d, x, y, z, color, { rotY: yaw + rot });
  };
  const lglass = (w: number, h: number, d: number, lx: number, y: number, lz: number, lit: number) => {
    if (w <= 0 || h <= 0 || d <= 0) return;
    const [x, z] = W(lx, lz);
    kit.glass(w, h, d, x, y, z, lit, { rotY: yaw });
  };
  /** Oriented box: base centre `base`, X along `ax` (sx), Y along `ay` (sy, base side), Z along `az` (sz). */
  const obox = (t: Target, base: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, az: THREE.Vector3, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation) => {
    _bz.copy(az);
    if (_bc.crossVectors(ax, ay).dot(az) < 0) _bz.negate();
    _bm.makeBasis(_bx.copy(ax).multiplyScalar(sx), _by.copy(ay).multiplyScalar(sy), _bz.multiplyScalar(sz)).setPosition(base);
    if (t === 'glow') fx.add(UNIT_BOX, _bm, color, 'glow');
    else tgt(t)!.add(UNIT_BOX, _bm, color);
  };
  /** Block lettering on a plane: `o` = centre of the baseline, r = reading direction, u = letter up, n = out of the surface. */
  const letters = (t: Target, str: string, o: THREE.Vector3, r: THREE.Vector3, u: THREE.Vector3, n: THREE.Vector3, pxW: number, pxH: number, thick: number, color: THREE.ColorRepresentation, grow = 0) => {
    for (const run of textRuns(str, pxW, pxH)) {
      const c = o.clone().addScaledVector(r, run.cx).addScaledVector(u, run.cy);
      obox(t, c, r, n, u, run.w + grow * 2, thick, run.h + grow * 2, color);
    }
  };

  // Field level: the real field is ~0.8 m below the origin. Campus terrain is carved to that level with
  // stadiumCarve; keep the field on the highest terrain under it so it never sinks if the carve is removed.
  // The turf boxes are 0.2 m thick from `f`, so `f` sits just under the walkable ground: the turf top meets the
  // terrain the player stands on (no sinking into the pitch) and still covers it.
  let fieldY = REAL_FIELD_Y;
  for (let i = -A0; i <= A0; i += 2) for (let j = -B0; j <= B0; j += 2) {
    if ((Math.abs(i) / A0) ** 4 + (Math.abs(j) / B0) ** 4 <= 1) fieldY = Math.max(fieldY, g0(i, j));
  }
  const f = fieldY - 0.17;

  // Superellipse ring point at parameter phi (0 = local east, pi/2 = local south), offset d outward
  const ringXZ = (phi: number, d: number): [number, number] => {
    const c = Math.cos(phi), s = Math.sin(phi);
    return [(A0 + d) * Math.sign(c) * Math.abs(c) ** EXP, (B0 + d) * Math.sign(s) * Math.abs(s) ** EXP];
  };
  // Re-parameterise the ring by arc length so rows, aisles and portals are evenly spaced all round
  const NR = 200;
  const PH: number[] = (() => {
    const M = 6000, cum = [0];
    let [px, pz] = ringXZ(0, 0);
    for (let k = 1; k <= M; k++) { const [x, z] = ringXZ((k / M) * Math.PI * 2, 0); cum.push(cum[k - 1] + Math.hypot(x - px, z - pz)); px = x; pz = z; }
    const out: number[] = [];
    let k = 0;
    for (let i = 0; i <= NR; i++) {
      const target = (i / NR) * cum[M];
      while (k < M && cum[k + 1] < target) k++;
      const t = (target - cum[k]) / Math.max(1e-9, cum[Math.min(M, k + 1)] - cum[k]);
      out.push(((k + Math.min(1, t)) / M) * Math.PI * 2);
    }
    return out;
  })();
  const phiOf = (i: number) => { const k = Math.floor(i), t = i - k; const a = PH[((k % NR) + NR) % NR] + (k >= NR ? Math.PI * 2 : 0); const b = PH[(((k + 1) % NR) + NR) % NR] + (k + 1 >= NR ? Math.PI * 2 : 0); return a + (b - a) * t; };
  const P = (phi: number, d: number, y: number) => { const [lx, lz] = ringXZ(phi, d); return V(lx, lz, y); };
  const inwardPhi = (phi: number) => P(phi, 0, 0).sub(P(phi, 10, 0)).normalize();

  // ------------------------------------------------------------------ tiers of rows
  const sink = new QuadSink();
  interface Tier {
    n: number;
    pt: (i: number, d: number, y: number) => THREE.Vector3;
    inw: (i: number) => THREE.Vector3;
    d0: number; T: number; rise: number; y0: number; rows: number;
    front: number; // bottom of the field-side face
    seat: 'bench' | 'chair' | 'gold';
    goldRows?: number; // first rows in gold chairs
    aisle?: (i: number) => boolean;
    vom?: (i: number) => boolean; vr?: [number, number];
    tunnel?: (i: number) => number; // rows cut away for a field tunnel
    cw: number; // concourse behind the top row
    soffit?: boolean; // closed underside (a deck)
    ground?: (i: number) => number; // outer wall down to here
    band?: [number, number]; // dark concourse band on the outer wall
    caps?: boolean;
  }
  const tier = (o: Tier) => {
    const top = o.y0 + o.rows * o.rise, dTop = o.d0 + o.rows * o.T, dBack = dTop + o.cw + 0.3;
    for (let i = 0; i < o.n; i++) {
      const inw = o.inw(i + 0.5), out = inw.clone().negate();
      const A = (d: number, y: number) => o.pt(i, d, y), B = (d: number, y: number) => o.pt(i + 1, d, y);
      const q = (key: string, d0: number, y0: number, d1: number, y1: number, want: THREE.Vector3) => sink.quad(key, A(d0, y0), B(d0, y0), B(d1, y1), A(d1, y1), want);
      const tA = B(0, 0).sub(A(0, 0)).normalize();
      const aisle = o.aisle?.(i) ?? false, vom = o.vom?.(i) ?? false;
      const r0 = o.tunnel?.(i) ?? 0;
      for (let r = r0; r < o.rows; r++) {
        if (vom && r >= o.vr![0] && r < o.vr![1]) continue;
        const y = o.y0 + r * o.rise, d = o.d0 + r * o.T, dm = d + 0.42 * o.T, d1 = d + o.T;
        const gold = o.goldRows !== undefined && r < o.goldRows;
        const seatK = aisle ? 'aisle' : gold ? 'gold' : o.seat;
        q(aisle ? 'aisle' : 'walk', d, y, dm, y, UP);
        q(aisle ? 'aisleRiser' : gold ? 'goldBack' : 'riser', dm, y, dm, y + o.rise, inw);
        q(seatK, dm, y + o.rise, d1, y + o.rise, UP);
        if (!aisle && (o.seat !== 'bench' || gold)) q(gold ? 'goldBack' : 'chairBack', d1 - 0.12, y + o.rise, d1 - 0.12, y + o.rise + 0.45, inw);
      }
      // stepped cheek walls where rows stop (portals, tunnels)
      const cheeks = (ra: number, rb: number, yb: number, sideA: boolean, sideB: boolean) => {
        for (let r = ra; r < rb; r++) {
          const d = o.d0 + r * o.T, yt = o.y0 + (r + 1) * o.rise;
          if (sideA) sink.quad('wall', A(d, yb), A(d + o.T, yb), A(d + o.T, yt), A(d, yt), tA);
          if (sideB) sink.quad('wall', B(d, yb), B(d + o.T, yb), B(d + o.T, yt), B(d, yt), tA.clone().negate());
        }
      };
      if (vom) {
        const [a, b] = o.vr!;
        const yv = o.y0 + a * o.rise, yb = o.y0 + b * o.rise, da = o.d0 + a * o.T, db = o.d0 + b * o.T;
        q('walk', da, yv, db, yv, UP);
        q('dark', db, yv, db, yb, inw);
        cheeks(a, b, yv, !o.vom!(i - 1), !o.vom!(i + 1));
        q('rail', da - 0.05, yv, da - 0.05, yv + 1.0, inw); // glass/steel guard at the portal mouth
      }
      if (r0 > 0) {
        const dT = o.d0 + r0 * o.T, yT = o.y0 + r0 * o.rise;
        q('apron', o.d0, o.front + 0.03, dT, o.front + 0.03, UP);
        q('dark', dT, o.front, dT, yT - 0.8, inw);
        q('tunnelFrame', dT - 0.05, yT - 0.8, dT - 0.05, yT, inw);
        cheeks(0, r0, o.front, !o.tunnel!(i - 1), !o.tunnel!(i + 1));
      } else {
        q(o.soffit ? 'fascia' : 'frontWall', o.d0, o.front, o.d0, o.y0, inw);
      }
      // concourse, parapet, back wall / soffit
      q('walk', dTop, top, dTop + o.cw, top, UP);
      q('wall', dTop + o.cw, top, dTop + o.cw, top + 1.1, inw);
      q('wall', dTop + o.cw, top + 1.1, dBack, top + 1.1, UP);
      if (o.soffit) {
        q('soffit', o.d0, o.front, dBack, top - 2.2, DOWN);
        q('wall', dBack, top - 2.2, dBack, top + 1.1, out);
      }
      if (o.ground) {
        const yTopBack = o.soffit ? top - 2.2 : top + 1.1;
        const gA = o.ground(i), gB = o.ground(i + 1);
        const seg = (key: string, ya0: number, yb0: number, ya1: number, yb1: number) => {
          if (ya1 <= ya0 + 0.01 && yb1 <= yb0 + 0.01) return;
          sink.quad(key, A(dBack, ya0), B(dBack, yb0), B(dBack, Math.max(yb0, yb1)), A(dBack, Math.max(ya0, ya1)), out);
        };
        if (o.band) {
          const [lo, hi] = o.band;
          seg('wall', gA, gB, Math.min(lo, yTopBack), Math.min(lo, yTopBack));
          seg('dark', Math.max(gA, lo), Math.max(gB, lo), Math.min(hi, yTopBack), Math.min(hi, yTopBack));
          seg('wall', Math.max(gA, hi), Math.max(gB, hi), yTopBack, yTopBack);
          if (Math.min(gA, gB) < lo - 1) { q('wall', dBack, hi, dBack + 1.8, hi + 0.25, UP); q('soffit', dBack, hi - 0.35, dBack + 1.8, hi - 0.35, DOWN); q('wall', dBack + 1.8, hi - 0.35, dBack + 1.8, hi + 0.25, out); }
        } else seg('wall', gA, gB, yTopBack, yTopBack);
      }
    }
    if (o.caps) {
      for (const [i, sgn] of [[0, -1], [o.n, 1]] as const) {
        const t = o.pt(i + 0.01 * sgn, 0, 0).sub(o.pt(i, 0, 0)).normalize();
        const bot = (d: number) => (o.soffit ? THREE.MathUtils.lerp(o.front, top - 2.2, (d - o.d0) / (dBack - o.d0)) : (o.ground?.(i) ?? o.front));
        const cols: [number, number, number][] = [];
        for (let r = 0; r < o.rows; r++) cols.push([o.d0 + r * o.T, o.d0 + (r + 1) * o.T, o.y0 + (r + 1) * o.rise]);
        cols.push([dTop, dBack, top + 1.1]);
        for (const [p0, p1, y] of cols) sink.quad('wall', o.pt(i, p0, bot(p0)), o.pt(i, p1, bot(p1)), o.pt(i, p1, y), o.pt(i, p0, y), t);
      }
    }
  };

  // ------------------------------------------------------------------ field
  // apron: teal-green turf filling the bowl floor out to the field wall
  for (let i = 0; i < NR; i++) {
    const a = P(phiOf(i), 0.05, f + 0.02), b = P(phiOf(i + 1), 0.05, f + 0.02), c = V(0, 0, f + 0.02);
    sink.quad('apron', c, a, b, c.clone().lerp(b, 0.001), UP);
  }
  const [fcx, fcz] = W(0, 0);
  let lowAround = Infinity;
  for (let i = 0; i < 24; i++) { const p = P((i / 24) * Math.PI * 2, 26, 0); lowAround = Math.min(lowAround, heightAt(p.x, p.z)); }
  conc.box(A0 * 2 + 4, f - lowAround + 2, B0 * 2 + 4, fcx, lowAround - 2, fcz, SD.concrete, { rotY: yaw }); // fill under the bowl floor
  // field of play: 53 1/3 x 120 yd inside a 6 ft white border, stripes every 5 yd
  const FW = 48.77, FL = 109.73, GL = 45.72, YD = 0.9144;
  // the playing surface is self-lit at night, standing in for the field lights
  lbox('glow', FW + 3.66 + 6, 0.1, FL + 3.66 + 6, 0, f, 0, SD.grass);
  // layers sit 4-6 cm apart so the far side of the field does not z-fight from the stands
  for (const s of [-1, 1]) {
    lbox('glow', 1.83, 0.2, FL + 3.66, s * (FW / 2 + 0.915), f, 0, SD.lineGlow);
    lbox('glow', FW, 0.2, 1.83, 0, f, s * (FL / 2 + 0.915), SD.lineGlow);
  }
  for (let i = -12; i < 12; i++) lbox('glow', FW, 0.2, 4.572, 0, f, (i + 0.5) * 4.572, i % 2 ? SD.grass : SD.stripe);
  for (const s of [-1, 1]) lbox('glow', FW, 0.2, 9.144, 0, f, s * (GL + 4.572), SD.grass);
  // yard lines, hash marks and sideline ticks
  for (let k = 0; k <= 100; k += 5) lbox('glow', FW - 0.4, 0.26, 0.1, 0, f, -GL + k * YD, SD.lineGlow);
  for (let k = 1; k < 100; k++) {
    if (k % 5 === 0) continue;
    for (const x of [-6.1, 6.1, -23.9, 23.9]) lbox('glow', 0.6, 0.26, 0.1, x, f, -GL + k * YD, SD.lineGlow);
  }
  // yard numbers (bottoms toward the near sideline), 6 ft tall
  for (let k = 10; k <= 90; k += 10) {
    const num = String(Math.min(k, 100 - k));
    const lz = -GL + k * YD;
    for (const s of [-1, 1]) {
      const n = UP, u = EX.clone().multiplyScalar(-s), r = s > 0 ? EZ.clone().negate() : EZ.clone();
      const o = V(s * (24.38 - 6.4), lz, f + 0.01);
      letters('glow', num, o, r, u, n, 0.24, 0.26, 0.25, SD.lineGlow);
    }
  }
  // end zones: gold block lettering outlined in maroon, tops toward the end line
  for (const [s, word] of [[1, 'SUN DEVILS'], [-1, 'ARIZONA STATE']] as const) {
    const u = EZ.clone().multiplyScalar(s), r = EX.clone().multiplyScalar(-s);
    const pxW = word.length > 11 ? 0.56 : 0.68, pxH = 0.8;
    const o = V(0, s * (GL + 4.572 - 3.5 * pxH), f + 0.01);
    letters('glow', word, o, r, u, UP, pxW, pxH, 0.25, SD.maroonGlow, 0.22);
    letters('glow', word, o, r, u, UP, pxW, pxH, 0.3, SD.goldGlow);
  }
  // midfield pitchfork, tines toward the west tower, gold outlined in maroon
  {
    const outline = pitchforkOutline();
    const L = 11.5, Wd = 11.5, tilt = 0.28;
    const fwd = EX.clone().multiplyScalar(-1).applyAxisAngle(UP, -tilt), side = new THREE.Vector3().crossVectors(UP, fwd);
    const base = V(0, 0, f).addScaledVector(fwd, -L * 0.5);
    const pt2 = ([x, y]: [number, number], h: number) => base.clone().addScaledVector(side, x * Wd).addScaledVector(fwd, y * L).setY(h);
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    const tri = THREE.ShapeUtils.triangulateShape(shape.getPoints(), []);
    const pts = shape.getPoints().map((p) => pt2([p.x, p.y], f + 0.36));
    for (const [a, b, c] of tri) sink.quad('fieldGold', pts[a], pts[b], pts[c], pts[c].clone().lerp(pts[a], 0.0001), UP);
    for (let k = 0; k < outline.length; k++) {
      const a = pt2(outline[k], f + 0.01), b = pt2(outline[(k + 1) % outline.length], f + 0.01);
      fx.segment(a, b, 0.55, 0.31, SD.maroonGlow, { channel: 'glow' });
    }
  }
  // goal posts (gold, gooseneck behind the end line)
  for (const s of [-1, 1]) {
    const lzE = s * (FL / 2), lzB = s * (FL / 2 + 1.8);
    lbox('metal', 0.35, 3.05, 0.35, 0, f, lzB, SD.gold);
    lbox('metal', 0.25, 0.25, 1.8, 0, f + 2.9, (lzE + lzB) / 2, SD.gold);
    lbox('metal', 5.64, 0.22, 0.22, 0, f + 2.95, lzE, SD.gold);
    for (const x of [-2.82, 2.82]) lbox('metal', 0.16, 9.2, 0.16, x, f + 3.05, lzE, SD.gold);
  }

  // ------------------------------------------------------------------ lower bowl (360 degrees)
  const ringPt = (i: number, d: number, y: number) => P(phiOf(i), d, y);
  const ringIn = (i: number) => inwardPhi(phiOf(i));
  const midLx = (i: number) => ringXZ(phiOf(i + 0.5), 0)[0], midLz = (i: number) => ringXZ(phiOf(i + 0.5), 0)[1];
  const tunnelAt = (i: number) => (Math.abs(midLx(i)) < 3.4 && Math.abs(midLz(i)) > 50 ? 7 : 0);
  const LB = { y0: f + 1.5, rise: 0.45, rows: 30, T: 0.85 };
  const lowerTop = LB.y0 + LB.rows * LB.rise; // f + 15
  const lowerBack = LB.rows * LB.T + 3.5 + 0.3; // outer wall offset (d)
  tier({
    n: NR, pt: ringPt, inw: ringIn, d0: 0, ...LB, front: f, seat: 'bench', cw: 3.5,
    aisle: (i) => ((i % NR) + NR) % NR % 9 === 4 && !tunnelAt(i),
    vom: (i) => { const k = ((i % NR) + NR) % NR; return (k % 18 === 13 || k % 18 === 14) && Math.abs(midLx(i)) > 9; }, vr: [16, 25],
    tunnel: tunnelAt,
    ground: (i) => { const p = ringPt(i, lowerBack, 0); return Math.min(heightAt(p.x, p.z), f) - 1.5; },
    band: [f + 8.5, f + 13],
  });
  // concourse columns in front of the dark band on the outer wall
  for (let i = 0; i < NR; i += 3) {
    const p = ringPt(i + 0.5, lowerBack + 1.2, 0);
    const gy = Math.min(heightAt(p.x, p.z), f);
    if (gy > f + 8) continue;
    const face = ringIn(i + 0.5);
    conc.box(0.9, lowerTop + 1.1 - gy, 0.9, p.x, gy - 0.5, p.z, SD.concrete, { rotY: Math.atan2(face.x, face.z) });
  }

  // corner plazas: elevated concourse decks on columns outside the bowl where the ground falls away (SW, SE, NE)
  for (let i = 0; i < NR; i++) {
    const m = phiOf(i + 0.5), c = Math.cos(m), sn = Math.sin(m);
    if (Math.abs(c) < 0.35 || Math.abs(sn) < 0.35) continue; // corners only
    const pa = ringPt(i, lowerBack, 0), pb = ringPt(i + 1, lowerBack, 0);
    const ga = Math.min(heightAt(pa.x, pa.z), f), gb = Math.min(heightAt(pb.x, pb.z), f);
    if (Math.max(ga, gb) > f - 3.5) continue;
    const yD = f + 1.2;
    const A = (d: number, y: number) => ringPt(i, d, y), B = (d: number, y: number) => ringPt(i + 1, d, y);
    const out = ringIn(i + 0.5).negate();
    sink.quad('walk', A(lowerBack, yD), B(lowerBack, yD), B(lowerBack + 9, yD), A(lowerBack + 9, yD), UP);
    sink.quad('soffit', A(lowerBack, yD - 0.8), B(lowerBack, yD - 0.8), B(lowerBack + 9, yD - 0.8), A(lowerBack + 9, yD - 0.8), DOWN);
    sink.quad('wall', A(lowerBack + 9, yD - 0.8), B(lowerBack + 9, yD - 0.8), B(lowerBack + 9, yD + 0.2), A(lowerBack + 9, yD + 0.2), out);
    sink.quad('rail', A(lowerBack + 8.9, yD + 0.2), B(lowerBack + 8.9, yD + 0.2), B(lowerBack + 8.9, yD + 1.25), A(lowerBack + 8.9, yD + 1.25), out);
    if (i % 3 === 0) {
      const p = ringPt(i + 0.5, lowerBack + 7.5, 0);
      const g = heightAt(p.x, p.z);
      conc.box(0.8, yD - 0.8 - g + 0.5, 0.8, p.x, g - 0.5, p.z, SD.concrete);
    }
  }

  // ------------------------------------------------------------------ straight side structures
  const LS = 54; // half-length of the side decks along the field
  const side = (s: number, lz0: number, lz1: number, n: number) => ({
    n,
    pt: (i: number, d: number, y: number) => V(s * (A0 + d), lz0 + (i / n) * (lz1 - lz0), y),
    inw: () => EX.clone().multiplyScalar(-s),
  });
  const SB = (s: number, d: number, lz: number, y: number) => V(s * (A0 + d), lz, y);

  // West: gold club rows, the 300-level upper deck, suites and the press box stacked above
  const CL = { y0: lowerTop + 0.45, rise: 0.55, rows: 8, T: 0.9 };
  tier({ ...side(-1, -LS + 2, LS - 2, 52), d0: 29.4, ...CL, front: lowerTop, seat: 'gold', cw: 1.0, caps: true });
  const clubTop = CL.y0 + CL.rows * CL.rise; // f + 18.45
  const UD = { y0: f + 25, rise: 0.62, rows: 20, T: 0.85, d0: 36.6 };
  tier({ ...side(-1, -LS, LS, 54), ...UD, front: f + 22.6, seat: 'chair', cw: 1.4, soffit: true, caps: true, aisle: (i) => i % 7 === 3 });
  const udTop = UD.y0 + UD.rows * UD.rise, udBack = UD.d0 + UD.rows * UD.T + 1.4 + 0.3; // f + 37.4, d 52.3
  // club lounge glass under the deck, and the white band above it
  const wx = (d: number) => -(A0 + d);
  lglass(0.25, f + 23.2 - clubTop, LS * 2 - 4, wx(38.8), clubTop, 0, 0.55);
  lbox('metal', 0.4, 1.6, LS * 2, wx(38.6), f + 23.2, 0, SD.white);
  // white fascia across the upper deck front with the ring of honour (maroon numerals)
  lbox('metal', 0.35, 2.5, LS * 2 + 0.4, wx(UD.d0 - 0.25), f + 22.55, 0, SD.white);
  letters('plain', '16  50  42  94  33  27  40  52  42', V(wx(UD.d0 - 0.45), 0, f + 23.3), EZ.clone().negate(), UP, EX.clone(), 0.17, 0.15, 0.08, SD.maroon);
  // tower levels: slab band + recessed glass, each level reaching a different distance past the ends
  const towerBack = 62;
  const levels: { y0: number; y1: number; dF: number; dB: number; half: number; lit: number; slab: number; glass: boolean }[] = [
    { y0: lowerTop, y1: f + 23.2, dF: 39.2, dB: towerBack, half: LS + 1, lit: 0.5, slab: 1.2, glass: true },
    { y0: f + 23.2, y1: f + 30.4, dF: udBack - 0.5, dB: towerBack, half: LS + 4.5, lit: 0.3, slab: 1.3, glass: true },
    { y0: f + 30.4, y1: udTop, dF: udBack - 0.5, dB: towerBack, half: LS + 2, lit: 0.35, slab: 1.3, glass: true },
    { y0: udTop, y1: f + 42.4, dF: 49.2, dB: towerBack + 0.8, half: LS + 6.5, lit: 0.6, slab: 1.3, glass: true },
    { y0: f + 42.4, y1: f + 46.6, dF: 49.8, dB: towerBack, half: LS + 3.5, lit: 0.55, slab: 1.3, glass: true },
    { y0: f + 46.6, y1: f + 50.4, dF: 48.4, dB: towerBack + 1.5, half: LS + 7.5, lit: 0.75, slab: 1.0, glass: true },
  ];
  for (const L of levels) {
    const dC = (L.dF + L.dB) / 2, depth = L.dB - L.dF;
    lbox('metal', depth, L.slab, L.half * 2, wx(dC), L.y0, 0, SD.white);
    lglass(depth - 1.2, L.y1 - L.y0 - L.slab, L.half * 2 - 1.4, wx(dC - 0.6), L.y0 + L.slab, 0, L.lit);
    // white end frames on the cantilevered box ends
    for (const s of [-1, 1]) lbox('metal', depth - 0.6, L.y1 - L.y0, 0.6, wx(dC + 0.3), L.y0, s * (L.half - 0.3), SD.white);
  }
  // field-facing glass of the suites and press box sits flush; maroon lettering on the suite band
  lbox('metal', 0.5, 1.4, LS * 2 + 9, wx(49.0), f + 41.0, 0, SD.white);
  letters('plain', 'SUN DEVIL STADIUM  FRANK KUSH FIELD', V(wx(48.7), 0, f + 41.2), EZ.clone().negate(), UP, EX.clone(), 0.2, 0.14, 0.1, SD.maroon);
  lbox('metal', towerBack + 2.5 - 47.6, 1.2, LS * 2 + 16, wx((47.6 + towerBack + 2.5) / 2), f + 50.4, 0, SD.white); // roof slab
  lbox('metal', 0.4, 1.4, LS * 2 + 16, wx(47.8), f + 50.4, 0, SD.white); // roof fascia
  // the tower's base behind the lower bowl: concourse decks on columns down to the ground
  for (let lz = -LS; lz <= LS + 0.1; lz += 9) {
    for (const d of [33, 47, 60]) {
      const g = Math.min(g0(wx(d), lz), f);
      lbox('conc', 1.1, lowerTop - g + 0.5, 1.1, wx(d), g - 0.5, lz, SD.concrete);
    }
  }
  for (const y of [f + 6, lowerTop - 0.3]) lbox('conc', towerBack - 30, 0.8, LS * 2 + 2, wx((30 + towerBack) / 2), y, 0, SD.concrete);
  lbox('plain', 0.3, lowerTop - (f + 6.8), LS * 2, wx(towerBack - 2), f + 6.8, 0, SD.dark);
  // light banks on the tower roof
  const lenses: THREE.BufferGeometry[] = [];
  const lensBox = new THREE.BoxGeometry(1.15, 0.8, 0.12);
  const lm4 = new THREE.Matrix4(), lq = new THREE.Quaternion(), le = new THREE.Euler(0, 0, 0, 'YXZ');
  const right = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
  const lightBank = (base: THREE.Vector3, face: THREE.Vector3, mast: number, w = 11, h = 4.2) => {
    const ry = Math.atan2(face.x, face.z);
    metal.box(0.6, mast, 0.6, base.x, base.y, base.z, SD.steelDark, { rotY: ry });
    metal.box(w, h, 0.5, base.x, base.y + mast, base.z, SD.steelDark, { rotY: ry });
    // LED fixture lenses on the field side: one emissive mesh for all banks (1 draw call), driven by updateFloodlights
    lq.setFromEuler(le.set(0, ry, 0));
    const cols = Math.max(4, Math.round(w / 1.4)), rows = Math.max(3, Math.round(h / 1.05));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const c = new THREE.Vector3(base.x + face.x * 0.31, base.y + mast + (j + 0.5) * (h / rows), base.z + face.z * 0.31)
        .addScaledVector(right.set(1, 0, 0).applyQuaternion(lq), (i - (cols - 1) / 2) * ((w - 0.6) / cols));
      lenses.push(lensBox.clone().applyMatrix4(lm4.compose(c, lq, ONE)));
    }
  };
  for (const lz of [-26, 26]) lightBank(V(wx(56), lz, f + 51.6), EX.clone(), 7);

  // East: the 200-level upper deck over the east sideline club, built into the smaller hill
  const ED = { y0: f + 20.5, rise: 0.6, rows: 22, T: 0.85, d0: 30.2 };
  const eastBack = ED.d0 + ED.rows * ED.T + 1.4 + 0.3;
  tier({
    ...side(1, -LS + 2, LS - 2, 50), ...ED, front: f + 18.2, seat: 'chair', cw: 1.4, soffit: true, caps: true,
    aisle: (i) => i % 7 === 3,
    ground: (i) => Math.min(g0(A0 + eastBack, -LS + 2 + (i / 50) * (LS * 2 - 4)), f) - 1,
    band: [f + 8.5, f + 13],
  });
  const edTop = ED.y0 + ED.rows * ED.rise;
  // east outer face: the 450-level club glazing high up and white fins down to the hill
  lglass(0.3, 3.4, LS * 2 - 8, A0 + eastBack + 0.1, edTop - 6.2, 0, 0.5);
  for (let lz = -LS + 6; lz <= LS - 6 + 0.1; lz += 8) {
    const g = Math.min(g0(A0 + eastBack + 0.5, lz), f) - 1;
    lbox('metal', 0.8, edTop + 1.1 - g, 0.6, A0 + eastBack + 0.4, g, lz, SD.white);
  }
  lglass(0.25, f + 18.2 - (lowerTop + 0.2), LS * 2 - 6, A0 + 31.2, lowerTop + 0.2, 0, 0.5);
  lbox('metal', 0.3, 2.3, LS * 2 - 3.6, A0 + ED.d0 - 0.2, f + 18.2, 0, SD.white);
  lbox('plain', 0.2, 0.5, LS * 2 - 3.6, A0 + ED.d0 - 0.42, f + 19.0, 0, SD.maroon); // ribbon line on the fascia
  for (const s of [-1, 1]) lbox('conc', 9, edTop + 1.2 - (f - 2), 7, A0 + eastBack - 5, f - 2, s * (LS + 1.5), SD.white); // stair towers
  for (const lz of [-28, 28]) lightBank(V(A0 + eastBack - 1.5, lz, edTop + 1.1), EX.clone().negate(), 10);

  // ------------------------------------------------------------------ north: Student-Athlete Facility, sun deck, video board
  const nFront = B0 + lowerBack; // local z (negated) of the bowl's outer wall at the north end
  const nyTop = lowerTop + 0.6; // sun-deck level
  {
    const zf = -nFront, zb = -(nFront + 62), half = 38;
    const gN = Math.min(g0(0, zb), g0(-half, zb), g0(half, zb), g0(0, zf), f) - 1;
    lbox('conc', half * 2, nyTop - gN, zf - zb, 0, gN, (zf + zb) / 2, SD.greyPanel);
    // facade bands on the three outer sides: white slabs and glass, plus a recessed plaza level
    const bands = [[gN + 1, gN + 5, 'dark'], [f - 1.8, f + 1.4, 'glass'], [f + 4, f + 7.4, 'glass'], [f + 10, f + 13.2, 'glass']] as const;
    for (const [y0, y1, k] of bands) {
      if (y1 <= gN + 0.5) continue;
      const z0 = zb - 0.15, z1 = zf - 4;
      if (k === 'dark') { lbox('plain', half * 2 + 0.3, y1 - y0, z1 - z0, 0, y0, (z0 + z1) / 2, SD.dark); continue; }
      lglass(half * 2 + 0.3, y1 - y0, z1 - z0, 0, y0, (z0 + z1) / 2, 0.45);
    }
    lbox('metal', half * 2 + 0.6, 1.2, zf - zb + 0.3, 0, nyTop - 0.4, (zf + zb) / 2, SD.white); // roof edge
    for (const s of [-1, 1]) lbox('conc', 12, 5.5, 22, s * 15, nyTop, zb + 18, SD.greyPanel); // rooftop plant rooms
    // sun deck: glass rail and gold bar canopies
    lglass(half * 2 - 4, 1.1, 0.12, 0, nyTop, zf - 0.6, 0.2);
    for (const x of [-30, -20, 20, 30]) { lbox('glow', 6.5, 2.6, 2.4, x, nyTop, zf - 3.5, SD.gold); lbox('metal', 7, 0.3, 3, x, nyTop + 2.6, zf - 3.5, SD.white); }
    // video board on four columns, facing the field
    const bw = 36, bh = 14, by = nyTop + 6.8, bz = zf - 6.5;
    for (const x of [-13, -4.5, 4.5, 13]) lbox('metal', 1.2, by - nyTop, 1.2, x, nyTop, bz - 0.4, SD.steelDark);
    lbox('metal', bw + 2, 1.2, 3, 0, by - 1.2, bz - 0.4, SD.steelDark);
    lbox('metal', bw + 1.6, bh + 1.6, 2.4, 0, by, bz, SD.board);
    lbox('metal', bw + 1.6, bh + 1.6, 0.3, 0, by, bz - 1.35, SD.greyPanel); // back cladding
    const sf = bz + 1.26; // screen surface (toward the field)
    lbox('glow', bw * 0.58, bh - 1.4, 0.12, 0, by + 1.5, sf, SD.screen);
    lbox('glow', bw * 0.5, (bh - 1.4) * 0.38, 0.13, 0, by + 1.5 + (bh - 1.4) * 0.12, sf, '#7d2238');
    for (const s of [-1, 1]) {
      const cx = s * (bw * 0.395);
      lbox('glow', bw * 0.18, bh - 1.4, 0.12, cx, by + 1.5, sf, '#141519');
      letters('glow', 'ASU', V(cx, sf + 0.1, by + bh - 3.2), EX.clone(), UP, EZ.clone(), 0.42, 0.3, 0.06, SD.gold);
      for (let k = 0; k < 4; k++) lbox('glow', bw * 0.13, 0.55, 0.14, cx, by + 2.6 + k * 1.9, sf, k % 2 ? '#c99a1e' : '#9c7a20');
    }
    lbox('glow', bw, 0.9, 0.12, 0, by + 0.3, sf, SD.gold); // ribbon under the screen
  }
  // "STUDENT ATHLETE FACILITY" band on the north field wall beside the tunnel
  for (const s of [-1, 1]) {
    lbox('plain', 9.4, 1.1, 0.12, s * 9, f + 0.2, -(B0 - 0.55), SD.dark);
    letters('plain', s < 0 ? 'STUDENT ATHLETE' : 'FACILITY', V(s * 9, -(B0 - 0.62), f + 0.4), EX.clone(), UP, EZ.clone(), 0.095, 0.1, 0.04, SD.line);
  }

  // ------------------------------------------------------------------ south: Carson Student-Athlete Center and the twin boards
  const sFront = B0 + lowerBack;
  {
    const zf = sFront, zb = sFront + 29, half = 37;
    const gS = Math.min(g0(0, zb), g0(-half, zb), g0(half, zb), g0(-half, zf), g0(half, zf), f) - 1;
    const roof = f + 30.6;
    lbox('conc', half * 2, roof - gS, zb - zf, 0, gS, (zf + zb) / 2, SD.greyPanel);
    // field face
    const zF = zf - 0.15;
    lglass(half * 2 - 2, 3.8, 0.3, 0, lowerTop + 0.2, zF, 0.65); // box-seat level
    lbox('glow', half * 2 - 2, 0.85, 0.32, 0, lowerTop + 4.0, zF, '#24151b'); // LED ribbon
    for (let k = 0; k < 6; k++) lbox('glow', 7, 0.55, 0.34, -27 + k * 11, lowerTop + 4.15, zF, k % 2 ? SD.gold : SD.maroon);
    lglass(half * 2 - 2, 3.1, 0.3, 0, f + 19.9, zF, 0.5);
    lbox('metal', half * 2 + 0.4, 3.0, 0.4, 0, f + 23.0, zF, SD.white);
    letters('plain', 'ARIZONA STATE UNIVERSITY', V(0, zF - 0.22, f + 23.4), EX.clone().negate(), UP, EZ.clone().negate(), 0.27, 0.3, 0.08, SD.maroon);
    lglass(half * 2 - 2, 3.4, 0.3, 0, f + 26.0, zF, 0.55);
    lbox('metal', half * 2 + 0.4, 1.2, zb - zf + 0.4, 0, roof - 1.2, (zf + zb) / 2, SD.white);
    // rooftop sponsor panels (plain colour blocks), lit at night
    const panels: [number, number, string][] = [[-30, 7, '#e2b322'], [-22, 7.5, '#1f2126'], [-14.2, 7, SD.red], [-3, 13, '#f0c21e'], [7.6, 7, '#1f2126'], [15, 7, '#1f2126'], [22.5, 7, SD.red]];
    for (const [x, w, c] of panels) { lbox('glow', w, x === -3 ? 6.2 : 4.6, 0.3, x, roof, zf + 1.2, c); lbox('metal', w, x === -3 ? 6.2 : 4.6, 0.25, x, roof, zf + 1.55, SD.steelDark); }
    // exterior (south and the ends): columns at the plaza, two long glass bands, white top band
    lbox('plain', half * 2 - 4, Math.max(0.5, f - 2 - gS), 0.3, 0, gS, zb + 0.05, SD.dark);
    for (let x = -half + 2; x <= half - 2 + 0.1; x += 7.2) lbox('conc', 1.0, Math.max(0.5, f - 2 - gS), 1.0, x, gS, zb + 0.9, SD.concrete);
    lbox('conc', half * 2 + 0.6, 1.2, 1.8, 0, f - 2.6, zb + 0.6, SD.concrete);
    for (const y0 of [f + 2, f + 9, f + 16.5]) lglass(half * 2 + 0.3, 3.0, zb + 0.15 - (zf + 0.6), 0, y0, (zb + 0.15 + zf + 0.6) / 2, 0.4);
    lbox('metal', half * 2 + 0.3, 7.3, 0.3, 0, roof - 7.3, zb + 0.05, SD.white);
    lglass(half * 2 - 6, 1.3, 0.36, 0, roof - 4.2, zb + 0.05, 0.3);
    // twin boards on posts at the south corners, angled toward midfield
    for (const s of [-1, 1]) {
      const cx = s * 45, cz = sFront + 2, rot = s * 0.32;
      const bw = 13, bh = 8, by = f + 22;
      const p = (dx: number, dz: number): [number, number] => [cx + Math.cos(rot) * dx + Math.sin(rot) * dz, cz - Math.sin(rot) * dx + Math.cos(rot) * dz];
      const gB = Math.min(g0(cx, cz), f);
      for (const dx of [-3.8, 3.8]) { const [x, z] = p(dx, 0.6); lbox('metal', 0.9, by - gB, 0.9, x, gB - 0.5, z, SD.steel, rot); }
      { const [x, z] = p(0, 0.6); lbox('metal', bw + 1, 0.8, 2.2, x, by - 0.8, z, SD.steel, rot); }
      { const [x, z] = p(0, 0); lbox('metal', bw + 1.2, bh + 2.8, 1.6, x, by, z, SD.white, rot); }
      { const [x, z] = p(0, -0.82); lbox('glow', bw, bh - 0.2, 0.1, x, by + 2.6, z, SD.screen, rot); }
      { const [x, z] = p(0, -0.85); lbox('glow', bw * 0.55, bh * 0.45, 0.1, x, by + 4.2, z, '#c98d1c', rot); }
      for (const [dx, c] of [[-4.3, '#2f7d3a'], [0, '#e9e6de'], [4.3, SD.red]] as const) { const [x, z] = p(dx, -0.82); lbox('glow', 4.1, 1.9, 0.1, x, by + 0.35, z, c, rot); }
      // back of the board: white with a gold pitchfork
      const [bkx, bkz] = p(0, 0.83);
      const back = V(bkx, bkz, 0);
      const bx = EX.clone().applyAxisAngle(UP, rot), bn = EZ.clone().applyAxisAngle(UP, rot);
      const ol = pitchforkOutline();
      const shape = new THREE.Shape(ol.map(([x, y]) => new THREE.Vector2(x, y)));
      const pts = shape.getPoints();
      const tri = THREE.ShapeUtils.triangulateShape(pts, []);
      const P3 = pts.map((q) => new THREE.Vector3(back.x, by + 1.6 + q.y * 7.2, back.z).addScaledVector(bx, q.x * 6.5).addScaledVector(bn, 0.05));
      for (const [a, b, c] of tri) sink.quad('goldGlow', P3[a], P3[b], P3[c], P3[c].clone().lerp(P3[a], 0.0001), bn);
    }
  }

  // ------------------------------------------------------------------ corner light poles
  for (const [lx, lz] of [[-66, -86], [-68, 84], [70, -84], [70, 86]] as const) {
    const g = g0(lx, lz);
    const face = V(0, 0, 0).sub(V(lx, lz, 0)).normalize();
    metal.cylinder(0.45, 0.8, f + 46 - g, ...(([x, z]) => [x, (f + 46 + g) / 2, z] as const)(W(lx, lz)), SD.steel, { segments: 10 });
    lightBank(V(lx, lz, f + 46), face, 0.1, 7, 5.5);
  }

  // ------------------------------------------------------------------ cut bedrock behind the west tower
  // The butte's east flank was excavated for the bowl in 1958: a rough, steep rock skin from the tower's back
  // up onto the slope, jittered so the smooth terrain reads as broken rock right behind the stands.
  {
    const ds = [towerBack + 1.5, towerBack + 5, towerBack + 9, towerBack + 14, towerBack + 20];
    const nz = 40, z0 = -LS - 30, z1 = LS - 20;
    const hash = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
    const rp = (k: number, j: number) => {
      const lz = z0 + (k / nz) * (z1 - z0), d = ds[j] + (hash(k, j + 7) - 0.5) * 1.6;
      const g = g0(wx(d), lz);
      const edge = Math.min(1, Math.min(k, nz - k) / 6); // taper into the terrain at both ends
      const lift = j === 0 ? -3 : j === ds.length - 1 ? -0.6 : (0.6 + 2.6 * hash(k + 3, j)) * edge + (j === 1 ? 2.2 * edge : 0);
      return V(wx(d), lz, (j === 0 ? Math.min(g, f + 9) : g) + lift);
    };
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ds.length - 1; j++) {
        const p00 = rp(k, j), p10 = rp(k + 1, j), p01 = rp(k, j + 1), p11 = rp(k + 1, j + 1);
        const n = new THREE.Vector3().subVectors(p10, p00).cross(new THREE.Vector3().subVectors(p01, p00));
        if (n.y < 0) n.negate();
        sink.quad((k + j) % 3 ? 'rockCut' : 'rock', p00, p10, p11, p01, n.normalize().add(EX.clone().multiplyScalar(0.3)));
      }
    }
  }

  // ------------------------------------------------------------------ geometry from the quad sets
  const I = new THREE.Matrix4();
  const keys: [string, Target, string][] = [
    ['walk', 'conc', SD.walk], ['aisle', 'conc', SD.aisle], ['aisleRiser', 'conc', '#b9b5ad'], ['wall', 'conc', SD.concrete], ['frontWall', 'conc', '#9aa19c'],
    ['soffit', 'conc', '#bdb8b0'], ['fascia', 'metal', SD.white], ['riser', 'plain', SD.riser], ['bench', 'metal', SD.bench],
    ['chair', 'plain', SD.chair], ['chairBack', 'plain', SD.chairBack], ['gold', 'plain', SD.goldSeat], ['goldBack', 'plain', '#c99216'],
    ['dark', 'plain', SD.dark], ['rail', 'metal', '#9fa8ad'], ['tunnelFrame', 'plain', SD.gold], ['rock', 'rock', C.BUTTE_ROCK], ['rockCut', 'rock', C.BUTTE_ROCK_CUT],
  ];
  // Seating, treads and aisles go to their own mesh so they can take the floodlights' spill at night.
  const lit = new Set(['walk', 'aisle', 'aisleRiser', 'frontWall', 'riser', 'bench', 'chair', 'chairBack', 'gold', 'goldBack', 'rail']);
  const seatMb = new MeshBuilder();
  for (const [key, t, color] of keys) {
    const g = sink.geometry(key);
    if (!g) continue;
    if (lit.has(key)) seatMb.add(g, I, color);
    else tgt(t)!.add(g, I, color);
    g.dispose();
  }
  for (const [key, color] of [['goldGlow', SD.gold], ['fieldGold', SD.goldGlow], ['apron', SD.apron]] as const) {
    const g = sink.geometry(key);
    if (g) { fx.add(g, I, color, 'glow'); g.dispose(); }
  }

  // ------------------------------------------------------------------ collision
  const footprints: Poly[] = [];
  const quadFP = (pts: THREE.Vector3[]) => footprints.push(pts.map((v) => [v.x, v.z]) as Poly);
  for (let i = 0; i < NR; i++) {
    if (tunnelAt(i)) continue;
    quadFP([ringPt(i, 0.3, 0), ringPt(i + 1, 0.3, 0), ringPt(i + 1, lowerBack, 0), ringPt(i, lowerBack, 0)]);
  }
  const rect = (x0: number, x1: number, z0: number, z1: number) => quadFP([V(x0, z0, 0), V(x1, z0, 0), V(x1, z1, 0), V(x0, z1, 0)]);
  rect(wx(towerBack + 1), wx(lowerBack), -LS - 4, LS + 4);
  rect(A0 + lowerBack, A0 + eastBack, -LS, LS);
  rect(-38, 38, -(nFront + 62), -nFront);
  rect(-37, 37, sFront, sFront + 29);
  void SB;

  const group = kit.build('stadium');
  for (const child of [...seatMb.build('stadium-seats').children]) {
    (child as THREE.Mesh).material = seatMaterial;
    group.add(child);
  }
  group.add(buildGoldA(heightAt));
  const lensGeo = mergeGeometries(lenses, false);
  lenses.forEach((g) => g.dispose());
  lensBox.dispose();
  if (lensGeo) {
    const heads = new THREE.Mesh(lensGeo, floodLensMaterial);
    heads.name = 'stadium:floodlights';
    group.add(heads);
  }
  // the flood pool covers the pitch and the stands, in the bowl's own frame
  floodFrameUniform.value.set(fcx, fcz, ex.x, ex.y);
  floodSizeUniform.value.set(A0 + 38, B0 + 24, f, 46);
  floodLights.level = 0;
  floodLights.night = -1;
  return { id: lm.id, group, footprints, update: (dt) => updateFloodlights(dt) };
}


/** Stand surfaces: matte vertex colour with world-space grain, lifted by floodlight spill after dark. */
const seatMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05 });
patch(seatMaterial, {
  key: 'asu-stadium-seats',
  diffuse: /* glsl */ `
  {
    float n = asuFbm(vWPos.xz * 0.9 + vWPos.y * 0.7);
    diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.12 * uDetail;
  }`,
  emissive: 'totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.34;',
});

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

/** Small deterministic bumps (metres) for the painted rock / concrete surface of the "A". */
function aBump(x: number, z: number): number {
  const h = (i: number, j: number) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return v - Math.floor(v); };
  const cell = 0.9, fx = x / cell, fz = z / cell, ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const n = (h(ix, iz) * (1 - sx) + h(ix + 1, iz) * sx) * (1 - sz) + (h(ix, iz + 1) * (1 - sx) + h(ix + 1, iz + 1) * sx) * sz;
  return (n - 0.5) * 2 * GOLD_A_SPEC.bump + Math.sin(x * 2.9 + z * 1.3) * Math.sin(z * 3.7 - x * 0.8) * GOLD_A_SPEC.bump * 0.35;
}

/** Split a 2D contour so no edge is longer than `step`, nudging the new points sideways for a ragged painted edge. */
function roughContour(pts: THREE.Vector2[], step: number, jitter: number, salt: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const len = a.distanceTo(b), n = Math.max(1, Math.ceil(len / step));
    const nx = -(b.y - a.y) / (len || 1), ny = (b.x - a.x) / (len || 1);
    for (let k = 0; k < n; k++) {
      const t = k / n, p = a.clone().lerp(b, t);
      if (k > 0) { const v = Math.sin((i * 31.7 + k * 7.13 + salt) * 12.9898) * 43758.5453; p.x += nx * (v - Math.floor(v) - 0.5) * 2 * jitter; p.y += ny * (v - Math.floor(v) - 0.5) * 2 * jitter; }
      out.push(p);
    }
  }
  return out;
}

/**
 * The 1955 "A": painted reinforced concrete and rock laid flat on the south-west slope of Tempe Butte. Its outline
 * lives in the fitted slope plane (upright for viewers below, top pointing straight up the slope), but every vertex
 * is dropped onto the terrain (heightAt) and lifted only GOLD_A_SPEC.relief, with small bumps, so it drapes over
 * the hillside like the real one. Low ragged side walls reach GOLD_A_SPEC.embed below the ground so it never floats.
 * One mesh, one draw call.
 */
export function buildGoldA(heightAt: (x: number, z: number) => number): THREE.Mesh {
  const spec = GOLD_A_SPEC;
  const a = toLocal(GOLD_A.lat, GOLD_A.lon);
  const fit = fitSlope(heightAt, a.x, a.z, spec.width * 0.6);
  // Basis: n = slope normal, u = straight up the slope, r = u x n (viewer's right when looking uphill)
  const n = new THREE.Vector3(-fit.gx, 1, -fit.gz).normalize();
  const g2 = Math.hypot(fit.gx, fit.gz);
  const u = g2 > 1e-4 ? new THREE.Vector3(fit.gx / g2, g2, fit.gz / g2).normalize() : new THREE.Vector3(0, 0, -1);
  u.addScaledVector(n, -u.dot(n)).normalize();
  const r = new THREE.Vector3().crossVectors(u, n).normalize();
  const toWorld = (lx: number, ly: number, lift: number, out: number[]) => {
    const y0 = ly - spec.height / 2;
    const x = a.x + r.x * lx + u.x * y0, z = a.z + r.z * lx + u.z * y0;
    out.push(x, heightAt(x, z) + lift + (lift > 0 ? aBump(x, z) : 0), z);
  };

  // outline (CCW) and counter (CW), subdivided with ragged edges
  const shape = goldAShape();
  let outer = shape.getPoints();
  let hole = shape.holes[0].getPoints();
  if (outer.length > 1 && outer[0].equals(outer[outer.length - 1])) outer.pop();
  if (hole.length > 1 && hole[0].equals(hole[hole.length - 1])) hole.pop();
  if (THREE.ShapeUtils.isClockWise(outer)) outer.reverse();
  if (!THREE.ShapeUtils.isClockWise(hole)) hole.reverse();
  outer = roughContour(outer, spec.edgeStep, spec.edgeJitter, 1);
  hole = roughContour(hole, spec.edgeStep, spec.edgeJitter, 2);

  // top face: triangulate, then split long edges so the surface follows the terrain closely
  const all = [...outer, ...hole];
  const tris: [THREE.Vector2, THREE.Vector2, THREE.Vector2][] = [];
  const split = (p: THREE.Vector2, q: THREE.Vector2, w: THREE.Vector2, depth: number): void => {
    const e = [p.distanceTo(q), q.distanceTo(w), w.distanceTo(p)];
    const m = Math.max(...e);
    if (m <= spec.meshStep || depth > 12) { tris.push([p, q, w]); return; }
    if (m === e[0]) { const c = p.clone().lerp(q, 0.5); split(p, c, w, depth + 1); split(c, q, w, depth + 1); }
    else if (m === e[1]) { const c = q.clone().lerp(w, 0.5); split(p, q, c, depth + 1); split(p, c, w, depth + 1); }
    else { const c = w.clone().lerp(p, 0.5); split(p, q, c, depth + 1); split(c, q, w, depth + 1); }
  };
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(outer, [hole])) {
    const p = all[i], q = all[j], w = all[k];
    const ccw = (q.x - p.x) * (w.y - p.y) - (q.y - p.y) * (w.x - p.x) > 0;
    if (ccw) split(p, q, w, 0); else split(p, w, q, 0);
  }
  const topPos: number[] = [];
  for (const [p, q, w] of tris) for (const v of [p, q, w]) toWorld(v.x, v.y, spec.relief, topPos);
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
  const topI = mergeVertices(top, 1e-4);
  topI.computeVertexNormals();

  // ragged side walls from the painted top down below the ground
  const wallPos: number[] = [];
  for (const loop of [outer, hole]) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      const pt: number[] = [], qt: number[] = [], pb: number[] = [], qb: number[] = [];
      toWorld(p.x, p.y, spec.relief, pt); toWorld(q.x, q.y, spec.relief, qt);
      toWorld(p.x, p.y, -spec.embed, pb); toWorld(q.x, q.y, -spec.embed, qb);
      wallPos.push(...pt, ...pb, ...qb, ...pt, ...qb, ...qt);
    }
  }
  const walls = new THREE.BufferGeometry();
  walls.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
  walls.computeVertexNormals();

  const geo = mergeGeometries([topI.toNonIndexed(), walls])!;
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, goldAMaterial);
  mesh.name = 'stadium:goldA';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.aSpec = { ...spec, depth: spec.relief + spec.embed };
  return mesh;
}
