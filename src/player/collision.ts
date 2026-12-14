import { closestOnSegment, pointInPolygon, polyAABB, type AABB, type Poly } from '../world/geom';

export interface Collider { poly: Poly; aabb: AABB }

/**
 * Uniform spatial hash of building footprints. The player is a circle; we push
 * it out of any footprint it overlaps (2D, x/z). Cheap enough to run every frame.
 */
export class CollisionWorld {
  readonly cell: number;
  private grid = new Map<string, Collider[]>();
  readonly colliders: Collider[] = [];

  constructor(cell = 32) { this.cell = cell; }

  add(poly: Poly): void {
    if (poly.length < 3) return;
    const c: Collider = { poly, aabb: polyAABB(poly) };
    this.colliders.push(c);
    const { minX, minZ, maxX, maxZ } = c.aabb;
    for (let i = Math.floor(minX / this.cell); i <= Math.floor(maxX / this.cell); i++) {
      for (let j = Math.floor(minZ / this.cell); j <= Math.floor(maxZ / this.cell); j++) {
        const k = `${i},${j}`;
        let list = this.grid.get(k);
        if (!list) { list = []; this.grid.set(k, list); }
        list.push(c);
      }
    }
  }

  query(x: number, z: number, r: number): Collider[] {
    const out = new Set<Collider>();
    for (let i = Math.floor((x - r) / this.cell); i <= Math.floor((x + r) / this.cell); i++) {
      for (let j = Math.floor((z - r) / this.cell); j <= Math.floor((z + r) / this.cell); j++) {
        const list = this.grid.get(`${i},${j}`);
        if (list) for (const c of list) out.add(c);
      }
    }
    return [...out];
  }

  /** True if a circle at (x,z) overlaps any footprint. */
  blocked(x: number, z: number, r: number): boolean {
    for (const c of this.query(x, z, r)) {
      if (x + r < c.aabb.minX || x - r > c.aabb.maxX || z + r < c.aabb.minZ || z - r > c.aabb.maxZ) continue;
      if (pointInPolygon(x, z, c.poly)) return true;
      if (edgeDistance(x, z, c.poly).d < r) return true;
    }
    return false;
  }

  /**
   * Move a circle from (x,z) by (dx,dz), sub-stepping so fast modes cannot tunnel
   * through thin walls, and sliding along walls on contact.
   */
  move(x: number, z: number, dx: number, dz: number, r: number): { x: number; z: number; hit: boolean } {
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(dist / (r * 0.5)));
    let hit = false;
    for (let s = 0; s < steps; s++) {
      const nx = x + dx / steps, nz = z + dz / steps;
      const res = resolve(this, nx, nz, r);
      if (res.hit) hit = true;
      x = res.x; z = res.z;
    }
    return { x, z, hit };
  }
}

function edgeDistance(x: number, z: number, p: Poly): { d: number; px: number; pz: number } {
  let best = { d: Infinity, px: x, pz: z };
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [cx, cz] = closestOnSegment(x, z, p[j][0], p[j][1], p[i][0], p[i][1]);
    const d = Math.hypot(x - cx, z - cz);
    if (d < best.d) best = { d, px: cx, pz: cz };
  }
  return best;
}

/** Push a circle out of every overlapping footprint. */
export function resolve(world: CollisionWorld, x: number, z: number, r: number): { x: number; z: number; hit: boolean } {
  let hit = false;
  for (let iter = 0; iter < 4; iter++) {
    let moved = false;
    for (const c of world.query(x, z, r)) {
      if (x + r < c.aabb.minX || x - r > c.aabb.maxX || z + r < c.aabb.minZ || z - r > c.aabb.maxZ) continue;
      const inside = pointInPolygon(x, z, c.poly);
      const e = edgeDistance(x, z, c.poly);
      if (!inside && e.d >= r) continue;
      hit = true; moved = true;
      let nx = x - e.px, nz = z - e.pz;
      let len = Math.hypot(nx, nz);
      if (len < 1e-6) { nx = 1; nz = 0; len = 1; }
      nx /= len; nz /= len;
      if (inside) { nx = -nx; nz = -nz; }
      x = e.px + nx * (r + 1e-3);
      z = e.pz + nz * (r + 1e-3);
    }
    if (!moved) break;
  }
  return { x, z, hit };
}
