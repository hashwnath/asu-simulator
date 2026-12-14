import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { glowMaterial, solidMaterial, windowMaterial } from './materials';
import { pbrAtlasMaterial, pbrLayer, type PbrKey } from './textures';

/** 'pbr' parts carry a texture set per part (see the `pbr` option) and merge into one atlas draw call. */
type Channel = 'solid' | 'glow' | 'window' | 'pbr';

let pbrMat: THREE.MeshStandardMaterial | null = null;
/** Shared atlas material for every MeshBuilder 'pbr' channel (vertex colour = average albedo). */
export function meshBuilderPbrMaterial(): THREE.MeshStandardMaterial {
  pbrMat ??= pbrAtlasMaterial({ key: 'meshbuilder' });
  return pbrMat;
}

/** Sentinel for glass that is too small to cut into panes (a single window). */
export const NO_PANES = -1e4;

/**
 * Per-vertex facade coordinates for the window shader: metres along the wall and
 * metres up. Faces smaller than one pane, and roofs, get NO_PANES.
 */
function facadeCoords(g: THREE.BufferGeometry): Float32Array {
  const p = g.attributes.position;
  const out = new Float32Array(p.count * 2).fill(NO_PANES);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let i = 0; i + 2 < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    nrm.subVectors(b, a).cross(c.clone().sub(a)).normalize();
    if (Math.abs(nrm.y) > 0.5) continue;
    const tx = -nrm.z, tz = nrm.x;
    const tl = Math.hypot(tx, tz) || 1;
    const us = [a, b, c].map((v) => (v.x * tx + v.z * tz) / tl), vs = [a.y, b.y, c.y];
    if (Math.max(...us) - Math.min(...us) < 3.2 || Math.max(...vs) - Math.min(...vs) < 2.2) continue;
    for (let k = 0; k < 3; k++) { out[(i + k) * 2] = us[k]; out[(i + k) * 2 + 1] = vs[k]; }
  }
  return out;
}

const tmpColor = new THREE.Color();

/**
 * Collects primitives (box, cylinder, any BufferGeometry) with a palette color and
 * merges them into at most three meshes (solid / glow / window). This keeps each
 * landmark to 1-3 draw calls regardless of how many parts it has.
 */
export class MeshBuilder {
  private parts: Record<Channel, THREE.BufferGeometry[]> = { solid: [], glow: [], window: [], pbr: [] };

  /**
   * Add a part. With `pbr`, the part goes to the 'pbr' channel and is textured with that set
   * (world-space mapped, no UVs needed); `color` is then the part's average albedo.
   */
  add(geom: THREE.BufferGeometry, matrix: THREE.Matrix4, color: THREE.ColorRepresentation, channel: Channel = 'solid', lit = 0, pbr?: PbrKey): this {
    if (pbr) channel = 'pbr';
    let g = geom.index ? geom.toNonIndexed() : geom.clone();
    g.applyMatrix4(matrix);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    if (channel === 'window') {
      g.setAttribute('aLit', new THREE.BufferAttribute(new Float32Array(n).fill(lit), 1));
      g.setAttribute('aFacade', new THREE.BufferAttribute(facadeCoords(g), 2));
    } else {
      tmpColor.set(color);
      const c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { c[i * 3] = tmpColor.r; c[i * 3 + 1] = tmpColor.g; c[i * 3 + 2] = tmpColor.b; }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      if (channel === 'pbr') {
        const layer = pbrLayer(pbr ?? 'concrete');
        const a = new Uint8Array(n * 4);
        for (let i = 0; i < n; i++) { a[i * 4] = layer; a[i * 4 + 1] = layer; }
        g.setAttribute('aPbr', new THREE.BufferAttribute(a, 4));
      }
    }
    this.parts[channel].push(g);
    return this;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, opts: { rotY?: number; rotX?: number; rotZ?: number; channel?: Channel; lit?: number; pbr?: PbrKey } = {}): this {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0)),
      new THREE.Vector3(w, h, d),
    );
    return this.add(UNIT_BOX, m, color, opts.channel, opts.lit, opts.pbr);
  }

  /**
   * A box stretched from a to b (its length runs along a->b), w wide and h tall,
   * with its underside on the a->b line. Good for bridges, rails and ramps.
   */
  segment(a: THREE.Vector3Like, b: THREE.Vector3Like, w: number, h: number, color: THREE.ColorRepresentation, opts: { channel?: Channel; offsetX?: number; pbr?: PbrKey } = {}): this {
    const dir = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = dir.length();
    if (len < 1e-4) return this;
    const zAxis = dir.clone().divideScalar(len);
    const xAxis = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), zAxis).normalize();
    if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0);
    const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
    const mid = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2).addScaledVector(xAxis, opts.offsetX ?? 0);
    const m = new THREE.Matrix4().makeBasis(xAxis.multiplyScalar(w), yAxis.multiplyScalar(h), zAxis.multiplyScalar(len)).setPosition(mid);
    return this.add(UNIT_BOX, m, color, opts.channel, 0, opts.pbr);
  }

  cylinder(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, opts: { segments?: number; rotX?: number; rotY?: number; rotZ?: number; channel?: Channel; open?: boolean; pbr?: PbrKey } = {}): this {
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, opts.segments ?? 16, 1, opts.open ?? false);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0)), new THREE.Vector3(1, 1, 1));
    this.add(g, m, color, opts.channel, 0, opts.pbr);
    g.dispose();
    return this;
  }

  geometry(g: THREE.BufferGeometry, x: number, y: number, z: number, color: THREE.ColorRepresentation, opts: { rotX?: number; rotY?: number; rotZ?: number; scale?: number | [number, number, number]; channel?: Channel; pbr?: PbrKey } = {}): this {
    const s = opts.scale ?? 1;
    const sv = typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0)), sv);
    return this.add(g, m, color, opts.channel, 0, opts.pbr);
  }

  get isEmpty(): boolean {
    return !this.parts.solid.length && !this.parts.glow.length && !this.parts.window.length && !this.parts.pbr.length;
  }

  /** Merge only the solid channel into a single vertex-colored geometry (for InstancedMesh). */
  solidGeometry(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts.solid, false);
    this.parts.solid.forEach((g) => g.dispose());
    this.parts.solid = [];
    if (!merged) throw new Error('MeshBuilder.solidGeometry: nothing to merge');
    merged.computeBoundingSphere();
    return merged;
  }

  build(name = 'merged'): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    const mats: Record<Channel, THREE.Material> = { solid: solidMaterial, glow: glowMaterial, window: windowMaterial, pbr: meshBuilderPbrMaterial() };
    for (const ch of ['solid', 'glow', 'window', 'pbr'] as Channel[]) {
      const list = this.parts[ch];
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mats[ch]);
      mesh.name = `${name}:${ch}`;
      mesh.castShadow = ch !== 'window';
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.parts = { solid: [], glow: [], window: [], pbr: [] };
    return group;
  }
}

/** Unit box with its base at y = 0 (so h scales upward). */
export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
