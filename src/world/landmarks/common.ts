import * as THREE from 'three';
import { EXTENDED } from '../../config/styleGuide';
import { MeshBuilder, meshBuilderPbrMaterial } from '../../engine/meshBuilder';
import { glowMaterial, solidMaterial, windowMaterial } from '../../engine/materials';
import type { PbrKey } from '../../engine/textures';
import { pointInPolygon, rng, type Poly } from '../geom';
import type { ResolvedLandmark } from '../buildings';

export interface LandmarkContext {
  lm: ResolvedLandmark;
  heightAt: (x: number, z: number) => number;
}

export interface LandmarkBuild {
  id: string;
  group: THREE.Group;
  /** collision + minimap footprints (local meters) */
  footprints: Poly[];
  /** per-frame animation (fountain etc.) */
  update?: (dt: number, t: number) => void;
  /**
   * Palms that stand inside the landmark's clear zone (local metres). The vegetation module plants them as real
   * palms even though it keeps its own trees out of that zone; the landmark draws nothing at these spots itself.
   */
  palms?: { x: number; z: number }[];
}

/** Lowest terrain height under a rectangle, so blocks never float. */
export function groundUnder(heightAt: (x: number, z: number) => number, cx: number, cz: number, w: number, d: number): number {
  let m = Infinity;
  for (const [dx, dz] of [[0, 0], [-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]) m = Math.min(m, heightAt(cx + dx, cz + dz));
  return m;
}

/** Lowest / highest terrain height over a polygon (vertices plus a coarse interior grid). */
export function groundRange(heightAt: (x: number, z: number) => number, poly: Poly): { min: number; max: number } {
  let min = Infinity, max = -Infinity;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of poly) {
    const h = heightAt(x, z);
    min = Math.min(min, h); max = Math.max(max, h);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
    const h = heightAt(x0 + ((x1 - x0) * i) / 4, z0 + ((z1 - z0) * j) / 4);
    min = Math.min(min, h); max = Math.max(max, h);
  }
  return { min, max };
}

// ---------------------------------------------------------------------------
// Surfaces. Every textured part goes into MeshBuilder's 'pbr' channel, which
// renders all texture sets from one texture array (pbrAtlasMaterial) with the
// vertex colour as the part's real albedo. A landmark therefore costs at most
// four meshes (pbr, plain, glow, window), and buildLandmarks() merges those
// across all eight landmarks.
// ---------------------------------------------------------------------------

/** A PBR texture set, or one of the shared untextured channels. */
export type Surface = PbrKey | 'plain' | 'glow' | 'window';
/** What a built mesh is tagged with (userData.lmSurface) for the cross-landmark merge. */
export type MergeChannel = 'pbr' | 'plain' | 'glow' | 'window';

/** Material that a merge channel renders with (also used by the cross-landmark merge). */
export function materialFor(s: MergeChannel): THREE.Material {
  if (s === 'plain') return solidMaterial;
  if (s === 'glow') return glowMaterial;
  if (s === 'window') return windowMaterial;
  return meshBuilderPbrMaterial();
}

type BoxOpts = { rotY?: number; rotX?: number; rotZ?: number; channel?: 'solid' | 'glow' | 'window'; lit?: number };
type CylOpts = { segments?: number; rotX?: number; rotY?: number; rotZ?: number; open?: boolean };
type GeoOpts = { rotX?: number; rotY?: number; rotZ?: number; scale?: number | [number, number, number] };

/** MeshBuilder facade that stamps one texture set on every part it adds. */
export class PbrParts {
  constructor(private readonly mb: MeshBuilder, readonly key: PbrKey) {}
  add(geom: THREE.BufferGeometry, matrix: THREE.Matrix4, color: THREE.ColorRepresentation): this {
    this.mb.add(geom, matrix, color, 'solid', 0, this.key); return this;
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, opts: BoxOpts = {}): this {
    this.mb.box(w, h, d, x, y, z, color, { rotY: opts.rotY, rotX: opts.rotX, rotZ: opts.rotZ, pbr: this.key }); return this;
  }
  segment(a: THREE.Vector3Like, b: THREE.Vector3Like, w: number, h: number, color: THREE.ColorRepresentation, opts: { offsetX?: number } = {}): this {
    this.mb.segment(a, b, w, h, color, { ...opts, pbr: this.key }); return this;
  }
  cylinder(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, opts: CylOpts = {}): this {
    this.mb.cylinder(rTop, rBottom, h, x, y, z, color, { ...opts, pbr: this.key }); return this;
  }
  geometry(g: THREE.BufferGeometry, x: number, y: number, z: number, color: THREE.ColorRepresentation, opts: GeoOpts = {}): this {
    this.mb.geometry(g, x, y, z, color, { ...opts, pbr: this.key }); return this;
  }
}

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), tmpV = new THREE.Vector3(), tmpS = new THREE.Vector3();

/**
 * One MeshBuilder per surface. `kit.s('brick').box(...)` adds a brick part;
 * `kit.glass(...)` adds glazing to the shared window channel (panes, mullions
 * and night lighting come from windowMaterial).
 */
export class LandmarkKit {
  /** Textured parts (all sets), untextured vertex-colour parts, glow, glass: one builder per output mesh. */
  private readonly pbrMb = new MeshBuilder();
  private readonly plainMb = new MeshBuilder();
  private readonly fxMb = new MeshBuilder();
  private readonly proxies = new Map<PbrKey, PbrParts>();

  /** Builder for a surface: a texture set, 'plain' (untextured), 'glow' or 'window'. */
  s(surface: 'plain' | 'glow' | 'window'): MeshBuilder;
  s(surface: PbrKey): PbrParts;
  s(surface: Surface): MeshBuilder | PbrParts;
  s(surface: Surface): MeshBuilder | PbrParts {
    if (surface === 'plain') return this.plainMb;
    if (surface === 'glow' || surface === 'window') return this.fxMb;
    let p = this.proxies.get(surface);
    if (!p) { p = new PbrParts(this.pbrMb, surface); this.proxies.set(surface, p); }
    return p;
  }

  /** Glazing box (window channel). lit 0..1 seeds the per-pane night pattern. */
  glass(w: number, h: number, d: number, x: number, y: number, z: number, lit: number, opts: { rotY?: number } = {}): this {
    this.fxMb.box(w, h, d, x, y, z, EXTENDED.GLASS, { ...opts, channel: 'window', lit });
    return this;
  }

  /** Any geometry as glazing. */
  glassGeom(g: THREE.BufferGeometry, x: number, y: number, z: number, lit: number, opts: { rotX?: number; rotY?: number; rotZ?: number; scale?: number } = {}): this {
    const s = opts.scale ?? 1;
    tmpM.compose(tmpV.set(x, y, z), tmpQ.setFromEuler(tmpE.set(opts.rotX ?? 0, opts.rotY ?? 0, opts.rotZ ?? 0)), tmpS.set(s, s, s));
    this.fxMb.add(g, tmpM, EXTENDED.GLASS, 'window', lit);
    return this;
  }

  /** Self-lit at night (lamp globes, signage, video boards). */
  glow(w: number, h: number, d: number, x: number, y: number, z: number, color: THREE.ColorRepresentation, opts: { rotY?: number; rotX?: number } = {}): this {
    this.fxMb.box(w, h, d, x, y, z, color, { ...opts, channel: 'glow' });
    return this;
  }

  /** Build at most four meshes, each tagged userData.lmSurface for the cross-landmark merge. */
  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    const tag: Record<string, MergeChannel> = { solid: 'plain', pbr: 'pbr', glow: 'glow', window: 'window' };
    for (const mb of [this.pbrMb, this.plainMb, this.fxMb]) {
      if (mb.isEmpty) continue;
      for (const child of [...mb.build(name).children]) {
        const ch = child.name.slice(child.name.lastIndexOf(':') + 1);
        child.userData.lmSurface = tag[ch] ?? 'plain';
        group.add(child);
      }
    }
    this.proxies.clear();
    return group;
  }
}

// ---------------------------------------------------------------------------
// Geometry helpers. MeshBuilder strips UVs, so none of these need them.
// ---------------------------------------------------------------------------

/** Vertical prism over a footprint polygon (world x/z), from y0 to y1, capped top and bottom. */
export function prismGeometry(poly: Poly, y0: number, y1: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(poly.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

/** Hipped roof over a w (x) by d (z) rectangle centred on the origin, eaves at y = 0, apex h. Ridge runs along the longer side. */
export function hipRoofGeometry(w: number, d: number, h: number): THREE.BufferGeometry {
  const swap = d > w;
  const L = swap ? d : w, S = swap ? w : d;
  const r = (L - S) / 2;
  const a = [-L / 2, 0, -S / 2], b = [L / 2, 0, -S / 2], c = [L / 2, 0, S / 2], e = [-L / 2, 0, S / 2];
  const p = [-r, h, 0], q = [r, h, 0];
  const tris = [a, p, q, a, q, b, e, c, q, e, q, p, a, e, p, b, q, c];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat()), 3));
  if (swap) g.rotateY(Math.PI / 2);
  fixWinding(g);
  g.computeVertexNormals();
  return g;
}

/** Gable roof over a w (x) by d (z) rectangle, ridge along z at height h, eaves at y = 0, closed gable ends facing +z and -z. */
export function gableRoofGeometry(w: number, d: number, h: number): THREE.BufferGeometry {
  const x = w / 2, z = d / 2;
  const tris = [
    [-x, 0, -z], [-x, 0, z], [0, h, z], [-x, 0, -z], [0, h, z], [0, h, -z],
    [x, 0, -z], [0, h, -z], [0, h, z], [x, 0, -z], [0, h, z], [x, 0, z],
    [-x, 0, z], [x, 0, z], [0, h, z],
    [x, 0, -z], [-x, 0, -z], [0, h, -z],
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris.flat()), 3));
  fixWinding(g);
  g.computeVertexNormals();
  return g;
}

/** Triangular gable wall in the x/y plane: base w at y = 0, apex h, thickness t along z. */
export function gableWallGeometry(w: number, h: number, t: number): THREE.BufferGeometry {
  const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.translate(0, 0, -t / 2);
  return g;
}

/**
 * A window-shaped plate in the x/y plane (thickness t along z), base at y = 0.
 * kind 'round' = semicircular head, 'segment' = shallow arc, 'flat' = square.
 * With ring > 0 it is a frame of that width (the opening is a hole).
 */
export function archOutlineGeometry(w: number, h: number, t: number, kind: 'round' | 'segment' | 'flat', ring = 0): THREE.BufferGeometry {
  const outline = (inset: number): THREE.Vector2[] => {
    const ww = w - inset * 2, top = h - inset;
    const pts: THREE.Vector2[] = [new THREE.Vector2(-ww / 2, inset), new THREE.Vector2(ww / 2, inset)];
    if (kind === 'flat') return [...pts, new THREE.Vector2(ww / 2, top), new THREE.Vector2(-ww / 2, top)];
    const rise = kind === 'round' ? ww / 2 : ww * 0.16;
    const springY = top - rise;
    pts.push(new THREE.Vector2(ww / 2, springY));
    const n = kind === 'round' ? 8 : 5;
    const R = (rise * rise + (ww / 2) ** 2) / (2 * rise);
    const cy = springY + rise - R;
    const a0 = Math.atan2(springY - cy, ww / 2), a1 = Math.PI - a0;
    for (let i = 1; i < n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push(new THREE.Vector2(Math.cos(a) * R, cy + Math.sin(a) * R));
    }
    pts.push(new THREE.Vector2(-ww / 2, springY));
    return pts;
  };
  const shape = new THREE.Shape(outline(0));
  if (ring > 0) shape.holes.push(new THREE.Path(outline(ring).reverse()));
  const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -t / 2);
  return g;
}

/** Closed annular ring (a basin wall, a coping, a drum band): inner/outer radius, height h, base at y = 0. */
export function ringGeometry(rIn: number, rOut: number, h: number, segments = 32): THREE.BufferGeometry {
  const pts = [new THREE.Vector2(rOut, 0), new THREE.Vector2(rOut, h), new THREE.Vector2(rIn, h), new THREE.Vector2(rIn, 0), new THREE.Vector2(rOut, 0)];
  return new THREE.LatheGeometry(pts, segments);
}

/** Make every triangle face away from the bounding-box centre (for hand-built convex shapes). */
function fixWinding(g: THREE.BufferGeometry): void {
  const p = g.attributes.position as THREE.BufferAttribute;
  g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new THREE.Vector3());
  const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); d.fromBufferAttribute(p, i + 2);
    n.subVectors(b, a).cross(m.subVectors(d, a));
    const mid = m.copy(a).add(b).add(d).divideScalar(3).sub(c);
    if (n.dot(mid) < 0) {
      p.setXYZ(i + 1, d.x, d.y, d.z);
      p.setXYZ(i + 2, b.x, b.y, b.z);
    }
  }
  p.needsUpdate = true;
}

/** Rotate a local (dx, dz) offset by yaw (radians about +Y, as three.js rotates) and add an origin. */
export function place(ox: number, oz: number, yaw: number, dx: number, dz: number): [number, number] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [ox + dx * c + dz * s, oz - dx * s + dz * c];
}

/** Translate a polygon given relative to a landmark's reference point. */
export function offsetPoly(poly: readonly (readonly [number, number])[], ox: number, oz: number): Poly {
  return poly.map(([x, z]) => [x + ox, z + oz]);
}

/** True when every position of every mesh in the object is finite. */
export function allFinite(root: THREE.Object3D): boolean {
  let ok = true;
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    const pos = g?.attributes?.position;
    if (!pos) return;
    const arr = pos.array as ArrayLike<number>;
    for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) { ok = false; return; }
  });
  return ok;
}

// ---------------------------------------------------------------------------
// Polygon buildings: real OSM footprints with a facade system per style.
// ---------------------------------------------------------------------------

export interface Edge { ax: number; az: number; bx: number; bz: number; len: number; ux: number; uz: number; nx: number; nz: number; mx: number; mz: number; rotY: number }

/** Edges of a footprint with outward normals (tested per edge, so concave footprints work). */
export function polyEdges(poly: Poly): Edge[] {
  const out: Edge[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.3) continue;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    let nx = uz, nz = -ux;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (pointInPolygon(mx + nx * 0.35, mz + nz * 0.35, poly)) { nx = -nx; nz = -nz; }
    out.push({ ax, az, bx, bz, len, ux, uz, nx, nz, mx, mz, rotY: Math.atan2(-uz, ux) });
  }
  return out;
}

export interface PolyStyle {
  wall: Surface;
  wallColor: THREE.ColorRepresentation;
  roof?: Surface;
  roofColor?: THREE.ColorRepresentation;
  floorH: number;
  /** 'ribbon' = one strip per floor, 'punched' = bays, 'curtain' = full-height glass with spandrels, 'none' */
  glazing: 'ribbon' | 'punched' | 'curtain' | 'none';
  winH?: number;
  winW?: number;
  bayW?: number;
  /** glass storefront on the ground floor */
  groundGlass?: boolean;
  bands?: { surface: Surface; color: THREE.ColorRepresentation; h: number };
  shades?: { surface: Surface; color: THREE.ColorRepresentation; depth: number; faces: 'sun' | 'all' };
  fins?: { surface: Surface; color: THREE.ColorRepresentation; every: number; depth: number };
  parapet?: { surface: Surface; color: THREE.ColorRepresentation; h: number };
  /** skip glazing on edges for which this returns true */
  blank?: (e: Edge) => boolean;
  seed?: number;
}

/** Extrude a footprint with a facade system (glazing, bands, sunshades, fins, parapet, gravel roof). */
export function polyBuilding(kit: LandmarkKit, poly: Poly, base: number, h: number, st: PolyStyle): void {
  const r = rng(st.seed ?? 7);
  kit.s(st.wall).geometry(prismGeometry(poly, base, base + h), 0, 0, 0, st.wallColor);
  kit.s(st.roof ?? 'roofGravel').geometry(prismGeometry(poly, base + h, base + h + 0.12), 0, 0, 0, st.roofColor ?? '#A39C92');
  const floors = Math.max(1, Math.round(h / st.floorH));
  const winH = st.winH ?? st.floorH * 0.55;
  for (const e of polyEdges(poly)) {
    const sunFace = e.nz > 0.45 || e.nx < -0.45; // south and west faces get the sun-shades
    if (st.parapet) kit.s(st.parapet.surface).box(e.len + 0.3, st.parapet.h, 0.35, e.mx, base + h, e.mz, st.parapet.color, { rotY: e.rotY });
    if (st.bands) for (let f = 1; f < floors; f++) kit.s(st.bands.surface).box(e.len + 0.2, st.bands.h, 0.2, e.mx + e.nx * 0.06, base + f * st.floorH - st.bands.h / 2, e.mz + e.nz * 0.06, st.bands.color, { rotY: e.rotY });
    if (e.len < 3 || st.blank?.(e)) continue;
    for (let f = 0; f < floors; f++) {
      const y0 = base + f * st.floorH;
      const ground = f === 0 && st.groundGlass;
      if (st.glazing === 'none' && !ground) continue;
      if (ground || st.glazing === 'curtain') {
        const gh = st.floorH - (ground ? 0.9 : 0.75);
        kit.glass(e.len - 0.6, gh, 0.12, e.mx + e.nx * 0.06, y0 + (ground ? 0.25 : 0.4), e.mz + e.nz * 0.06, r(), { rotY: e.rotY });
      } else if (st.glazing === 'ribbon') {
        kit.glass(e.len - 1.2, winH, 0.12, e.mx + e.nx * 0.06, y0 + (st.floorH - winH) * 0.55, e.mz + e.nz * 0.06, r(), { rotY: e.rotY });
      } else {
        const bay = st.bayW ?? 3.2, ww = st.winW ?? 1.5;
        const n = Math.floor((e.len - 1) / bay);
        for (let i = 0; i < n; i++) {
          const t = -((n - 1) * bay) / 2 + i * bay;
          kit.glass(ww, winH, 0.12, e.mx + e.ux * t + e.nx * 0.06, y0 + (st.floorH - winH) * 0.55, e.mz + e.uz * t + e.nz * 0.06, r(), { rotY: e.rotY });
        }
      }
      if (st.shades && (st.shades.faces === 'all' || sunFace) && f >= (st.groundGlass ? 1 : 0)) {
        const d = st.shades.depth;
        kit.s(st.shades.surface).box(e.len - 0.4, 0.14, d, e.mx + e.nx * (d / 2 + 0.05), y0 + st.floorH - 0.55, e.mz + e.nz * (d / 2 + 0.05), st.shades.color, { rotY: e.rotY });
      }
    }
    if (st.fins) {
      const n = Math.max(1, Math.floor(e.len / st.fins.every));
      for (let i = 0; i <= n; i++) {
        const t = -e.len / 2 + (i * e.len) / n;
        kit.s(st.fins.surface).box(0.22, h - 0.3, st.fins.depth, e.mx + e.ux * t + e.nx * (st.fins.depth / 2), base + 0.15, e.mz + e.uz * t + e.nz * (st.fins.depth / 2), st.fins.color, { rotY: e.rotY });
      }
    }
  }
}
