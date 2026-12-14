import * as THREE from 'three';
import { solidUV } from './atlas';

/**
 * Surface ids carried per vertex in `aBark`. The plant shader picks a
 * procedural pattern from it (diamond leaf scars, fibre rings, furrows...).
 * 0 = foliage card (atlas alpha), -1 = far impostor card.
 */
export const BARK = {
  LEAF: 0, DATE: 1, FAN: 2, SMOOTH: 3, ROUGH: 4, AGAVE: 5, GRAVEL: 6, FRUIT: 7, CACTUS: 8, IMPOSTOR: -1,
} as const;

const _c = new THREE.Color();

/** Collects indexed vertices with the attribute set every plant geometry shares. */
export class PlantBuilder {
  private pos: number[] = [];
  private nor: number[] = [];
  private uvs: number[] = [];
  private col: number[] = [];
  private wind: number[] = [];
  private bark: number[] = [];
  private idx: number[] = [];

  get vertexCount(): number { return this.pos.length / 3; }

  vert(p: THREE.Vector3Like, n: THREE.Vector3Like, u: number, v: number, color: THREE.Color, k: number, wind: number, bark: number): number {
    this.pos.push(p.x, p.y, p.z);
    const l = Math.hypot(n.x, n.y, n.z) || 1;
    this.nor.push(n.x / l, n.y / l, n.z / l);
    this.uvs.push(u, v);
    this.col.push(color.r * k, color.g * k, color.b * k);
    this.wind.push(wind);
    this.bark.push(bark);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }
  quad(a: number, b: number, c: number, d: number): void { this.idx.push(a, b, c, a, c, d); }

  /**
   * Tube along a polyline (trunks, limbs). Ring vertices share the bark uv
   * (the shader draws the bark pattern from local position), normals radial.
   */
  tube(pts: { p: THREE.Vector3; r: number }[], seg: number, color: THREE.ColorRepresentation, bark: number,
    opts: { wind?: (t: number) => number; shade?: (t: number) => number } = {}): void {
    const [su, sv] = solidUV();
    const c = _c.set(color).clone();
    const t = new THREE.Vector3(), n0 = new THREE.Vector3(), b0 = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Vector3();
    const start = this.vertexCount;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(pts.length - 1, i + 1)].p;
      t.subVectors(b, a).normalize();
      // a stable perpendicular frame
      n0.set(0, 1, 0);
      if (Math.abs(t.y) > 0.9) n0.set(1, 0, 0);
      b0.crossVectors(t, n0).normalize();
      n0.crossVectors(b0, t).normalize();
      const u = i / (pts.length - 1);
      for (let j = 0; j < seg; j++) {
        const ang = (j / seg) * Math.PI * 2;
        d.copy(n0).multiplyScalar(Math.cos(ang)).addScaledVector(b0, Math.sin(ang));
        q.copy(pts[i].p).addScaledVector(d, pts[i].r);
        this.vert(q, d, su, sv, c, opts.shade?.(u) ?? 1, opts.wind?.(u) ?? 0, bark);
      }
    }
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < seg; j++) {
      const a = start + i * seg + j, b = start + i * seg + ((j + 1) % seg);
      const c2 = a + seg, d2 = b + seg;
      this.quad(a, b, d2, c2);
    }
  }

  /** Every attribute in fixed order; bounding sphere padded for wind sway. */
  build(pad = 0.6): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aWind', new THREE.Float32BufferAttribute(this.wind, 1));
    g.setAttribute('aBark', new THREE.Float32BufferAttribute(this.bark, 1));
    g.setIndex(this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    g.boundingSphere!.radius += pad;
    return g;
  }
}

/** Bring an existing solid vertex-coloured geometry (MeshBuilder output) into the plant attribute set. */
export function adoptSolid(src: THREE.BufferGeometry, bark: number): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  const n = g.attributes.position.count;
  const [su, sv] = solidUV();
  const keep = new Set(['position', 'normal', 'color']);
  for (const k of Object.keys(g.attributes)) if (!keep.has(k)) g.deleteAttribute(k);
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.color) g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  const uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = su; uv[i * 2 + 1] = sv; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aWind', new THREE.BufferAttribute(new Float32Array(n), 1));
  g.setAttribute('aBark', new THREE.BufferAttribute(new Float32Array(n).fill(bark), 1));
  g.setIndex(Array.from({ length: n }, (_, i) => i));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  g.boundingSphere!.radius += 0.3;
  return g;
}

export function triangleCount(g: THREE.BufferGeometry): number {
  return (g.index ? g.index.count : g.attributes.position.count) / 3;
}
