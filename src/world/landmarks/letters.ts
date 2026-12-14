import * as THREE from 'three';

/**
 * A small stroke font for building signage ("MEMORIAL UNION", "HAYDEN LIBRARY", the Fulton sign band).
 * Each glyph is a set of polylines in a unit cell (x right, y up). Every stroke becomes one thin box, so a
 * sign of a dozen letters costs about 60 boxes and merges into the landmark's meshes like any other part.
 */
type Stroke = readonly (readonly [number, number])[];
const GLYPHS: Record<string, { w: number; s: readonly Stroke[] }> = {
  A: { w: 0.8, s: [[[0, 0], [0.5, 1], [1, 0]], [[0.22, 0.4], [0.78, 0.4]]] },
  B: { w: 0.72, s: [[[0, 0], [0, 1], [0.72, 1], [0.92, 0.86], [0.92, 0.64], [0.72, 0.52], [0, 0.52]], [[0.72, 0.52], [1, 0.38], [1, 0.14], [0.8, 0], [0, 0]]] },
  C: { w: 0.75, s: [[[1, 0.85], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.2], [0.2, 0], [0.8, 0], [1, 0.15]]] },
  D: { w: 0.75, s: [[[0, 0], [0, 1], [0.6, 1], [1, 0.72], [1, 0.28], [0.6, 0], [0, 0]]] },
  E: { w: 0.62, s: [[[1, 1], [0, 1], [0, 0], [1, 0]], [[0, 0.52], [0.8, 0.52]]] },
  F: { w: 0.6, s: [[[1, 1], [0, 1], [0, 0]], [[0, 0.52], [0.8, 0.52]]] },
  G: { w: 0.78, s: [[[1, 0.85], [0.8, 1], [0.2, 1], [0, 0.8], [0, 0.2], [0.2, 0], [0.8, 0], [1, 0.2], [1, 0.45], [0.55, 0.45]]] },
  H: { w: 0.72, s: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, 0.52], [1, 0.52]]] },
  I: { w: 0.12, s: [[[0.5, 0], [0.5, 1]]] },
  L: { w: 0.6, s: [[[0, 1], [0, 0], [1, 0]]] },
  M: { w: 0.9, s: [[[0, 0], [0, 1], [0.5, 0.3], [1, 1], [1, 0]]] },
  N: { w: 0.75, s: [[[0, 0], [0, 1], [1, 0], [1, 1]]] },
  O: { w: 0.82, s: [[[0.22, 0], [0, 0.22], [0, 0.78], [0.22, 1], [0.78, 1], [1, 0.78], [1, 0.22], [0.78, 0], [0.22, 0]]] },
  R: { w: 0.72, s: [[[0, 0], [0, 1], [0.75, 1], [1, 0.82], [1, 0.64], [0.75, 0.48], [0, 0.48]], [[0.5, 0.48], [1, 0]]] },
  S: { w: 0.68, s: [[[1, 0.85], [0.8, 1], [0.2, 1], [0, 0.82], [0, 0.66], [0.2, 0.53], [0.8, 0.47], [1, 0.34], [1, 0.16], [0.8, 0], [0.2, 0], [0, 0.15]]] },
  T: { w: 0.7, s: [[[0, 1], [1, 1]], [[0.5, 1], [0.5, 0]]] },
  U: { w: 0.74, s: [[[0, 1], [0, 0.2], [0.2, 0], [0.8, 0], [1, 0.2], [1, 1]]] },
  Y: { w: 0.76, s: [[[0, 1], [0.5, 0.48], [1, 1]], [[0.5, 0.48], [0.5, 0]]] },
  '.': { w: 0.12, s: [[[0.3, 0], [0.7, 0]]] },
};

const UNIT = new THREE.BoxGeometry(1, 1, 1);

export interface TextOpts {
  /** Centre of the line, on the wall face, at the baseline. */
  x: number; y: number; z: number;
  /** Outward normal of the face the letters stand on (horizontal). */
  nx: number; nz: number;
  /** Cap height, stroke width and how far the letters stand out (metres). */
  h: number; stroke?: number; depth?: number;
  tracking?: number;
}

/** Width of a line of text at cap height h. */
export function textWidth(text: string, h: number, tracking = 0.28): number {
  let w = 0;
  for (const ch of text) w += ch === ' ' ? h * 0.55 : ((GLYPHS[ch]?.w ?? 0.7) + tracking) * h;
  return Math.max(0, w - tracking * h);
}

/**
 * Emit one box per stroke through `put` (a MeshBuilder's or PbrParts' add). Letters read left to right for
 * someone facing the wall from outside.
 */
export function addText(text: string, o: TextOpts, put: (g: THREE.BufferGeometry, m: THREE.Matrix4) => void): void {
  const stroke = o.stroke ?? o.h * 0.15, depth = o.depth ?? 0.1, tr = o.tracking ?? 0.28;
  const n = new THREE.Vector3(o.nx, 0, o.nz).normalize();
  const u = new THREE.Vector3(n.z, 0, -n.x); // reading direction
  const v = new THREE.Vector3(0, 1, 0);
  let s = -textWidth(text, o.h, tr) / 2;
  const P = (cs: number, ct: number) => new THREE.Vector3(o.x, o.y, o.z).addScaledVector(u, cs).addScaledVector(v, ct).addScaledVector(n, depth / 2);
  for (const ch of text) {
    if (ch === ' ') { s += o.h * 0.55; continue; }
    const gl = GLYPHS[ch];
    if (!gl) { s += o.h * 0.7; continue; }
    const gw = gl.w * o.h, inset = stroke / 2;
    for (const line of gl.s) {
      for (let i = 0; i + 1 < line.length; i++) {
        const [ax, ay] = line[i], [bx, by] = line[i + 1];
        const a = P(s + inset + ax * (gw - stroke), inset + ay * (o.h - stroke));
        const b = P(s + inset + bx * (gw - stroke), inset + by * (o.h - stroke));
        const d = b.clone().sub(a);
        const len = d.length();
        const dir = len > 1e-5 ? d.divideScalar(len) : u.clone();
        const side = new THREE.Vector3().crossVectors(n, dir).normalize();
        const m = new THREE.Matrix4().makeBasis(
          dir.clone().multiplyScalar(len + stroke),
          side.multiplyScalar(stroke),
          n.clone().multiplyScalar(depth),
        ).setPosition(a.add(b).multiplyScalar(0.5));
        put(UNIT, m);
      }
    }
    s += gw + tr * o.h;
  }
}
