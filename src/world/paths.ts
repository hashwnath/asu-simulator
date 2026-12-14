import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../config/styleGuide';
import { glowMaterial, overlayMaterial, solidMaterial } from '../engine/materials';
import type { Poly, Vec2 } from './geom';

export interface PathRecord { kind: string; name: string | null; width: number; pts: Vec2[] }
export interface AreaRecord { kind: 'lawn' | 'pitch' | 'plaza' | 'water' | 'palmwalk'; name?: string; poly: Poly }

const PATH_STYLE: Record<string, { color: string; lift: number }> = {
  palmwalk: { color: PALETTE.PALM_WALK_PAVER, lift: 0.2 },
  pedestrian: { color: PALETTE.CONCRETE_WALK, lift: 0.16 },
  footway: { color: PALETTE.CONCRETE_WALK, lift: 0.13 },
  path: { color: PALETTE.DESERT_GRAVEL, lift: 0.13 },
  cycleway: { color: PALETTE.CONCRETE_WALK, lift: 0.13 },
  service: { color: EXTENDED.ASPHALT, lift: 0.1 },
  residential: { color: EXTENDED.ASPHALT, lift: 0.11 },
  tertiary: { color: EXTENDED.ASPHALT, lift: 0.12 },
  secondary: { color: EXTENDED.ASPHALT, lift: 0.12 },
  primary: { color: EXTENDED.ASPHALT, lift: 0.12 },
};
const AREA_STYLE: Record<string, { color: string; lift: number }> = {
  lawn: { color: PALETTE.CAMPUS_LAWN, lift: 0.07 },
  pitch: { color: PALETTE.CAMPUS_LAWN, lift: 0.07 },
  plaza: { color: PALETTE.CONCRETE_WALK, lift: 0.09 },
  palmwalk: { color: PALETTE.PALM_WALK_PAVER, lift: 0.19 },
  water: { color: EXTENDED.WATER, lift: 0.05 },
};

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

export function buildPaths(paths: PathRecord[], areas: AreaRecord[], heightAt: (x: number, z: number) => number): THREE.Group {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const c = new THREE.Color();
  const push = (x: number, y: number, z: number) => { pos.push(x, y, z); nor.push(0, 1, 0); col.push(c.r, c.g, c.b); };

  // Areas first (they sit below paths)
  for (const a of areas) {
    const st = AREA_STYLE[a.kind] ?? AREA_STYLE.plaza;
    c.set(st.color);
    const contour = a.poly.map(([x, z]) => new THREE.Vector2(x, z));
    for (const [i0, i1, i2] of THREE.ShapeUtils.triangulateShape(contour, [])) {
      const tri = [a.poly[i0], a.poly[i1], a.poly[i2]];
      const yComp = (tri[1][1] - tri[0][1]) * (tri[2][0] - tri[0][0]) - (tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]);
      const order = yComp > 0 ? [0, 1, 2] : [0, 2, 1];
      for (const k of order) push(tri[k][0], heightAt(tri[k][0], tri[k][1]) + st.lift, tri[k][1]);
    }
  }

  // Ribbons
  for (const p of paths) {
    if (p.pts.length < 2) continue;
    const st = PATH_STYLE[p.kind] ?? PATH_STYLE.footway;
    c.set(st.color);
    const pts = densify(p.pts, 12);
    const hw = p.width / 2;
    let prevL: number[] | null = null, prevR: number[] | null = null;
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i];
      const [px, pz] = pts[Math.max(0, i - 1)], [nx, nz] = pts[Math.min(pts.length - 1, i + 1)];
      let dx = nx - px, dz = nz - pz;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len; dz /= len;
      const ox = -dz * hw, oz = dx * hw;
      const L = [x + ox, heightAt(x + ox, z + oz) + st.lift, z + oz];
      const R = [x - ox, heightAt(x - ox, z - oz) + st.lift, z - oz];
      if (prevL && prevR) {
        // two triangles, upward facing
        const tri = (a: number[], b: number[], d: number[]) => {
          const yComp = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]);
          const list = yComp > 0 ? [a, b, d] : [a, d, b];
          for (const v of list) push(v[0], v[1], v[2]);
        };
        tri(prevL, prevR, R);
        tri(prevL, R, L);
      }
      prevL = L; prevR = R;
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, overlayMaterial);
  mesh.name = 'paths';
  mesh.receiveShadow = true;
  const group = new THREE.Group();
  group.name = 'paths';
  group.add(mesh);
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
