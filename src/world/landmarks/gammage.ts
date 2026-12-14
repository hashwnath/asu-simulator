import * as THREE from 'three';
import { LANDMARK_SHAPES, LM_COLORS as C } from '../../config/landmarks';
import { circlePoly, type Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, polyBuilding, ringGeometry, type LandmarkBuild, type LandmarkContext } from './common';

/** 50 columns ring the auditorium (SAH Archipedia, Wikipedia). */
export const GAMMAGE_COLUMNS = 50;

/**
 * ASU Gammage (Frank Lloyd Wright, completed 1964).
 * Sources: https://sah-archipedia.org/node/7906 (plan of interlocking circles; 50 reinforced concrete columns
 * faced with "marblecrete" plaster with rose quartz aggregate; precast capitals like parted curtains or date
 * palm fronds; steel frame with brick, stucco and integrally coloured precast; exposed-aggregate ramps carrying
 * interlocking open arches of copper-coated tubular steel that hold light globes ringed by tube circles),
 * https://en.wikipedia.org/wiki/ASU_Gammage (300 x 250 x 80 ft; two 200 ft "flying buttress" ramps to the north
 * and east), https://franklloydwright.org/site/grady-gammage-memorial-auditorium/.
 * The hall and stage-house circles are fitted to the OpenStreetMap outline.
 */
export function buildGammage({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.gammage;
  const kit = new LandmarkKit();
  const rose = kit.s('stucco'), agg = kit.s('aggregate'), metal = kit.s('metal');
  const hx = lm.x + S.hall.x, hz = lm.z + S.hall.z, R = S.hall.r;
  const sx = lm.x + S.stage.x, sz = lm.z + S.stage.z, Rs = S.stage.r;
  const footprintHall = circlePoly(hx, hz, R - 2.2, 40);
  const g = groundRange(heightAt, circlePoly(hx, hz, R + 6, 16));
  const base = g.min - 0.1;
  const colR = R - 1.0; // column centre line
  const springY = 14.2; // arch springing at the column heads
  const fasciaTop = 18.6;

  // Podium terrace (exposed aggregate) and the open plaza ring
  agg.geometry(ringGeometry(0, R + 3.5, 0.55, 64), hx, base, hz, C.AGGREGATE);
  kit.s('pavers').geometry(ringGeometry(R + 3.5, R + 15, 0.16, 64), hx, base, hz, C.CONCRETE_PAVING);

  // Stage house: the smaller circle, rising highest (80 ft overall height)
  rose.cylinder(Rs, Rs, 24.4 - 0.6, sx, base + 0.55 + (24.4 - 0.6) / 2, sz, C.GAMMAGE_ROSE_DEEP, { segments: 48 });
  rose.geometry(ringGeometry(Rs - 0.3, Rs + 0.6, 1.1, 48), sx, base + 23.4, sz, C.GAMMAGE_ROSE);
  kit.s('plain').geometry(ringGeometry(Rs + 0.55, Rs + 0.7, 0.25, 48), sx, base + 24.2, sz, C.GAMMAGE_GOLD);
  rose.cylinder(Rs - 1, Rs - 0.2, 0.5, sx, base + 24.55, sz, C.GAMMAGE_ROOF, { segments: 48 });
  // stage-house pilasters
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const px = sx + Math.cos(a) * (Rs + 0.2), pz = sz + Math.sin(a) * (Rs + 0.2);
    if (Math.hypot(px - hx, pz - hz) < R + 1) continue;
    rose.box(0.7, 22.6, 0.5, px, base + 0.6, pz, C.GAMMAGE_ROSE, { rotY: -a + Math.PI / 2 });
  }

  // Glass-walled lobby inside the colonnade, then the rose drum above it
  kit.s('window').cylinder(R - 4.2, R - 4.2, 9.2, hx, base + 0.55 + 4.6, hz, C.GAMMAGE_ROSE, { segments: 50, channel: 'window' });
  rose.cylinder(R - 4.4, R - 4.4, fasciaTop + 0.3 - 9.6, hx, base + 9.6 + (fasciaTop + 0.3 - 9.6) / 2, hz, C.GAMMAGE_ROSE_DEEP, { segments: 50 });
  rose.geometry(ringGeometry(R - 5, R - 3.6, 0.5, 50), hx, base + 9.6, hz, C.GAMMAGE_ROSE); // lobby lintel band

  // Colonnade: 50 slender columns, palm-like capitals, scalloped arch fascia. The ring runs on behind
  // the stage house, so space it so that exactly 50 columns stand free of the stage and the ramp mouths.
  const blocked = (a: number) => {
    const cx = hx + Math.cos(a) * colR, cz = hz + Math.sin(a) * colR;
    const onRamp = (Math.abs(cz - (hz - colR)) < 4 && Math.abs(cx - hx) < 2.6) || (Math.abs(cx - (hx + colR)) < 4 && Math.abs(cz - hz) < 2.6);
    return onRamp || Math.hypot(cx - sx, cz - sz) < Rs + 0.5;
  };
  const freeCount = (m: number) => { let c = 0; for (let i = 0; i < m; i++) if (!blocked((i / m) * Math.PI * 2)) c++; return c; };
  let n = GAMMAGE_COLUMNS;
  while (n < 100 && freeCount(n) < GAMMAGE_COLUMNS) n++;
  for (let m = n; m < n + 4; m++) if (freeCount(m) === GAMMAGE_COLUMNS) { n = m; break; }
  let columns = 0;
  const span = (2 * Math.PI * colR) / n;
  const spandrel = archSpandrel(span, fasciaTop - springY, 0.7);
  const capPlate = new THREE.BoxGeometry(0.16, 2.3, 0.5).translate(0, 1.15, 0);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const cx = hx + ca * colR, cz = hz + sa * colR;
    // no column inside the stage house or across a ramp mouth (north: -90 deg, east: 0 deg)
    const inStage = blocked(a);
    const tang = -a + Math.PI / 2; // rotY that turns local x along the tangent
    if (!inStage) {
      columns++;
      // shaft: slightly fluted taper, rose marblecrete
      rose.cylinder(0.3, 0.42, springY - 2.4, cx, base + 0.55 + (springY - 2.4 - 0.55) / 2 + 0.28, cz, C.GAMMAGE_ROSE, { segments: 8 });
      rose.cylinder(0.55, 0.55, 0.35, cx, base + 0.75, cz, C.GAMMAGE_ROSE_DEEP, { segments: 8 });
      // capital: plates fanning out along the tangent like parted curtains / date-palm fronds
      for (const [tilt, len] of [[-0.55, 1], [-0.25, 1.1], [0.25, 1.1], [0.55, 1]] as const) {
        rose.geometry(capPlate, cx, base + springY - 2.3, cz, C.GAMMAGE_ROSE, { rotY: tang, rotZ: tilt, scale: [1, len, 1] });
      }
      kit.s('plain').cylinder(0.22, 0.32, 0.3, cx, base + springY - 2.25, cz, C.GAMMAGE_GOLD, { segments: 8 }); // gold collar
    }
    // scalloped fascia panel between this column and the next
    const am = ((i + 0.5) / n) * Math.PI * 2;
    const mx = hx + Math.cos(am) * colR, mz = hz + Math.sin(am) * colR;
    if (Math.hypot(mx - sx, mz - sz) < Rs - 1) continue;
    rose.geometry(spandrel, mx, base + springY, mz, C.GAMMAGE_ROSE, { rotY: -am + Math.PI / 2 });
    // round gold ornament in each spandrel
    kit.s('plain').cylinder(0.42, 0.42, 0.12, mx + Math.cos(am) * 0.4, base + springY + 3.25, mz + Math.sin(am) * 0.4, C.GAMMAGE_GOLD, { segments: 12, rotX: Math.PI / 2, rotY: -am + Math.PI / 2 });
  }
  capPlate.dispose();
  spandrel.dispose();
  // Roof edge: gold band, then a thin cornice and the shallow dome with interlocking circles
  kit.s('plain').geometry(ringGeometry(colR - 0.1, colR + 0.45, 0.3, 64), hx, base + fasciaTop - 0.1, hz, C.GAMMAGE_GOLD);
  rose.geometry(ringGeometry(R - 6, colR + 0.6, 0.6, 64), hx, base + fasciaTop + 0.2, hz, C.GAMMAGE_ROSE);
  const domeH = 3.4, domeR = colR - 0.5;
  const sphereR = (domeR * domeR + domeH * domeH) / (2 * domeH);
  const dome = new THREE.SphereGeometry(sphereR, 64, 6, 0, Math.PI * 2, 0, Math.asin(domeR / sphereR));
  rose.geometry(dome, hx, base + fasciaTop + 0.8 + domeH - sphereR, hz, C.GAMMAGE_ROOF);
  dome.dispose();
  const domeY = (r: number) => base + fasciaTop + 0.8 + domeH - sphereR + Math.sqrt(Math.max(0, sphereR * sphereR - r * r));
  const ringT = new THREE.TorusGeometry(5.2, 0.22, 5, 28).rotateX(Math.PI / 2);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const px = hx + Math.cos(a) * 21, pz = hz + Math.sin(a) * 21;
    if (Math.hypot(px - sx, pz - sz) < Rs) continue;
    rose.geometry(ringT, px, domeY(21) + 0.1, pz, C.GAMMAGE_ROSE);
  }
  rose.geometry(ringT, hx, domeY(0) + 0.05, hz, C.GAMMAGE_ROSE, { scale: 1.6 });
  ringT.dispose();

  // Two 200 ft "flying buttress" ramps (north and east), exposed aggregate, with copper tube arches and globes
  const rampTop = base + 6.2;
  const ramp = (ax: number, az: number, dx: number, dz: number) => {
    const L = 64.5, w = 4.2;
    const nx = -dz, nz = dx; // across the ramp
    const yaw = Math.atan2(dx, dz);
    const acrossYaw = Math.atan2(-nz, nx); // rotY that turns local x across the deck
    const alongYaw = Math.atan2(-dz, dx); // rotY that turns local x along the deck
    const steps = 21;
    let prev: THREE.Vector3 | null = null;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = ax + dx * L * t, pz = az + dz * L * t;
      const ground = heightAt(px, pz);
      const e = t < 0.06 ? 0 : (t - 0.06) / 0.94; // level landing at the lobby, then a steady descent
      const p = new THREE.Vector3(px, THREE.MathUtils.lerp(rampTop, ground + 0.05, e * e * (3 - 2 * e) * 0.3 + e * 0.7), pz);
      if (prev) {
        agg.segment(prev, p, w, 0.55, C.AGGREGATE);
        for (const side of [-1, 1]) agg.segment(new THREE.Vector3(prev.x, prev.y + 0.5, prev.z), new THREE.Vector3(p.x, p.y + 0.5, p.z), 0.3, 0.9, C.AGGREGATE, { offsetX: side * (w / 2 - 0.15) });
        // interlocking arches along each parapet between successive posts
        const slope = Math.atan2(p.y - prev.y, Math.hypot(p.x - prev.x, p.z - prev.z));
        const lr = prev.distanceTo(p) / 2;
        const la = new THREE.TorusGeometry(lr, 0.06, 4, 12, Math.PI);
        for (const side of [-1, 1]) {
          const mx = (prev.x + p.x) / 2 + nx * side * (w / 2 - 0.15), mz = (prev.z + p.z) / 2 + nz * side * (w / 2 - 0.15);
          metal.geometry(la, mx, (prev.y + p.y) / 2 + 1.45, mz, C.GAMMAGE_COPPER, { rotY: alongYaw, rotZ: slope });
        }
        la.dispose();
      }
      // piers under the higher part of the deck (the "buttress")
      if (s % 4 === 2 && p.y - ground > 1.6) agg.box(1.2, p.y - ground, 0.9, px, ground, pz, C.AGGREGATE, { rotY: yaw });
      if (s < steps) {
        // copper tube arch across the deck, crowned by a light globe inside a tube ring
        const archR = w / 2 - 0.15;
        const arch = new THREE.TorusGeometry(archR, 0.09, 5, 16, Math.PI);
        metal.geometry(arch, px, p.y + 1.45, pz, C.GAMMAGE_COPPER, { rotY: acrossYaw });
        arch.dispose();
        const gy = p.y + 1.45 + archR + 0.45;
        const globe = new THREE.SphereGeometry(0.32, 10, 8);
        kit.s('glow').geometry(globe, px, gy, pz, C.SHADE_FABRIC, { channel: 'glow' });
        globe.dispose();
        const ring = new THREE.TorusGeometry(0.55, 0.05, 4, 14);
        metal.geometry(ring, px, gy, pz, C.GAMMAGE_COPPER, { rotY: acrossYaw });
        ring.dispose();
        for (const side of [-1, 1]) metal.cylinder(0.08, 0.08, 1.0, px + nx * side * archR, p.y + 0.95, pz + nz * side * archR, C.GAMMAGE_COPPER, { segments: 6 });
      }
      prev = p;
    }
  };
  // North ramp leaves the hall at its north rim, east ramp at its east rim
  ramp(hx, hz - R + 4.2, 0, -1);
  ramp(hx + R - 4.2, hz, 1, 0);

  // Dixie Gammage Hall (shares the OSM tag, so its generic extrusion is removed)
  const fps: Poly[] = [footprintHall, circlePoly(sx, sz, Rs, 28)];
  for (const b of S.buildings) {
    const p = offsetPoly(b.poly, lm.x, lm.z);
    const gb = groundRange(heightAt, p);
    polyBuilding(kit, p, gb.min - 0.1, b.h, {
      wall: 'stucco', wallColor: C.MU_PRECAST, floorH: 3.8, glazing: 'punched', winH: 1.8, winW: 1.4, bayW: 3.0,
      parapet: { surface: 'stucco', color: C.GAMMAGE_ROSE_DEEP, h: 0.6 }, seed: 41,
    });
    fps.push(p);
  }

  const group = kit.build('gammage');
  group.userData.columns = columns;
  return { id: lm.id, group, footprints: fps };
}

/** Fascia panel between two column heads: a rectangle span x h with a semicircular arch cut from its bottom edge. */
function archSpandrel(span: number, h: number, t: number): THREE.BufferGeometry {
  const r = span / 2 - 0.05;
  const s = new THREE.Shape();
  s.moveTo(-span / 2, 0);
  s.lineTo(-span / 2, h);
  s.lineTo(span / 2, h);
  s.lineTo(span / 2, 0);
  s.lineTo(r, 0);
  for (let i = 1; i < 12; i++) {
    const a = (i / 12) * Math.PI;
    s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.lineTo(-r, 0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.translate(0, 0, -t / 2);
  return g;
}
