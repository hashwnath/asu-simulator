import * as THREE from 'three';
import { LM_COLORS as C, PALM_WALK_BREAKS, PALM_WALK_PATH } from '../../config/landmarks';
import { LandmarkKit, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * About 110 Medjool date palms since the 2016-17 replanting (ASU News, 2016-07-29): two rows of 55.
 * The palms themselves are planted by the vegetation module (plants/placement.ts palmWalkSpots, 55 a row,
 * 6.6 m off the centreline); this constant is the cross-check for that count.
 */
export const PALM_WALK_PALMS = 110;

/**
 * Palm Walk: the north-south pedestrian mall from the University Drive bridge to
 * the Sun Devil Fitness Complex (https://en.wikipedia.org/wiki/Palm_Walk). The tall
 * Mexican fan palms were replaced in 2016-17 by about 110 Medjool date palms,
 * shorter and wider (https://news.asu.edu/20160729-sun-devil-life-new-trees-installed-palm-walk).
 * Who draws what: the 9 m walk surface and its lamps come from paths.ts, the palms
 * from the vegetation module, the benches from props.ts. This module adds the
 * edge detail between them: brick bands along both edges, the decomposed-granite
 * palm strips with brick header curbs (left open at the cross malls), and the
 * monument sign at the north end. It follows the OSM centreline (PALM_WALK_PATH).
 */
export function buildPalmWalk({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  // Placed by its own OSM path (absolute local metres); lm is not used for placement.
  const pts = PALM_WALK_PATH.map(([x, z]) => new THREE.Vector2(x, z));
  const kit = new LandmarkKit();
  const bricks = kit.s('brickPavers'), dg = kit.s('granite');
  const HALF = 4.5, BAND = 0.6, STRIP = 2.6, ROW = HALF + BAND + STRIP / 2; // palms (6.6 m out) stand in the DG strips

  const inBreak = (z: number) => PALM_WALK_BREAKS.some(([a, b]) => z > a && z < b);
  // Arc-length samples along the path
  const segs: { a: THREE.Vector2; b: THREE.Vector2; len: number; dir: THREE.Vector2; nrm: THREE.Vector2; s0: number }[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const len = a.distanceTo(b);
    if (len < 0.01) continue;
    const dir = b.clone().sub(a).divideScalar(len);
    segs.push({ a, b, len, dir, nrm: new THREE.Vector2(-dir.y, dir.x), s0: total });
    total += len;
  }
  const at = (s: number) => {
    const seg = segs.find((g) => s <= g.s0 + g.len) ?? segs[segs.length - 1];
    const t = s - seg.s0;
    return { p: seg.a.clone().addScaledVector(seg.dir, t), dir: seg.dir, nrm: seg.nrm };
  };

  // Edge bands and palm strips in ~8 m pieces that follow the ground
  const piece = 8;
  for (let s = 0; s < total; s += piece) {
    const len = Math.min(piece, total - s);
    const { p, dir } = at(s + len / 2);
    const yaw = Math.atan2(dir.x, dir.y);
    const y = heightAt(p.x, p.y);
    for (const side of [-1, 1]) {
      const n = at(s + len / 2).nrm;
      const ex = p.x + n.x * side * (HALF + BAND / 2), ez = p.y + n.y * side * (HALF + BAND / 2);
      bricks.box(BAND, 0.2, len + 0.04, ex, y + 0.01, ez, C.BRICK_PAVER, { rotY: yaw });
      if (!inBreak(p.y)) {
        const sx = p.x + n.x * side * ROW, sz = p.y + n.y * side * ROW;
        dg.box(STRIP, 0.14, len + 0.04, sx, y + 0.01, sz, C.DG_PATH, { rotY: yaw });
        bricks.box(0.22, 0.27, len + 0.04, p.x + n.x * side * (ROW + STRIP / 2), y, p.y + n.y * side * (ROW + STRIP / 2), C.BRICK_PAVER, { rotY: yaw }); // header curb
      }
    }
  }

  // Monument sign at the north end (maroon panel on a stucco plinth)
  const head = at(1);
  const sx = head.p.x + head.nrm.x * (ROW + 3.5), sz = head.p.y + head.nrm.y * (ROW + 3.5);
  const sy = heightAt(sx, sz);
  const yawN = Math.atan2(head.dir.x, head.dir.y) + Math.PI / 2;
  kit.s('stucco').box(6, 1.3, 0.8, sx, sy, sz, C.MU_PRECAST, { rotY: yawN });
  kit.s('plain').box(5.2, 0.55, 0.85, sx, sy + 0.55, sz, C.SEAT_MAROON, { rotY: yawN });

  void lm;
  return { id: 'palmWalk', group: kit.build('palmWalk'), footprints: [] };
}
