import type { Vec2 } from '../world/geom';

/** A polyline with cumulative lengths for constant-time-ish sampling by distance. */
export class Polyline {
  readonly pts: Vec2[];
  readonly cum: Float64Array;
  readonly length: number;
  constructor(pts: Vec2[]) {
    this.pts = pts;
    this.cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) this.cum[i] = this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    this.length = pts.length ? this.cum[pts.length - 1] : 0;
  }
  /** Index of the segment containing distance d (binary search). */
  segmentAt(d: number): number {
    let lo = 0, hi = this.pts.length - 1;
    if (d <= 0) return 0;
    if (d >= this.length) return Math.max(0, hi - 1);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= d) lo = m; else hi = m; }
    return lo;
  }
  /** Writes position and unit tangent at distance d into out = [x, z, tx, tz]. */
  sample(d: number, out: Float64Array | number[]): void {
    const n = this.pts.length;
    if (n === 0) { out[0] = out[1] = out[2] = 0; out[3] = 1; return; }
    if (n === 1) { out[0] = this.pts[0][0]; out[1] = this.pts[0][1]; out[2] = 0; out[3] = 1; return; }
    const i = this.segmentAt(d);
    const a = this.pts[i], b = this.pts[i + 1];
    const seg = this.cum[i + 1] - this.cum[i] || 1;
    const u = Math.min(1, Math.max(0, (d - this.cum[i]) / seg));
    out[0] = a[0] + (b[0] - a[0]) * u;
    out[1] = a[1] + (b[1] - a[1]) * u;
    out[2] = (b[0] - a[0]) / seg;
    out[3] = (b[1] - a[1]) / seg;
  }
  /** Offset copy (positive = right of travel direction when looking along +pts). */
  offset(dist: number): Polyline {
    const out: Vec2[] = this.pts.map((p, i) => {
      const a = this.pts[Math.max(0, i - 1)], b = this.pts[Math.min(this.pts.length - 1, i + 1)];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1;
      // right of direction (dx,dz) in x-east / z-south frame is (-dz, dx)
      return [p[0] - (dz / l) * dist, p[1] + (dx / l) * dist] as Vec2;
    });
    return new Polyline(out);
  }
  reversed(): Polyline { return new Polyline(this.pts.slice().reverse()); }
}
