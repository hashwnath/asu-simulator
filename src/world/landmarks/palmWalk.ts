import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { PALM_WALK_LINE } from '../../config/landmarks';
import { MeshBuilder } from '../../engine/meshBuilder';
import { solidMaterial } from '../../engine/materials';
import { toLocal } from '../projection';
import { palmGeometry } from '../vegetation';
import type { LandmarkBuild, LandmarkContext } from './common';

/**
 * Palm Walk: a brick-paver spine flanked by dual rows of tall Mexican fan
 * palms, with maroon and gold banners. Palms are one InstancedMesh.
 */
export function buildPalmWalk({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const n = toLocal(PALM_WALK_LINE.north.lat, PALM_WALK_LINE.north.lon);
  const s = toLocal(PALM_WALK_LINE.south.lat, PALM_WALK_LINE.south.lon);
  const len = Math.hypot(s.x - n.x, s.z - n.z);
  const dx = (s.x - n.x) / len, dz = (s.z - n.z) / len; // along
  const px = -dz, pz = dx; // across
  const b = new MeshBuilder();
  const yaw = Math.atan2(dx, dz);

  // Paver spine in segments that follow the terrain, with a darker border band.
  const seg = 10;
  for (let t = 0; t < len; t += seg) {
    const cx = n.x + dx * (t + seg / 2), cz = n.z + dz * (t + seg / 2);
    const y = heightAt(cx, cz);
    b.box(9.6, 0.14, seg + 0.05, cx, y + 0.1, cz, PALETTE.ARCADE_SHADOW, { rotY: yaw });
    b.box(8.4, 0.16, seg + 0.05, cx, y + 0.12, cz, PALETTE.PALM_WALK_PAVER, { rotY: yaw });
    // Cross-bands give the brick-paver rhythm
    b.box(8.4, 0.18, 0.35, cx, y + 0.13, cz, PALETTE.TERRACOTTA_BRICK, { rotY: yaw });
    // Gravel tree beds on both sides
    for (const side of [1, -1]) b.box(2.4, 0.12, seg + 0.05, cx + px * side * 6.2, y + 0.08, cz + pz * side * 6.2, PALETTE.DESERT_GRAVEL, { rotY: yaw });
  }
  // Banners every ~48 m
  for (let t = 20; t < len; t += 48) {
    for (const side of [1, -1]) {
      const cx = n.x + dx * t + px * side * 5.2, cz = n.z + dz * t + pz * side * 5.2;
      const y = heightAt(cx, cz);
      b.cylinder(0.09, 0.12, 5.5, cx, y + 2.75, cz, PALETTE.ARCADE_SHADOW, { segments: 6 });
      b.box(0.08, 1.8, 0.8, cx - px * side * 0.1, y + 3.3, cz - pz * side * 0.1, side > 0 ? PALETTE.ASU_MAROON : PALETTE.ASU_GOLD, { rotY: yaw });
    }
  }
  // Monument sign at the north end
  const ny = heightAt(n.x, n.z);
  b.box(6, 1.6, 0.8, n.x + px * 8.5, ny, n.z + pz * 8.5, PALETTE.ADOBE_STUCCO, { rotY: yaw });
  b.box(5.2, 0.5, 0.9, n.x + px * 8.5, ny + 0.9, n.z + pz * 8.5, PALETTE.ASU_MAROON, { rotY: yaw });

  const group = b.build('palmWalk');

  // Dual rows of palms, 9.5 m apart along the walk
  const spots: [number, number][] = [];
  for (let t = 4; t < len; t += 9.5) for (const side of [1, -1]) spots.push([n.x + dx * t + px * side * 6.2, n.z + dz * t + pz * side * 6.2]);
  const palms = new THREE.InstancedMesh(palmGeometry(), solidMaterial, spots.length);
  palms.name = 'palmWalk:palms';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  spots.forEach(([x, z], i) => {
    const k = 1.0 + ((i * 37) % 11) / 40; // 1.0..1.25: Palm Walk palms are notably tall
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (i * 2.399) % (Math.PI * 2));
    sc.set(k, k, k);
    p.set(x, heightAt(x, z) - 0.1, z);
    palms.setMatrixAt(i, m.compose(p, q, sc));
  });
  palms.castShadow = true;
  palms.computeBoundingSphere();
  group.add(palms);
  void EXTENDED;
  void lm;
  return { id: 'palmWalk', group, footprints: [] };
}
