import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { MeshBuilder } from '../../engine/meshBuilder';
import { circlePoly } from '../geom';
import { groundUnder, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * ASU Gammage (Frank Lloyd Wright, 1964): a round rose-terracotta drum ringed by
 * slender columns carrying a scalloped arch band, plus two long pedestrian
 * bridges that sweep out from the upper lobby to the ground.
 */
export function buildGammage({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const b = new MeshBuilder();
  const { x, z } = lm;
  const base = groundUnder(heightAt, x, z, 90, 90) - 0.2;
  const rose = PALETTE.GAMMAGE_ROSE;
  const R = 34;

  // Podium and inner drum
  b.cylinder(R + 4, R + 5, 1.2, x, base + 0.6, z, PALETTE.ADOBE_STUCCO, { segments: 48 });
  b.cylinder(R - 4, R - 3, 20, x, base + 11, z, rose, { segments: 48 });
  // Upper drum (fly tower) and roof disc
  b.cylinder(R - 12, R - 11, 8, x, base + 25, z, rose, { segments: 40 });
  b.cylinder(R - 2, R - 2, 0.8, x, base + 21.4, z, EXTENDED.WHITE_TRIM, { segments: 48 });
  b.cylinder(R - 13, R - 13, 0.6, x, base + 29.2, z, EXTENDED.WHITE_TRIM, { segments: 40 });

  // Colonnade: 50 slim columns with a scalloped arch band (half-discs) on top
  const n = 50;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const cx = x + Math.cos(a) * R, cz = z + Math.sin(a) * R;
    b.cylinder(0.35, 0.45, 17, cx, base + 1.2 + 8.5, cz, rose, { segments: 6 });
    // arch scallop between this column and the next
    const a2 = ((i + 0.5) / n) * Math.PI * 2;
    const ax = x + Math.cos(a2) * R, az = z + Math.sin(a2) * R;
    const arch = new THREE.CylinderGeometry(2.1, 2.1, 0.6, 10, 1, false, 0, Math.PI);
    b.geometry(arch, ax, base + 18.2, az, rose, { rotX: Math.PI / 2, rotY: -a2 + Math.PI / 2, rotZ: Math.PI });
    arch.dispose();
    // round lobby window discs on the drum
    if (i % 2 === 0) b.cylinder(0.9, 0.9, 0.3, x + Math.cos(a) * (R - 3.9), base + 14, z + Math.sin(a) * (R - 3.9), EXTENDED.LAMP_GLOW, { segments: 10, rotX: Math.PI / 2, rotY: -a + Math.PI / 2, channel: 'glow' });
  }
  b.cylinder(R + 1.2, R + 1.2, 1.2, x, base + 19.2, z, rose, { segments: 50, open: true });
  b.cylinder(R + 1.4, R + 1.4, 0.4, x, base + 20.5, z, EXTENDED.WHITE_TRIM, { segments: 50 });

  // Two sweeping pedestrian bridges, descending in an arc from the lobby level.
  // Built as continuous deck + parapet segments so they read as one smooth ribbon.
  for (const dir of [-1, 1]) {
    const start = dir > 0 ? Math.PI * 0.15 : Math.PI * 0.85;
    const steps = 28;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s < steps; s++) {
      const t = s / (steps - 1);
      const a = start + dir * t * 0.55;
      const r = R + 4 + t * 48;
      const bx = x + Math.cos(a) * r, bz = z + Math.sin(a) * r;
      const ground = heightAt(bx, bz);
      // gentle ease so the bridge leaves the lobby level flat and lands softly
      const e = t * t * (3 - 2 * t);
      pts.push(new THREE.Vector3(bx, THREE.MathUtils.lerp(base + 9, ground + 0.1, e), bz));
    }
    for (let s = 0; s < steps - 1; s++) {
      const p0 = pts[s], p1 = pts[s + 1];
      b.segment(p0, p1, 4.2, 0.6, PALETTE.ADOBE_STUCCO);
      for (const side of [-1, 1]) b.segment(new THREE.Vector3(p0.x, p0.y + 0.6, p0.z), new THREE.Vector3(p1.x, p1.y + 0.6, p1.z), 0.25, 1.0, rose, { offsetX: side * 2.0 });
      const ground = heightAt(p0.x, p0.z);
      if (s % 5 === 3 && p0.y - ground > 2) b.cylinder(0.45, 0.55, p0.y - ground, p0.x, ground + (p0.y - ground) / 2, p0.z, rose, { segments: 8 });
    }
  }
  // Marquee plaza toward Apache Blvd
  const py = heightAt(x, z + R + 14);
  b.box(46, 0.16, 12, x, py + 0.05, z + R + 14, PALETTE.CONCRETE_WALK);
  return { id: lm.id, group: b.build('gammage'), footprints: [circlePoly(x, z, R + 1.5, 28)] };
}
