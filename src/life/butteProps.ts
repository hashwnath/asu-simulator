/**
 * Real fixtures on Hayden Butte ("A" Mountain), placed from the OpenStreetMap features baked into
 * public/data/butte.json (scripts/fetch-butte-data.mjs): trail benches, waste baskets, the two
 * trailhead information boards, chain-link fences, the low stone walls, and the City of Tempe's
 * two steel water reservoirs on the south flank.
 *
 * The reservoirs are OSM building ways w30421696 and w30421702 (round, ~32 m and ~21 m across).
 * The campus building pass draws every OSM building as a windowed block, so this module wraps
 * each tank in a plain welded-steel shell with a shallow cone roof, a little larger than the
 * footprint, so the windows are hidden inside.
 *
 * Everything merges into one MeshBuilder group: 1 draw call (PBR channel) plus 1 for plain parts.
 */
import * as THREE from 'three';
import { MeshBuilder } from '../engine/meshBuilder';
import type { TerrainDetail } from '../world/terrainDetail';
import { pointInPolygon, rng, type Vec2 } from '../world/geom';

type Osm = TerrainDetail['osm'][number];

/** OSM building ways that are the Hayden Butte water reservoirs. */
export const BUTTE_TANKS: { id: string; height: number }[] = [
  { id: 'w30421696', height: 11 },
  { id: 'w30421702', height: 11 },
];

const COL = {
  tank: '#9C907F', // tan-painted welded steel (assumed colour; the tanks are painted to blend with the hill)
  tankRoof: '#8E8272',
  galv: '#8E9196', // galvanised fence posts and rails
  benchFrame: '#3B3431',
  benchSeat: '#6E5A48',
  bin: '#2F3330',
  board: '#5A4636',
  boardFace: '#C8B48E',
  wall: '#6F5E52',
  rock: '#4A3D35', // andesite with desert varnish
  rockLight: '#6A5747',
};

/** Lumpy boulder: an icosahedron pushed about by a fixed per-vertex noise (shared by every boulder). */
function boulderGeometry(seed: number, detail = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const r = rng(seed);
  const p = g.attributes.position as THREE.BufferAttribute;
  const bumps = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!bumps.has(key)) bumps.set(key, 0.72 + r() * 0.45);
    const k = bumps.get(key)!;
    p.setXYZ(i, p.getX(i) * k, Math.max(-0.35, p.getY(i)) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

function circleFit(poly: Vec2[]): { x: number; z: number; r: number } {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  x /= poly.length; z /= poly.length;
  let r = 0;
  for (const p of poly) r = Math.max(r, Math.hypot(p[0] - x, p[1] - z));
  return { x, z, r };
}

export function buildButteProps(osm: Osm[], tanks: { id: string; poly: Vec2[] }[], surf: (x: number, z: number) => number, onTrail: (x: number, z: number) => boolean = () => false, mobile = false): THREE.Group | null {
  const b = new MeshBuilder();
  const yaw = (x: number, z: number) => {
    // face downhill (benches look out over the view)
    const gx = surf(x + 2, z) - surf(x - 2, z), gz = surf(x, z + 2) - surf(x, z - 2);
    return Math.atan2(-gx, -gz);
  };

  for (const f of osm) {
    const t = f.tags;
    if (f.type === 'node') {
      const [x, z] = f.pts[0];
      const y = surf(x, z);
      if (t.amenity === 'bench') {
        const r = yaw(x, z);
        const c = Math.cos(r), s = Math.sin(r);
        const at = (u: number, w: number): [number, number] => [x + c * u + s * w, z - s * u + c * w];
        for (const u of [-0.75, 0.75]) {
          const [lx, lz] = at(u, 0);
          b.box(0.06, 0.45, 0.45, lx, y - 0.05, lz, COL.benchFrame, { rotY: r, pbr: 'metal' });
        }
        b.box(1.7, 0.06, 0.45, x, y + 0.4, z, COL.benchSeat, { rotY: r, pbr: 'metal' });
        const [bx, bz] = at(0, -0.22);
        b.box(1.7, 0.36, 0.05, bx, y + 0.48, bz, COL.benchSeat, { rotY: r, rotX: -0.18, pbr: 'metal' });
      } else if (t.amenity === 'waste_basket') {
        b.cylinder(0.26, 0.24, 0.85, x, y + 0.38, z, COL.bin, { segments: 10, pbr: 'metal' });
      } else if (t.tourism === 'information') {
        const r = yaw(x, z) + Math.PI;
        const c = Math.cos(r), s = Math.sin(r);
        for (const u of [-0.55, 0.55]) b.box(0.1, 1.5, 0.1, x + c * u, y - 0.1, z - s * u, COL.board);
        b.box(1.3, 0.9, 0.08, x, y + 0.95, z, COL.board, { rotY: r, rotX: -0.12 });
        b.box(1.18, 0.78, 0.02, x + Math.sin(r) * 0.05, y + 1.0, z + Math.cos(r) * 0.05, COL.boardFace, { rotY: r, rotX: -0.12 });
      }
      continue;
    }
    // ways
    if (t.barrier === 'fence' || t.barrier === 'wall') {
      const wall = t.barrier === 'wall';
      const hgt = wall ? Math.min(1.6, parseFloat(t.height ?? '1') || 1) : 1.8;
      for (let i = 1; i < f.pts.length; i++) {
        const [x0, z0] = f.pts[i - 1], [x1, z1] = f.pts[i];
        const len = Math.hypot(x1 - x0, z1 - z0);
        const n = Math.max(1, Math.ceil(len / (wall ? 1.5 : 3)));
        for (let k = 0; k < n; k++) {
          const ax = x0 + ((x1 - x0) * k) / n, az = z0 + ((z1 - z0) * k) / n;
          const bx = x0 + ((x1 - x0) * (k + 1)) / n, bz = z0 + ((z1 - z0) * (k + 1)) / n;
          const ya = surf(ax, az), yb = surf(bx, bz);
          if (wall) {
            const low = Math.min(ya, yb) - 0.3;
            b.segment({ x: ax, y: low, z: az }, { x: bx, y: low, z: bz }, 0.42, Math.max(ya, yb) + hgt - low, COL.wall, { pbr: 'rocky' });
          } else {
            b.box(0.06, hgt + 0.3, 0.06, ax, ya - 0.3, az, COL.galv, { pbr: 'metal' });
            for (const rh of [hgt - 0.05, 0.25]) b.segment({ x: ax, y: ya + rh, z: az }, { x: bx, y: yb + rh, z: bz }, 0.04, 0.04, COL.galv, { pbr: 'metal' });
          }
        }
        if (!wall) { const y = surf(x1, z1); b.box(0.06, hgt + 0.3, 0.06, x1, y - 0.3, z1, COL.galv, { pbr: 'metal' }); }
      }
    }
  }

  // Rock: OSM cliffs get a band of big blocks along the edge, bare-rock areas a field of boulders,
  // scree slopes a carpet of small stones. Textured with the shared "rocky" PBR set.
  // phones: 20-face boulders (not 80) and no scree carpet; the hike's own instanced pebbles cover it
  const det = mobile ? 0 : 1;
  const rocks = [boulderGeometry(11, det), boulderGeometry(23, det), boulderGeometry(37, det)];
  const r = rng(4242);
  const tone = new THREE.Color(), dark = new THREE.Color(COL.rock), light = new THREE.Color(COL.rockLight);
  const boulder = (x: number, z: number, w: number, h: number) => {
    if (onTrail(x, z) || onTrail(x + w, z) || onTrail(x - w, z) || onTrail(x, z + w) || onTrail(x, z - w)) return; // keep the tread clear
    tone.copy(dark).lerp(light, r() * 0.6);
    b.geometry(rocks[Math.floor(r() * 3)], x, surf(x, z) - h * 0.25, z, tone.getHex(),
      { rotY: r() * Math.PI * 2, rotX: (r() - 0.5) * 0.35, scale: [w * (0.8 + r() * 0.4), h, w * (0.8 + r() * 0.4)], pbr: 'rocky' });
  };
  for (const f of osm) {
    if (f.type !== 'way') continue;
    const n = f.tags.natural;
    if (n === 'cliff') {
      for (let i = 1; i < f.pts.length; i++) {
        const [x0, z0] = f.pts[i - 1], [x1, z1] = f.pts[i];
        const len = Math.hypot(x1 - x0, z1 - z0), nx = -(z1 - z0) / (len || 1), nz = (x1 - x0) / (len || 1);
        for (let t = r() * 2; t < len; t += 2.4 + r() * 1.8) {
          const off = (r() - 0.5) * 2.4;
          const x = x0 + ((x1 - x0) * t) / len + nx * off, z = z0 + ((z1 - z0) * t) / len + nz * off;
          const w = 0.7 + Math.pow(r(), 1.5) * 1.2;
          boulder(x, z, w, w * (0.55 + r() * 0.45));
        }
      }
    } else if ((n === 'bare_rock' || (n === 'scree' && !mobile)) && f.pts.length >= 3) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of f.pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
      const gap = n === 'scree' ? 3.2 : 4.6;
      for (let x = minX; x <= maxX; x += gap) for (let z = minZ; z <= maxZ; z += gap) {
        const px = x + (r() - 0.5) * gap, pz = z + (r() - 0.5) * gap;
        if (!pointInPolygon(px, pz, f.pts as Vec2[])) continue;
        const w = n === 'scree' ? 0.25 + r() * 0.3 : 0.45 + Math.pow(r(), 1.8) * 1.3;
        boulder(px, pz, w, w * (0.55 + r() * 0.4));
      }
    }
  }
  rocks.forEach((g) => g.dispose());

  for (const tk of tanks) {
    const spec = BUTTE_TANKS.find((s) => s.id === tk.id);
    if (!spec || tk.poly.length < 6) continue;
    const c = circleFit(tk.poly);
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const y = surf(c.x + Math.cos(a) * c.r, c.z + Math.sin(a) * c.r);
      lo = Math.min(lo, y); hi = Math.max(hi, y);
    }
    const r = c.r + 0.35;
    const base = lo - 0.6, top = hi + spec.height + 0.4; // tops clear the building block's roof
    const h = top - base;
    b.cylinder(r, r, h, c.x, base + h / 2, c.z, COL.tank, { segments: 40, open: true, pbr: 'metal' });
    // shallow cone roof, centre vent, and a top stiffener ring
    b.cylinder(0.9, r + 0.15, Math.max(1, r * 0.12), c.x, top + Math.max(1, r * 0.12) / 2, c.z, COL.tankRoof, { segments: 40, pbr: 'metal' });
    b.cylinder(0.6, 0.6, 0.8, c.x, top + Math.max(1, r * 0.12) + 0.3, c.z, COL.tankRoof, { segments: 10, pbr: 'metal' });
    b.cylinder(r + 0.12, r + 0.12, 0.25, c.x, top - 0.1, c.z, COL.tankRoof, { segments: 40, pbr: 'metal' });
    // welded seams: three thin bands
    for (let s = 1; s <= 3; s++) b.cylinder(r + 0.03, r + 0.03, 0.06, c.x, lo + (spec.height * s) / 4, c.z, COL.tankRoof, { segments: 40, open: true, pbr: 'metal' });
    // caged ladder on the downhill side
    const a = Math.atan2(c.z - (c.z + 1), 0) + yaw(c.x, c.z);
    const lx = c.x + Math.sin(a) * (r + 0.25), lz = c.z + Math.cos(a) * (r + 0.25);
    b.box(0.5, h - 0.4, 0.08, lx, base + 0.4, lz, COL.galv, { rotY: a, pbr: 'metal' });
  }

  if (b.isEmpty) return null;
  const g = b.build('hike:butteProps');
  g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}
