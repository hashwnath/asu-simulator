import * as THREE from 'three';
import { LM_COLORS as C, PALM_WALK_BREAKS, PALM_WALK_PATH } from '../../config/landmarks';
import { LandmarkKit, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * About 110 Medjool date palms since the 2016-17 replanting (ASU News, 2016-07-29): two rows of 55.
 * The palms themselves are planted by the vegetation module (plants/placement.ts palmWalkSpots, 55 a row,
 * 6.6 m off the centreline); this constant is the cross-check for that count.
 */
export const PALM_WALK_PALMS = 110;

/** Colours read off the 2025 eye-level photo (Commons "ASU Palm Walk 2025", CC0). */
const PW = {
  CONCRETE: '#B4AFA6', // light grey broom-finished concrete
  JOINT: '#8F8A82', // saw-cut joints
  CURB: '#A39E95',
  GRAVEL: '#B9A58D', // desert gravel strip with river rock
  ROCK: '#8C7B6A',
  LAWN: '#7FA04A',
} as const;

/**
 * Palm Walk: the north-south pedestrian mall from the University Drive bridge to the Sun Devil
 * Fitness Complex (https://en.wikipedia.org/wiki/Palm_Walk), replanted in 2016-17 with Medjool date
 * palms (https://cfo.asu.edu/palm-walk). Today it is a plain light grey concrete walk, about 6 m wide,
 * with rectangular saw-cut joints and no paving pattern; the palms stand in the ground strips either
 * side, desert gravel with river rock on the west and lawn on the east in the photographed section
 * (Commons "ASU Palm Walk 2025"). Who draws what: the base walk surface and its lamps come from
 * paths.ts, the palms from the vegetation module, the benches from props.ts. This module lays the
 * concrete walk and the two ground strips over that base, and the monument sign at the north end.
 * It follows the OSM centreline (PALM_WALK_PATH).
 */
export function buildPalmWalk({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  // Placed by its own OSM path (absolute local metres); lm is not used for placement.
  const pts = PALM_WALK_PATH.map(([x, z]) => new THREE.Vector2(x, z));
  // the OSM walk reaches on north to the south kerb of University Drive (paths.json palmwalk way)
  if (pts[0].y > -82) pts.unshift(new THREE.Vector2(pts[0].x, -82));
  const kit = new LandmarkKit();
  const gravel = kit.s('granite'), lawn = kit.s('grass'), rock = kit.s('rocky'), plain = kit.s('plain');
  const WALK = 3.2; // half width of the concrete
  const STRIP_OUT = 9.0; // the ground strips reach past the palm rows (6.6 m out)
  const TOP = 0.3; // above the base walk (paths.ts lifts it 0.2), with margin for terrain bumps between samples

  const inBreak = (z: number) => PALM_WALK_BREAKS.some(([a, b]) => z > a && z < b);
  const segs: { a: THREE.Vector2; len: number; dir: THREE.Vector2; nrm: THREE.Vector2; s0: number }[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const len = a.distanceTo(b);
    if (len < 0.01) continue;
    const dir = b.clone().sub(a).divideScalar(len);
    segs.push({ a, len, dir, nrm: new THREE.Vector2(-dir.y, dir.x), s0: total });
    total += len;
  }
  const at = (s: number) => {
    const seg = segs.find((g) => s <= g.s0 + g.len) ?? segs[segs.length - 1];
    return { p: seg.a.clone().addScaledVector(seg.dir, s - seg.s0), dir: seg.dir, nrm: seg.nrm };
  };

  // Concrete walk and ground strips in 6.4 m pieces (two joint bays) that follow the ground
  const piece = 6.4;
  let rocks = 0;
  for (let s = 0; s < total; s += piece) {
    const len = Math.min(piece, total - s);
    const { p, dir, nrm } = at(s + len / 2);
    const yaw = Math.atan2(dir.x, dir.y);
    // highest ground under a band from offset o0 to o1 across this piece, so no part of the base walk shows through
    const groundMax = (o0: number, o1: number) => {
      let m = -Infinity;
      for (const o of [o0, (o0 + o1) / 2, o1]) for (const t of [-len / 2, 0, len / 2]) m = Math.max(m, heightAt(p.x + nrm.x * o + dir.x * t, p.y + nrm.y * o + dir.y * t));
      return m;
    };
    const crossing = inBreak(p.y);
    const half = crossing ? 4.5 : WALK; // the cross malls are paved edge to edge
    const y = groundMax(-half - 0.3, half + 0.3);
    plain.box(half * 2, TOP, len + 0.02, p.x, y, p.y, PW.CONCRETE, { rotY: yaw }); // smooth trowelled slab
    // saw-cut joints: one across every 3.2 m, one down the middle
    for (const t of [-len / 2, 0]) {
      const jx = p.x + dir.x * t, jz = p.y + dir.y * t;
      plain.box(half * 2 - 0.1, TOP + 0.006, 0.035, jx, y, jz, PW.JOINT, { rotY: yaw });
    }
    plain.box(0.035, TOP + 0.006, len, p.x, y, p.y, PW.JOINT, { rotY: yaw });
    if (crossing) continue;
    for (const side of [-1, 1]) {
      // flush concrete edge, then the strip the palms stand in
      const ex = p.x + nrm.x * side * (WALK + 0.15), ez = p.y + nrm.y * side * (WALK + 0.15);
      plain.box(0.3, TOP + 0.01, len + 0.02, ex, y, ez, PW.CURB, { rotY: yaw });
      const mid = (WALK + 0.3 + STRIP_OUT) / 2, w = STRIP_OUT - WALK - 0.3;
      const sx = p.x + nrm.x * side * mid, sz = p.y + nrm.y * side * mid;
      // west is -x: nrm points west when side is +1 on a north-to-south walk
      const west = nrm.x * side < 0;
      const ys = Math.max(y, groundMax(side * (WALK + 0.3), side * STRIP_OUT));
      if (west) gravel.box(w, TOP - 0.005, len + 0.02, sx, ys, sz, PW.GRAVEL, { rotY: yaw });
      else lawn.box(w, TOP - 0.008, len + 0.02, sx, ys, sz, PW.LAWN, { rotY: yaw });
      if (west) {
        // scattered river rock and a few boulders in the gravel
        for (let k = 0; k < 3; k++) {
          const h = hash(s * 3.1 + k * 7.7 + side);
          const off = WALK + 0.8 + h * (w - 1.2), along = (hash(s + k * 13.3) - 0.5) * len;
          const big = (rocks++ % 7) === 0;
          const r = big ? 0.45 + h * 0.25 : 0.14 + h * 0.12;
          rock.geometry(ROCK_GEO, p.x + nrm.x * side * off + dir.x * along, ys + TOP - 0.05, p.y + nrm.y * side * off + dir.y * along, PW.ROCK,
            { scale: [r * 1.3, r * 0.7, r], rotY: h * 6.28 });
        }
      }
    }
  }

  // Monument sign at the north end (maroon panel on a stucco plinth)
  const head = at(1);
  const ROW = 6.6;
  const sx = head.p.x + head.nrm.x * (ROW + 3.5), sz = head.p.y + head.nrm.y * (ROW + 3.5);
  const sy = heightAt(sx, sz);
  const yawN = Math.atan2(head.dir.x, head.dir.y) + Math.PI / 2;
  kit.s('stucco').box(6, 1.3, 0.8, sx, sy, sz, C.MU_PRECAST, { rotY: yawN });
  kit.s('plain').box(5.2, 0.55, 0.85, sx, sy + 0.55, sz, C.SEAT_MAROON, { rotY: yawN });

  void lm;
  return { id: 'palmWalk', group: kit.build('palmWalk'), footprints: [] };
}

/** A lumpy low-poly stone. */
const ROCK_GEO = new THREE.IcosahedronGeometry(1, 0);

/** Deterministic 0..1 hash. */
function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
