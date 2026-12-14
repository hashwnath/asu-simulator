import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { GOLD_A } from '../../config/landmarks';
import { MeshBuilder } from '../../engine/meshBuilder';
import type { Poly } from '../geom';
import { toLocal } from '../projection';
import { groundUnder, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Sun Devil Stadium nestled at the foot of Tempe Butte, plus the glowing
 * ASU Gold "A" laid on the butte's south slope.
 */
export function buildStadium({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const b = new MeshBuilder();
  const { x, z } = lm;
  const base = groundUnder(heightAt, x, z, 60, 90) - 0.3;
  const footprints: Poly[] = [];

  // Field (long axis north-south) with gold end zones and maroon midfield logo disc
  b.box(56, 0.2, 112, x, base, z, PALETTE.CAMPUS_LAWN);
  for (const s of [-1, 1]) b.box(48.8, 0.24, 9.1, x, base + 0.01, z + s * 50.3, s > 0 ? PALETTE.ASU_MAROON : PALETTE.ASU_GOLD);
  b.cylinder(5, 5, 0.26, x, base + 0.01, z, PALETTE.ASU_GOLD, { segments: 24 });
  for (let i = -4; i <= 4; i++) b.box(48.8, 0.22, 0.3, x, base + 0.02, z + i * 9.1, EXTENDED.WHITE_TRIM);

  // Seating bowl: three stacked elliptical rings of sloped seating slabs that
  // rise outward, wrapped by an outer facade wall.
  const segs = 56;
  const rings = [
    { in: [34, 64], out: [46, 76], y0: 0.4, y1: 7, seat: PALETTE.ASU_MAROON },
    { in: [46, 76], out: [58, 88], y0: 7, y1: 14, seat: PALETTE.ASU_GOLD },
    { in: [58, 88], out: [70, 100], y0: 14, y1: 22, seat: PALETTE.ASU_MAROON },
  ];
  const P = (rx: number, rz: number, a: number, y: number) => new THREE.Vector3(x + Math.cos(a) * rx, base + y, z + Math.sin(a) * rz);
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2, am = (a0 + a1) / 2;
    // leave tunnels open at the north and south ends so you can walk onto the field
    const endGap = Math.abs(Math.sin(am)) > 0.985;
    for (const r of rings) {
      const inner = P(r.in[0], r.in[1], am, r.y0), outer = P(r.out[0], r.out[1], am, r.y1);
      const midR = [(r.in[0] + r.out[0]) / 2, (r.in[1] + r.out[1]) / 2];
      const width = P(midR[0], midR[1], a0, 0).distanceTo(P(midR[0], midR[1], a1, 0)) + 0.5;
      b.segment(inner, outer, width, 1.0, PALETTE.CONCRETE_WALK); // structural slab
      const s0 = inner.clone().lerp(outer, 0.12).setY(inner.y + (outer.y - inner.y) * 0.12 + 0.9);
      const s1 = inner.clone().lerp(outer, 0.92).setY(inner.y + (outer.y - inner.y) * 0.92 + 0.9);
      b.segment(s0, s1, width - 0.9, 0.35, r.seat); // seating
    }
    // Outer facade wall (sandstone, with maroon pylons every few bays)
    const w0 = P(70.5, 100.5, a0, 0), w1 = P(70.5, 100.5, a1, 0);
    if (!endGap) b.segment(w0, w1, 1.4, 23, i % 7 === 0 ? PALETTE.ASU_MAROON : PALETTE.SANDSTONE_BASE);
    else b.segment(w0.clone().setY(base + 7), w1.clone().setY(base + 7), 1.4, 16, PALETTE.SANDSTONE_BASE); // tunnel lintel
    // Collision: the bowl ring between the field edge and the facade
    const o0 = [x + Math.cos(a0) * 71, z + Math.sin(a0) * 101], o1 = [x + Math.cos(a1) * 71, z + Math.sin(a1) * 101];
    const i0 = [x + Math.cos(a0) * 34, z + Math.sin(a0) * 64], i1 = [x + Math.cos(a1) * 34, z + Math.sin(a1) * 64];
    if (!endGap) footprints.push([[i0[0], i0[1]], [i1[0], i1[1]], [o1[0], o1[1]], [o0[0], o0[1]]] as Poly);
  }
  // Press box along the west sideline, sitting on the upper ring
  b.box(9, 9, 72, x - 74, base + 22, z, PALETTE.SANDSTONE_BASE);
  b.box(9.4, 2, 70, x - 74, base + 26, z, EXTENDED.GLASS, { channel: 'window', lit: 0.1 });
  b.box(10, 0.8, 74, x - 74, base + 31, z, PALETTE.ARCADE_SHADOW);
  // Scoreboard above the south end zone, facing the field
  b.box(32, 13, 3, x, base + 18, z + 104, EXTENDED.SPARKY_DARK);
  b.box(28, 9, 0.6, x, base + 20, z + 102.4, PALETTE.ASU_MAROON, { channel: 'glow' });
  b.box(1.2, 18, 1.2, x - 12, base, z + 104, PALETTE.ARCADE_SHADOW);
  b.box(1.2, 18, 1.2, x + 12, base, z + 104, PALETTE.ARCADE_SHADOW);
  // Light towers
  for (const [lx, lz] of [[-80, -66], [80, -66], [-80, 66], [80, 66]]) {
    b.cylinder(0.6, 0.9, 38, x + lx, base + 19, z + lz, PALETTE.ARCADE_SHADOW, { segments: 6 });
    b.box(7, 3, 1, x + lx, base + 37, z + lz, EXTENDED.LAMP_GLOW, { channel: 'glow', rotY: Math.atan2(-lx, -lz) });
  }

  // ---- The Gold "A" on Tempe Butte ----
  const a = toLocal(GOLD_A.lat, GOLD_A.lon);
  const ay = heightAt(a.x, a.z);
  // Slope normal -> tilt the letter to lie on the hillside
  const e = 3;
  const sx = (heightAt(a.x + e, a.z) - heightAt(a.x - e, a.z)) / (2 * e);
  const sz = (heightAt(a.x, a.z + e) - heightAt(a.x, a.z - e)) / (2 * e);
  const normal = new THREE.Vector3(-sx, 1, -sz).normalize();
  const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
  const letter = new MeshBuilder();
  const gold = PALETTE.ASU_GOLD;
  // Letter in its own plane (x right, z down-slope toward viewer = +z), 24 m tall
  const H = 24, Wd = 18, t = 3.4;
  const leg = Math.atan2(Wd / 2, H);
  const legLen = Math.hypot(Wd / 2, H);
  for (const s of [-1, 1]) letter.box(t, 1.4, legLen, (s * Wd) / 4, 0, 0, gold, { rotY: s * leg, channel: 'glow' });
  letter.box(Wd * 0.48, 1.4, t * 0.9, 0, 0, H * 0.12, gold, { channel: 'glow' });
  letter.box(Wd * 0.3, 1.4, t * 0.8, 0, 0, -H * 0.5 + 1.5, gold, { channel: 'glow' });
  const aGroup = letter.build('goldA');
  aGroup.quaternion.copy(tilt);
  aGroup.position.set(a.x, ay + 0.4, a.z);

  const group = b.build('stadium');
  group.add(aGroup);
  return { id: lm.id, group, footprints };
}
