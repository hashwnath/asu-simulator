import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { glowMaterial, overlayMaterial, patch, solidMaterial } from '../engine/materials';
import { pbrAtlasMaterial, pbrLayer, type PbrKey } from '../engine/textures';
import { pointInPolygon, type Poly, type Vec2 } from './geom';
import { terrainGround } from './terrain';

export interface PathRecord { kind: string; name: string | null; width: number; pts: Vec2[] }
export interface AreaRecord { kind: 'lawn' | 'pitch' | 'plaza' | 'water' | 'palmwalk'; name?: string; poly: Poly }

interface SurfaceStyle { color: string; lift: number; pbr: PbrKey }
const PATH_STYLE: Record<string, SurfaceStyle> = {
  palmwalk: { color: PALETTE.PALM_WALK_PAVER, lift: 0.2, pbr: 'brickPavers' },
  pedestrian: { color: PALETTE.CONCRETE_WALK, lift: 0.16, pbr: 'pavers' },
  footway: { color: PALETTE.CONCRETE_WALK, lift: 0.13, pbr: 'concrete' },
  path: { color: PALETTE.DESERT_GRAVEL, lift: 0.13, pbr: 'granite' },
  cycleway: { color: PALETTE.CONCRETE_WALK, lift: 0.13, pbr: 'concrete' },
  service: { color: EXTENDED.ASPHALT, lift: 0.1, pbr: 'asphalt' },
  residential: { color: EXTENDED.ASPHALT, lift: 0.11, pbr: 'asphalt' },
  tertiary: { color: EXTENDED.ASPHALT, lift: 0.12, pbr: 'asphalt' },
  secondary: { color: EXTENDED.ASPHALT, lift: 0.12, pbr: 'asphalt' },
  primary: { color: EXTENDED.ASPHALT, lift: 0.12, pbr: 'asphalt' },
};
const AREA_STYLE: Record<string, SurfaceStyle> = {
  lawn: { color: PALETTE.CAMPUS_LAWN, lift: 0.07, pbr: 'grass' },
  pitch: { color: PALETTE.CAMPUS_LAWN, lift: 0.07, pbr: 'grass' },
  plaza: { color: PALETTE.CONCRETE_WALK, lift: 0.09, pbr: 'pavers' },
  palmwalk: { color: PALETTE.PALM_WALK_PAVER, lift: 0.19, pbr: 'brickPavers' },
  water: { color: EXTENDED.WATER, lift: 0.05, pbr: 'concrete' },
};
/** Width (m) of the ragged grass-to-granite margin around lawns and pitches. */
export const LAWN_FEATHER = 1.6;

/** Densify a polyline so ribbons follow the terrain. */
function densify(pts: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A ground vertex: x, y, z, colour, layer A, layer B, mix A->B (0..1). */
type GV = [number, number, number, THREE.Color, number, number, number];

/** Upward-facing triangle soup with per-vertex colour and aPbr (layer A, layer B, mix, 0). */
class GroundWriter {
  pos: number[] = []; col: number[] = []; pbr: number[] = [];
  vert(x: number, y: number, z: number, c: THREE.Color, a: number, b: number, mix: number): void {
    this.pos.push(x, y, z); this.col.push(c.r, c.g, c.b); this.pbr.push(a, b, Math.round(mix * 255), 0);
  }
  /** One triangle; vertices are [x, y, z, colour, layerA, layerB, mix]. Winding is made upward. */
  tri(v: GV[]): void {
    const [a, b, c] = v;
    const yComp = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    for (const p of yComp > 0 ? [a, b, c] : [a, c, b]) this.vert(p[0], p[1], p[2], p[3], p[4], p[5], p[6]);
  }
  get triangleCount(): number { return this.pos.length / 9; }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const n = this.pos.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aPbr', new THREE.BufferAttribute(Uint8Array.from(this.pbr), 4));
    g.computeBoundingSphere();
    return g;
  }
}

/** Outward offsets of a polygon's vertices (mitred, clamped), by probing which side is inside. */
export function outwardOffsets(poly: Poly, width: number): Vec2[] {
  const n = poly.length;
  const en: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % n];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    let nx = (bz - az) / len, nz = -(bx - ax) / len;
    const e = Math.min(0.05, len * 0.1);
    if (pointInPolygon((ax + bx) / 2 + nx * e, (az + bz) / 2 + nz * e, poly)) { nx = -nx; nz = -nz; }
    en.push([nx, nz]);
  }
  return poly.map((_, i) => {
    const a = en[(i + n - 1) % n], b = en[i];
    let mx = a[0] + b[0], mz = a[1] + b[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-4) { mx = b[0]; mz = b[1]; } else { mx /= ml; mz /= ml; }
    const k = Math.min(2, 1 / Math.max(0.5, mx * b[0] + mz * b[1]));
    return [mx * width * k, mz * width * k];
  });
}

/** Lane-marking stripe along an offset of a polyline: solid (dash = 0) or dashed, trimmed at both ends. */
function stripe(out: number[], col: number[], pts: Vec2[], offset: number, width: number, dash: number, gap: number, trim: number, c: THREE.Color, y: (x: number, z: number) => number): void {
  // offset polyline (mitred normals)
  const off: Vec2[] = pts.map((p, i) => {
    const [px, pz] = pts[Math.max(0, i - 1)], [nx, nz] = pts[Math.min(pts.length - 1, i + 1)];
    const dx = nx - px, dz = nz - pz, l = Math.hypot(dx, dz) || 1;
    return [p[0] - (dz / l) * offset, p[1] + (dx / l) * offset];
  });
  const cum = [0];
  for (let i = 1; i < off.length; i++) cum.push(cum[i - 1] + Math.hypot(off[i][0] - off[i - 1][0], off[i][1] - off[i - 1][1]));
  const total = cum[cum.length - 1];
  if (total < trim * 2 + 4) return;
  const at = (d: number): Vec2 => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const t = (d - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
    return [off[i - 1][0] + (off[i][0] - off[i - 1][0]) * t, off[i - 1][1] + (off[i][1] - off[i - 1][1]) * t];
  };
  const pieces: [number, number][] = [];
  if (dash <= 0) pieces.push([trim, total - trim]);
  else for (let d0 = trim; d0 < total - trim; d0 += dash + gap) pieces.push([d0, Math.min(d0 + dash, total - trim)]);
  for (const [d0, d1] of pieces) {
    // split long pieces at polyline vertices so stripes hug the curve and the terrain
    const cuts = [d0, ...cum.filter((d) => d > d0 && d < d1), d1];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const a = at(cuts[k]), b = at(cuts[k + 1]);
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
      if (l < 0.05) continue;
      const hx = (-dz / l) * width / 2, hz = (dx / l) * width / 2;
      const q: Vec2[] = [[a[0] + hx, a[1] + hz], [b[0] + hx, b[1] + hz], [b[0] - hx, b[1] - hz], [a[0] - hx, a[1] - hz]];
      const tri = (i0: number, i1: number, i2: number) => {
        const A = q[i0], B = q[i1], C = q[i2];
        const yComp = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]);
        for (const p of yComp > 0 ? [A, B, C] : [A, C, B]) { out.push(p[0], y(p[0], p[1]), p[1]); col.push(c.r, c.g, c.b); }
      };
      tri(0, 1, 2); tri(0, 2, 3);
    }
  }
}

const WHITE = new THREE.Color('#e9e6de');
const YELLOW = new THREE.Color('#d9a62e');

/** Lane markings from road centrelines: double / dashed yellow centre lines, dashed lane lines, edge lines. */
export function buildLaneMarkings(paths: PathRecord[], heightAt: (x: number, z: number) => number): THREE.Mesh {
  const pos: number[] = [], col: number[] = [];
  for (const p of paths) {
    if (!['primary', 'secondary', 'tertiary', 'residential'].includes(p.kind) || p.pts.length < 2) continue;
    const lift = PATH_STYLE[p.kind].lift + 0.02;
    const y = (x: number, z: number) => heightAt(x, z) + lift;
    const pts = densify(p.pts, 12);
    const hw = p.width / 2;
    const trim = 9; // keep intersections clear
    if (p.kind === 'residential') {
      stripe(pos, col, pts, 0, 0.11, 3, 9, trim, YELLOW, y);
      continue;
    }
    stripe(pos, col, pts, 0.14, 0.11, 0, 0, trim, YELLOW, y);
    stripe(pos, col, pts, -0.14, 0.11, 0, 0, trim, YELLOW, y);
    stripe(pos, col, pts, hw - 0.45, 0.13, 0, 0, trim, WHITE, y);
    stripe(pos, col, pts, -(hw - 0.45), 0.13, 0, 0, trim, WHITE, y);
    if (p.kind !== 'tertiary') {
      const lane = (hw - 0.45) / 2;
      stripe(pos, col, pts, lane, 0.11, 3, 9, trim, WHITE, y);
      stripe(pos, col, pts, -lane, 0.11, 3, 9, trim, WHITE, y);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, laneMaterial());
  mesh.name = 'paths:markings';
  mesh.receiveShadow = true;
  return mesh;
}

let laneMat: THREE.MeshStandardMaterial | null = null;
/** Road paint: slightly glossy, worn by world-space noise toward the asphalt colour. */
function laneMaterial(): THREE.MeshStandardMaterial {
  if (laneMat) return laneMat;
  laneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, envMapIntensity: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  patch(laneMat, {
    key: 'asu-lane-paint',
    diffuse: /* glsl */ `
    {
      float wear = smoothstep(0.45, 0.85, asuFbm(vWPos.xz * 1.7)) * 0.55 + asuNoise(vWPos.xz * 9.0) * 0.15;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.19, 0.18), wear * uDetail);
    }`,
  });
  return laneMat;
}

let groundMat: THREE.MeshStandardMaterial | null = null;
/** Paths, plazas, lawns: one PBR atlas draw call, pushed toward the camera in depth over the terrain. */
export function groundOverlayMaterial(): THREE.MeshStandardMaterial {
  if (groundMat) return groundMat;
  groundMat = pbrAtlasMaterial({ key: 'ground-overlay' });
  groundMat.polygonOffset = true;
  groundMat.polygonOffsetFactor = -2;
  groundMat.polygonOffsetUnits = -4;
  return groundMat;
}

export function buildPaths(paths: PathRecord[], areas: AreaRecord[], heightAt: (x: number, z: number) => number): THREE.Group {
  const ground = new GroundWriter();
  const water = new GroundWriter();
  const c = new THREE.Color(), edgeC = new THREE.Color();
  const granite = pbrLayer('granite');

  // Areas first (they sit below paths)
  areas.forEach((a, ai) => {
    const st = AREA_STYLE[a.kind] ?? AREA_STYLE.plaza;
    const w = a.kind === 'water' ? water : ground;
    const layer = pbrLayer(st.pbr);
    c.set(st.color);
    const contour = a.poly.map(([x, z]) => new THREE.Vector2(x, z));
    for (const [i0, i1, i2] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      w.tri([a.poly[i0], a.poly[i1], a.poly[i2]].map(([x, z]): GV => [x, heightAt(x, z) + st.lift, z, c, layer, layer, 0]));
    }
    if (a.kind === 'lawn' || a.kind === 'pitch') {
      // ragged margin: grass fading to decomposed granite (drawn just under neighbouring lawns and paths)
      const off = outwardOffsets(a.poly, LAWN_FEATHER);
      const n = a.poly.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [px, pz] = a.poly[i], [qx, qz] = a.poly[j];
        const ox = px + off[i][0], oz = pz + off[i][1], rx = qx + off[j][0], rz = qz + off[j][1];
        terrainGround(heightAt, ox, oz, edgeC);
        const eoC = edgeC.clone();
        terrainGround(heightAt, rx, rz, edgeC);
        const lift = st.lift - 0.012 - (ai % 5) * 0.002; // neighbouring margins never share a depth
        const P0: GV = [px, heightAt(px, pz) + lift, pz, c, layer, granite, 0];
        const P1: GV = [qx, heightAt(qx, qz) + lift, qz, c, layer, granite, 0];
        const O0: GV = [ox, heightAt(ox, oz) + lift, oz, eoC, layer, granite, 1];
        const O1: GV = [rx, heightAt(rx, rz) + lift, rz, edgeC.clone(), layer, granite, 1];
        ground.tri([P0, P1, O1]);
        ground.tri([P0, O1, O0]);
      }
    }
  });

  // Ribbons
  for (const p of paths) {
    if (p.pts.length < 2) continue;
    const st = PATH_STYLE[p.kind] ?? PATH_STYLE.footway;
    const layer = pbrLayer(st.pbr);
    c.set(st.color);
    const pts = densify(p.pts, 12);
    const hw = p.width / 2;
    let prevL: [number, number, number] | null = null, prevR: [number, number, number] | null = null;
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i];
      const [px, pz] = pts[Math.max(0, i - 1)], [nx, nz] = pts[Math.min(pts.length - 1, i + 1)];
      let dx = nx - px, dz = nz - pz;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const ox = -dz * hw, oz = dx * hw;
      const L: [number, number, number] = [x + ox, heightAt(x + ox, z + oz) + st.lift, z + oz];
      const R: [number, number, number] = [x - ox, heightAt(x - ox, z - oz) + st.lift, z - oz];
      if (prevL && prevR) {
        const v = (q: [number, number, number]): GV => [q[0], q[1], q[2], c, layer, layer, 0];
        ground.tri([v(prevL), v(prevR), v(R)]);
        ground.tri([v(prevL), v(R), v(L)]);
      }
      prevL = L; prevR = R;
    }
  }

  const group = new THREE.Group();
  group.name = 'paths';
  const mesh = new THREE.Mesh(ground.geometry(), groundOverlayMaterial());
  mesh.name = 'paths';
  mesh.receiveShadow = true;
  group.add(mesh);
  if (water.triangleCount) {
    const wm = new THREE.Mesh(water.geometry(), overlayMaterial);
    wm.name = 'paths:water';
    wm.receiveShadow = true;
    group.add(wm);
  }
  group.add(buildLaneMarkings(paths, heightAt));
  group.add(buildStreetlamps(paths, heightAt));
  return group;
}

function colorGeometry(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const cc = new THREE.Color(color);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = cc.r; a[i * 3 + 1] = cc.g; a[i * 3 + 2] = cc.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

/** Instanced campus streetlamps along pedestrian malls and Palm Walk: 2 draw calls. */
export function buildStreetlamps(paths: PathRecord[], heightAt: (x: number, z: number) => number, maxLamps = 420): THREE.Group {
  const spots: { x: number; z: number }[] = [];
  for (const p of paths) {
    if (!['pedestrian', 'palmwalk'].includes(p.kind)) continue;
    const pts = densify(p.pts, 30);
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const off = p.width / 2 + 0.8;
      spots.push({ x: ax + (-(bz - az) / len) * off, z: az + ((bx - ax) / len) * off });
    }
  }
  const n = Math.min(maxLamps, spots.length);
  const post = colorGeometry(new THREE.CylinderGeometry(0.07, 0.11, 4.2, 6).translate(0, 2.1, 0), PALETTE.ARCADE_SHADOW);
  const head = colorGeometry(new THREE.SphereGeometry(0.32, 8, 6).translate(0, 4.35, 0), EXTENDED.LAMP_GLOW);
  const posts = new THREE.InstancedMesh(post, solidMaterial, n);
  const heads = new THREE.InstancedMesh(head, glowMaterial, n);
  posts.name = 'lamps:posts';
  heads.name = 'lamps:heads';
  const m = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const s = spots[Math.floor((i * spots.length) / n)];
    m.makeTranslation(s.x, heightAt(s.x, s.z), s.z);
    posts.setMatrixAt(i, m);
    heads.setMatrixAt(i, m);
  }
  posts.castShadow = true;
  const g = new THREE.Group();
  g.add(posts, heads);
  return g;
}
