import * as THREE from 'three';
import { LANDMARK_SHAPES, LM_COLORS as C } from '../../config/landmarks';
import { circlePoly, type Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, polyBuilding, ringGeometry, type LandmarkBuild, type LandmarkContext } from './common';

/** 50 columns ring the auditorium (NRHP nomination, SAH Archipedia, Wikipedia). */
export const GAMMAGE_COLUMNS = 50;

/**
 * Colours sampled from 2021-2023 daylight photos on Wikimedia Commons: the desert-rose marblecrete is a dusty
 * salmon, the stage drum red-brown brick, the fly tower a warmer salmon, the ramp tubes weathered copper.
 */
const G = {
  ROSE: '#D9A38C',
  ROSE_SHADE: '#C68C77',
  COLUMN: '#E2B09C',
  FIN: '#E4B5A1',
  DOME: '#DDB896',
  PODIUM: '#C9A48F',
  RAMP: '#BBA69D', // exposed aggregate of the ramp bridges, pinkish grey
  BRICK: '#9A4D37',
  FLY: '#D8927A',
  COPPER: '#A0603A',
  BRONZE: '#7B5B3C',
  LOGGIA: '#5B3A31',
  GLOBE: '#F4EEE2',
} as const;

/**
 * Proportions read off head-on photos of one colonnade bay and the overhead, scaled so 50 columns ring the
 * drum: bay span about 5.15 m, glazed ground floor to 5.4 m, a solid balcony band to 7.4 m, a dark recessed
 * loggia, arches springing at 10 m and cresting near 12.4 m, a plain frieze to the roof edge at 15.6 m (the
 * quoted 55 ft), a very low dome, and the fly tower at 80 ft (24.4 m).
 */
const P = {
  colR: 41, // column centre line (outer footprint about 83 m across)
  glassR: 37.8,
  balconyR: 39.3,
  loggiaR: 35.6,
  plinth: 0.6,
  glassTop: 5.4,
  balconyTop: 7.4,
  spring: 10.0,
  roofEdge: 15.6,
  domeRise: 3.0,
  flyTop: 24.4,
  colRadius: 0.27,
} as const;

/** Bay index (k + 0.5) whose centre line each ramp follows, so the deck passes between two columns. */
const RAMP_BAYS = [-15, 2] as const;

/**
 * ASU Gammage (Frank Lloyd Wright, completed 1964).
 * Sources: https://en.wikipedia.org/wiki/ASU_Gammage (300 x 250 x 80 ft; two 200 ft ramps), the NRHP
 * nomination (50 cast-in-place columns rising 55 ft; desert-rose marblecrete; brick), https://sah-archipedia.org/node/7906
 * (copper-coated tube arches holding light globes ringed by tube circles on the ramps), and Commons photos from
 * the SE, the NE and of one bay (arches lined with stepped fins that part at the crown like a curtain).
 * The hall and stage circles are fitted to the OpenStreetMap outline; the ramps run NNW and ESE as on the overhead.
 */
export function buildGammage({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.gammage;
  const kit = new LandmarkKit();
  const rose = kit.s('stucco'), agg = kit.s('aggregate'), brick = kit.s('brick'), metal = kit.s('metal'), plain = kit.s('plain');
  const glow = kit.s('glow');
  const hx = lm.x + S.hall.x, hz = lm.z + S.hall.z;
  const sx = lm.x + S.stage.x, sz = lm.z + S.stage.z, Rs = S.stage.r;
  const g = groundRange(heightAt, circlePoly(hx, hz, P.colR + 4, 20));
  const base = g.min - 0.1;
  const y = (h: number) => base + h;
  const inStage = (x: number, z: number, pad = 0) => Math.hypot(x - sx, z - sz) < Rs + pad;
  const TAU = Math.PI * 2;
  const tangentYaw = (a: number) => -a + Math.PI / 2; // local x along the ring, local z outward

  // ---- Podium: exposed-aggregate terrace, broad entry steps on the south, paved plaza ring ----
  agg.geometry(ringGeometry(0, P.colR + 2.6, P.plinth, 72), hx, base, hz, G.PODIUM);
  kit.s('pavers').geometry(ringGeometry(P.colR + 2.6, P.colR + 13, 0.16, 72), hx, base, hz, C.CONCRETE_PAVING);
  for (let k = 0; k < 3; k++) {
    agg.box(28 + k * 1.4, P.plinth - k * 0.2, 0.45, hx, base, hz + P.colR + 2.6 + 0.45 * (k + 0.5), G.PODIUM);
  }
  // low curved brick planter wall to the south-east (SE photo)
  {
    const r = P.colR + 9, a0 = 0.35, a1 = 1.15, n = 18;
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * (i + 0.5)) / n;
      brick.box((r * (a1 - a0)) / n + 0.05, 1.2, 0.5, hx + Math.cos(a) * r, base, hz + Math.sin(a) * r, G.BRICK, { rotY: tangentYaw(a) });
    }
  }

  // ---- Glazed ground floor: bronze-framed glass set back behind the columns, rose piers ----
  const glass = new THREE.CylinderGeometry(P.glassR, P.glassR, P.glassTop - P.plinth, 96, 1, true);
  // one curved pane reads as a single window to the glass shader; this seed lights the lobby at night like the real one
  kit.glassGeom(glass, hx, y(P.plinth + (P.glassTop - P.plinth) / 2), hz, 0.4140625);
  glass.dispose();
  const mullions = Math.round((TAU * P.glassR) / 1.7);
  for (let i = 0; i < mullions; i++) {
    const a = (i / mullions) * TAU;
    const x = hx + Math.cos(a) * (P.glassR + 0.06), z = hz + Math.sin(a) * (P.glassR + 0.06);
    if (inStage(x, z, -1)) continue;
    plain.box(0.09, P.glassTop - P.plinth, 0.12, x, y(P.plinth), z, G.BRONZE, { rotY: tangentYaw(a) });
    if (i % 2 === 0) plain.box(3.4, 0.08, 0.12, x, y(2.9), z, G.BRONZE, { rotY: tangentYaw(a) }); // transom line
  }
  for (let i = 0; i < GAMMAGE_COLUMNS; i++) {
    const a = (i / GAMMAGE_COLUMNS) * TAU;
    const x = hx + Math.cos(a) * (P.glassR + 0.25), z = hz + Math.sin(a) * (P.glassR + 0.25);
    if (inStage(x, z)) continue;
    rose.box(0.6, P.glassTop - P.plinth, 0.5, x, y(P.plinth), z, G.ROSE, { rotY: tangentYaw(a) });
  }
  // ---- Balcony band (solid parapet of the grand tier), dark recessed loggia above it, loggia ceiling ----
  rose.geometry(ringGeometry(P.glassR - 0.4, P.balconyR, P.balconyTop - P.glassTop, 96), hx, y(P.glassTop), hz, G.ROSE);
  rose.geometry(ringGeometry(P.balconyR - 0.15, P.balconyR + 0.14, 0.2, 96), hx, y(P.balconyTop - 0.08), hz, G.FIN); // coping lip
  plain.cylinder(P.loggiaR, P.loggiaR, P.roofEdge - P.balconyTop, hx, y(P.balconyTop + (P.roofEdge - P.balconyTop) / 2), hz, G.LOGGIA, { segments: 72, open: true });
  plain.geometry(ringGeometry(P.loggiaR - 0.2, P.loggiaR + 0.1, 0.9, 72), hx, y(P.balconyTop), hz, G.LOGGIA);
  rose.geometry(ringGeometry(P.loggiaR - 0.3, P.colR + 0.3, 0.35, 96), hx, y(P.spring + 2.3), hz, G.ROSE_SHADE); // loggia ceiling

  // ---- Colonnade: 50 slender round columns; each bay an arch lined with stepped fins that part at the crown ----
  const span = (TAU * P.colR) / GAMMAGE_COLUMNS;
  const archR = span / 2 - P.colRadius * 0.6;
  const fasciaH = P.roofEdge - P.spring;
  const spandrel = archSpandrel(span + 0.04, fasciaH, 0.7, archR);
  const fins = [0, 1, 2].map((k) => finGeometry(archR - 0.02 - k * 0.34, 0.4, 0.34, 0.04 + k * 0.05, 1.4 - k * 0.07));
  let columns = 0;
  for (let i = 0; i < GAMMAGE_COLUMNS; i++) {
    const a = (i / GAMMAGE_COLUMNS) * TAU;
    const cx = hx + Math.cos(a) * P.colR, cz = hz + Math.sin(a) * P.colR;
    columns++; // the few on the stage side are engaged in the brick drum, so only their tops show
    if (!inStage(cx, cz, 0.6)) {
      rose.cylinder(P.colRadius, P.colRadius * 1.1, P.spring - P.plinth, cx, y(P.plinth + (P.spring - P.plinth) / 2), cz, G.COLUMN, { segments: 10 });
      rose.cylinder(P.colRadius * 1.6, P.colRadius * 1.7, 0.3, cx, y(P.plinth + 0.15), cz, G.ROSE_SHADE, { segments: 10 });
    }
    const am = ((i + 0.5) / GAMMAGE_COLUMNS) * TAU;
    const mx = hx + Math.cos(am) * P.colR, mz = hz + Math.sin(am) * P.colR;
    if (inStage(mx, mz, 1.2)) continue;
    const rotY = tangentYaw(am);
    rose.geometry(spandrel, mx, y(P.spring), mz, G.ROSE, { rotY });
    for (let k = 0; k < fins.length; k++) {
      const inset = 0.12 + k * 0.3; // each fin smaller and set deeper into the arch
      const fx = mx - Math.cos(am) * inset, fz = mz - Math.sin(am) * inset;
      rose.geometry(fins[k], fx, y(P.spring), fz, G.FIN, { rotY });
      rose.geometry(fins[k], fx, y(P.spring), fz, G.FIN, { rotY: rotY + Math.PI });
    }
    // shallow reveal in the frieze over each column
    const rx = hx + Math.cos(a) * (P.colR + 0.37), rz = hz + Math.sin(a) * (P.colR + 0.37);
    if (!inStage(rx, rz, 1.2)) rose.box(0.12, fasciaH - 2.9, 0.05, rx, y(P.spring + 2.85), rz, G.ROSE_SHADE, { rotY: tangentYaw(a) });
  }
  spandrel.dispose();
  fins.forEach((f) => f.dispose());
  // roof edge: thin projecting lip, then the very low plain dome set back from the edge
  rose.geometry(ringGeometry(P.colR - 1.5, P.colR + 0.55, 0.3, 96), hx, y(P.roofEdge), hz, G.FIN);
  const domeR = P.colR - 3, rise = P.domeRise;
  const sphereR = (domeR * domeR + rise * rise) / (2 * rise);
  const dome = new THREE.SphereGeometry(sphereR, 72, 6, 0, TAU, 0, Math.asin(domeR / sphereR));
  rose.geometry(dome, hx, y(P.roofEdge + 0.3 + rise - sphereR), hz, G.DOME);
  dome.dispose();

  // ---- Stage house: red-brick drum on a salmon base with a scalloped porthole band, stepped fly tower ----
  const drumTop = P.roofEdge + 0.6;
  rose.cylinder(Rs + 0.15, Rs + 0.25, 3.6, sx, y(1.8), sz, G.ROSE, { segments: 64 });
  brick.cylinder(Rs, Rs, drumTop - 3.6, sx, y(3.6 + (drumTop - 3.6) / 2), sz, G.BRICK, { segments: 64 });
  rose.geometry(ringGeometry(Rs - 0.3, Rs + 0.25, 0.4, 64), sx, y(drumTop), sz, G.ROSE); // coping
  {
    // band of round windows about a third of the way up, each cupped by a salmon scallop, a salmon line above
    const n = 84, ry = 6.6;
    const porthole = new THREE.CylinderGeometry(0.5, 0.5, 0.08, 12);
    const scallop = new THREE.TorusGeometry(0.66, 0.13, 4, 10, Math.PI).rotateX(Math.PI);
    rose.geometry(ringGeometry(Rs - 0.1, Rs + 0.3, 0.22, 64), sx, y(3.6), sz, G.ROSE);
    rose.geometry(ringGeometry(Rs - 0.1, Rs + 0.32, 0.25, 64), sx, y(ry + 0.62), sz, G.ROSE);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const px = sx + Math.cos(a) * (Rs + 0.05), pz = sz + Math.sin(a) * (Rs + 0.05);
      if (Math.hypot(px - hx, pz - hz) < P.colR + 1.5) continue;
      kit.glassGeom(porthole, px, y(ry), pz, 0.6, { rotZ: Math.PI / 2, rotY: -a });
      rose.geometry(scallop, px + Math.cos(a) * 0.1, y(ry), pz + Math.sin(a) * 0.1, G.ROSE, { rotY: tangentYaw(a) });
    }
    porthole.dispose(); scallop.dispose();
  }
  // fly tower over the stage, long side across the stage axis
  const ud = Math.hypot(sx - hx, sz - hz), ux = (sx - hx) / ud, uz = (sz - hz) / ud;
  const fcx = hx + ux * 30, fcz = hz + uz * 30;
  const flyYaw = Math.atan2(-uz, ux) + Math.PI / 2;
  rose.box(32, P.flyTop - 2.6 - P.plinth, 19, fcx, y(P.plinth), fcz, G.FLY, { rotY: flyYaw });
  rose.box(32.6, 0.35, 19.6, fcx, y(P.flyTop - 2.9), fcz, G.ROSE, { rotY: flyYaw });
  rose.box(25, 2.6, 13.5, fcx, y(P.flyTop - 2.6), fcz, G.FLY, { rotY: flyYaw });
  rose.box(25.5, 0.3, 14, fcx, y(P.flyTop - 0.1), fcz, G.ROSE, { rotY: flyYaw });
  const pyr = new THREE.ConeGeometry(4.2, 1.8, 4, 1);
  rose.geometry(pyr, fcx, y(P.flyTop + 0.2 + 0.9), fcz, G.FLY, { rotY: flyYaw + Math.PI / 4 });
  pyr.dispose();

  // ---- Two 200 ft ramps (NNW and ESE): arched slab on copper piers, parapet hoops with globe lamps ----
  const rampStart = y(P.balconyTop - 0.2);
  const ramp = (bay: number): Poly => {
    const ang = ((bay + 0.5) / GAMMAGE_COLUMNS) * TAU;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    const L = 61, w = 4.4, slab = 0.85, wall = 1.05;
    const ax = hx + dx * (P.glassR - 0.5), az = hz + dz * (P.glassR - 0.5);
    const nx = -dz, nz = dx;
    const along = Math.atan2(-dz, dx);
    const steps = 24;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = ax + dx * L * t, pz = az + dz * L * t;
      // level landing through the colonnade, then a long convex descent to the parking
      const e = t < 0.1 ? 0 : (t - 0.1) / 0.9;
      pts.push(new THREE.Vector3(px, THREE.MathUtils.lerp(rampStart, heightAt(px, pz) + 0.12, Math.pow(e, 1.6)), pz));
    }
    for (let s = 1; s <= steps; s++) {
      const p0 = pts[s - 1], p1 = pts[s];
      agg.segment(p0.clone().setY(p0.y - slab), p1.clone().setY(p1.y - slab), w, slab, G.RAMP);
      for (const side of [-1, 1]) {
        agg.segment(p0, p1, 0.3, wall, G.RAMP, { offsetX: side * (w / 2 - 0.15) });
        agg.segment(p0.clone().setY(p0.y + wall), p1.clone().setY(p1.y + wall), 0.42, 0.08, G.RAMP, { offsetX: side * (w / 2 - 0.15) });
      }
    }
    // paired round copper piers under the high part of the deck
    for (let s = 4; s < steps - 2; s += 3) {
      const p = pts[s], gr = heightAt(p.x, p.z);
      const h = p.y - slab - gr;
      if (h < 1.8) continue;
      for (const side of [-1, 1]) metal.cylinder(0.32, 0.32, h, p.x + nx * side * (w / 2 - 0.6), gr + h / 2, p.z + nz * side * (w / 2 - 0.6), G.COPPER, { segments: 10 });
    }
    // copper tube hoops standing on both parapets; every other one carries a white globe in a tube ring
    // tall stilted arches (two legs and a round head) that overlap their neighbours, a globe hung in each head
    const hoopR = 0.68, leg = 1.7, pitch = 1.15;
    const hoop = new THREE.TorusGeometry(hoopR, 0.06, 4, 12, Math.PI);
    const ring = new THREE.TorusGeometry(0.36, 0.035, 4, 12);
    const globe = new THREE.SphereGeometry(0.27, 10, 8);
    const count = Math.floor((L * 0.95 - 5) / pitch);
    for (let k = 0; k < count; k++) {
      const fi = ((k * pitch + 5) / L) * steps, i0 = Math.min(steps - 1, Math.floor(fi));
      const p = pts[i0].clone().lerp(pts[i0 + 1], fi - i0);
      for (const side of [-1, 1]) {
        const x = p.x + nx * side * (w / 2 - 0.15), z = p.z + nz * side * (w / 2 - 0.15);
        const top = p.y + wall + 0.08;
        metal.geometry(hoop, x, top + leg, z, G.COPPER, { rotY: along });
        for (const e of [-1, 1]) metal.cylinder(0.06, 0.06, leg, x + Math.cos(along) * hoopR * e, top + leg / 2, z - Math.sin(along) * hoopR * e, G.COPPER, { segments: 5 });
        const gx = x - Math.cos(along) * hoopR * 0.45, gz = z + Math.sin(along) * hoopR * 0.45, gy = top + leg + 0.05;
        metal.geometry(ring, gx, gy, gz, G.COPPER, { rotY: along });
        glow.geometry(globe, gx, gy, gz, G.GLOBE, { channel: 'glow' });
      }
    }
    hoop.dispose(); ring.dispose(); globe.dispose();
    // collision only where the deck comes down near walking height
    const q0 = pts[Math.round(steps * 0.7)], q1 = pts[steps];
    return [[q0.x - nx * w / 2, q0.z - nz * w / 2], [q1.x - nx * w / 2, q1.z - nz * w / 2], [q1.x + nx * w / 2, q1.z + nz * w / 2], [q0.x + nx * w / 2, q0.z + nz * w / 2]];
  };
  const rampFps = RAMP_BAYS.map(ramp);

  // crescent lamp posts along the walk leaving the stage side to the north-east (photo 04): a copper post
  // topped by an open copper ring with a white globe inside it
  {
    const arc = new THREE.TorusGeometry(0.85, 0.06, 4, 16, Math.PI * 1.55);
    const lamp = new THREE.SphereGeometry(0.33, 10, 8);
    const px = -uz, pz = ux; // across the walk
    const yaw = Math.atan2(-pz, px);
    for (let k = 0; k < 4; k++) {
      const d = Rs + ud + 6 + k * 14, side = k % 2 ? 1 : -1;
      const lx = hx + ux * d + px * 4 * side, lz = hz + uz * d + pz * 4 * side;
      const gy = heightAt(lx, lz);
      metal.cylinder(0.07, 0.09, 3.0, lx, gy + 1.5, lz, G.COPPER, { segments: 6 });
      metal.geometry(arc, lx, gy + 3.0 + 0.85, lz, G.COPPER, { rotY: yaw, rotZ: -Math.PI / 2 + Math.PI * 0.225 });
      glow.geometry(lamp, lx, gy + 3.0 + 0.85, lz, G.GLOBE, { channel: 'glow' });
    }
    arc.dispose(); lamp.dispose();
  }

  // Dixie Gammage Hall (shares the OSM tag, so its generic extrusion is removed)
  const fps: Poly[] = [circlePoly(hx, hz, P.glassR + 0.3, 40), circlePoly(sx, sz, Rs + 0.2, 28), ...rampFps];
  for (const b of S.buildings) {
    const p = offsetPoly(b.poly, lm.x, lm.z);
    const gb = groundRange(heightAt, p);
    polyBuilding(kit, p, gb.min - 0.1, b.h, {
      wall: 'stucco', wallColor: C.MU_PRECAST, floorH: 3.8, glazing: 'punched', winH: 1.8, winW: 1.4, bayW: 3.0,
      parapet: { surface: 'stucco', color: G.ROSE_SHADE, h: 0.6 }, seed: 41,
    });
    fps.push(p);
  }

  const group = kit.build('gammage');
  group.userData.columns = columns;
  return { id: lm.id, group, footprints: fps };
}

/** Frieze panel for one bay: span x h with a semicircular arch of radius r cut from its bottom, depth t along z. */
function archSpandrel(span: number, h: number, t: number, r: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-span / 2, 0);
  s.lineTo(-span / 2, h);
  s.lineTo(span / 2, h);
  s.lineTo(span / 2, 0);
  s.lineTo(r, 0);
  for (let i = 1; i < 14; i++) {
    const a = (i / 14) * Math.PI;
    s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.lineTo(-r, 0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -t / 2);
  return g;
}

/**
 * One stepped fin: an arc band in the bay plane (outer radius r, width w, depth d along z) from angle a0 above
 * the springing on the +x side up to a1, short of the crown. The caller mirrors it with a half turn about Y.
 */
function finGeometry(r: number, w: number, d: number, a0: number, a1: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r); else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  for (let i = n; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / n;
    s.lineTo(Math.cos(a) * (r - w), Math.sin(a) * (r - w));
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -d / 2);
  return g;
}
