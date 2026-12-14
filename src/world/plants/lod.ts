import * as THREE from 'three';

/**
 * Distance LOD for the plant batches. Near geometry within ~250 m, crossed-card
 * impostors beyond; across a 24 m band both draw with complementary screen
 * dither (driven by per-instance alpha), so the switch is a soft dissolve
 * rather than a pop. Ground plants have no impostor and dissolve out sooner.
 * Updated from the camera only when it has moved a few metres; no allocations.
 */
export const LOD_NEAR = 250;
export const LOD_BAND = 24;

/** Weight of the near model at distance d (1 = near only, 0 = impostor only). */
export function nearWeight(d: number, near = LOD_NEAR, band = LOD_BAND): number {
  const a = near - band / 2, b = near + band / 2;
  if (d <= a) return 1;
  if (d >= b) return 0;
  return Math.round(((b - d) / band) * 32) / 32;
}

export interface LodTarget {
  setVisibleAt(id: number, visible: boolean): unknown;
  setColorAt(id: number, color: THREE.Vector4): unknown;
}

export class VegetationLod {
  private last = new Float32Array(0);
  private cx = Infinity;
  private cz = Infinity;
  private readonly v4 = new THREE.Vector4();

  /**
   * @param x, z plant positions; nearIds/farIds instance ids (farId -1 = none);
   * nearDist per-plant LOD distance; tint rgb per plant.
   */
  constructor(
    private readonly x: Float32Array, private readonly z: Float32Array,
    private readonly nearIds: Int32Array, private readonly farIds: Int32Array,
    private readonly nearDist: Float32Array, private readonly tint: Float32Array,
    private readonly near: LodTarget, private readonly far: LodTarget | null,
    readonly moveThreshold = 3,
  ) {
    this.last = new Float32Array(x.length).fill(-1);
  }

  /** Re-split near/far around the camera. Returns true when anything was re-evaluated. */
  update(cx: number, cz: number, force = false): boolean {
    if (!force && Math.hypot(cx - this.cx, cz - this.cz) < this.moveThreshold) return false;
    this.cx = cx; this.cz = cz;
    const v = this.v4;
    for (let i = 0; i < this.x.length; i++) {
      const d = Math.hypot(this.x[i] - cx, this.z[i] - cz);
      const hasFar = this.farIds[i] >= 0 && this.far !== null;
      const w = hasFar ? nearWeight(d, this.nearDist[i]) : nearWeight(d, this.nearDist[i], 16);
      if (w === this.last[i]) continue;
      this.last[i] = w;
      const r = this.tint[i * 3], g = this.tint[i * 3 + 1], b = this.tint[i * 3 + 2];
      this.near.setVisibleAt(this.nearIds[i], w > 0);
      if (w > 0) this.near.setColorAt(this.nearIds[i], v.set(r, g, b, w));
      if (hasFar) {
        this.far!.setVisibleAt(this.farIds[i], w < 1);
        if (w < 1) this.far!.setColorAt(this.farIds[i], v.set(r, g, b, 1 - w));
      }
    }
    return true;
  }

  /** Current near weight of plant i (for tests and debugging). */
  weight(i: number): number { return this.last[i]; }
}
