import * as THREE from 'three';
import { rng } from '../geom';
import { cellUV, fanUV, IMPOSTOR_SIZE, solidUV, type CellId } from './atlas';
import { BARK, PlantBuilder } from './builder';

/**
 * Near-LOD plant geometry. Every geometry carries the same attribute set
 * (position, normal, uv, color, aWind, aBark) so all species live in one
 * BatchedMesh with one material.
 *
 * Foliage cards get normals bent outward from the crown centre (the "fluffy
 * tree" trick) so a crown shades as one soft volume instead of showing each
 * card; a darker interior/underside is baked into vertex colour as ambient
 * occlusion. aWind is 0 at a frond's or cluster's attachment and 1 at the tip.
 *
 * Sizes (metres, instance scale 1):
 *  - Medjool date palm on Palm Walk: planted 2016-18 at 18-20 ft and slow
 *    growing (30-45 cm a year), so ~7 m of clear trunk today and ~10 m to the
 *    crown top; crown ~9 m across, fronds ~4.5 m, leaflets in a V.
 *    https://news.asu.edu/node/68214 , https://news.asu.edu/20160729-sun-devil-life-new-trees-installed-palm-walk ,
 *    https://apps.cals.arizona.edu/arboretum/taxon.aspx?id=207
 *  - Mexican fan palm: tall slender trunk (15-18 m here), small round crown of
 *    ~1 m fans with drooping segment tips, trimmed "boot" collar.
 *  - Palo verde ~6.5 m, green bark, three low trunks, airy canopy; mesquite
 *    ~7 m, dark furrowed bark, wide dark canopy; olive ~6 m, grey gnarled
 *    trunk, dense silvery grey-green crown.
 */

const UP = new THREE.Vector3(0, 1, 0);
const col = (hex: string) => new THREE.Color(hex);

export const DATE_TRUNK = [6.6, 7.3] as const;
export const FAN_TRUNK = [15.4, 17.2] as const;

function cardUV(cell: CellId, u: number, v: number, flip = false): [number, number] {
  const r = cellUV(cell);
  const uu = flip ? 1 - u : u;
  return [r.u0 + (r.u1 - r.u0) * uu, r.v0 + (r.v1 - r.v0) * v];
}

// ---------------------------------------------------------------- date palm

export function datePalmGeometry(variant = 0): THREE.BufferGeometry {
  const b = new PlantBuilder();
  const r = rng(101 + variant * 17);
  const Ht = DATE_TRUNK[variant % DATE_TRUNK.length];
  const lean = (r() - 0.5) * 0.25;
  // trunk: thick, slight flare at the base; diamond leaf-scar pattern comes from the shader (BARK.DATE)
  const trunk: { p: THREE.Vector3; r: number }[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    trunk.push({ p: new THREE.Vector3(Math.sin(t * 1.4) * lean, t * Ht, Math.sin(t * 0.9) * lean * 0.4), r: 0.36 + 0.13 * Math.pow(1 - t, 5) + 0.02 * Math.sin(t * 9) });
  }
  b.tube(trunk, 10, '#7A6248', BARK.DATE, { shade: (t) => 0.82 + 0.18 * t });
  const top = trunk[trunk.length - 1].p;
  // collar of cut frond bases (boots) under the crown
  b.tube([
    { p: new THREE.Vector3(top.x, Ht - 0.7, top.z), r: 0.37 },
    { p: new THREE.Vector3(top.x, Ht - 0.1, top.z), r: 0.5 },
    { p: new THREE.Vector3(top.x, Ht + 0.45, top.z), r: 0.58 },
    { p: new THREE.Vector3(top.x, Ht + 0.85, top.z), r: 0.32 },
  ], 10, '#8A6E4C', BARK.DATE, { shade: (t) => 0.8 + 0.25 * t });
  // a few hanging fruit clusters (subtle, muted orange)
  for (let k = 0; k < 4; k++) {
    const a = k * 1.7 + r();
    const sx = top.x + Math.cos(a) * 0.5, sz = top.z + Math.sin(a) * 0.5;
    b.tube([
      { p: new THREE.Vector3(sx, Ht + 0.3, sz), r: 0.05 },
      { p: new THREE.Vector3(sx + Math.cos(a) * 0.35, Ht - 0.1, sz + Math.sin(a) * 0.35), r: 0.2 },
      { p: new THREE.Vector3(sx + Math.cos(a) * 0.42, Ht - 0.55, sz + Math.sin(a) * 0.42), r: 0.17 },
      { p: new THREE.Vector3(sx + Math.cos(a) * 0.45, Ht - 0.8, sz + Math.sin(a) * 0.45), r: 0.03 },
    ], 6, '#B9773A', BARK.FRUIT, { wind: (t) => t * 0.3, shade: () => 0.85 + r() * 0.2 });
  }
  // fronds: four tiers, from upright to drooping, each a V of two leaflet wings
  const C = new THREE.Vector3(top.x, Ht + 0.9, top.z);
  const frondCol = col('#78884F'); // Medjool grey-olive; bluer greens read teal under the sky fill
  const oldCol = col('#8A864E');
  const tiers = [
    { n: 9, el: 64, droop: 0.16, len: 3.7, k: 1.05 },
    { n: 15, el: 34, droop: 0.32, len: 4.5, k: 1.0 },
    { n: 15, el: 5, droop: 0.5, len: 4.7, k: 0.9 },
    { n: 9, el: -28, droop: 0.55, len: 4.3, k: 0.78 },
  ];
  const fr = cellUV('frond');
  const S = 6;
  const p = new THREE.Vector3(), tan = new THREE.Vector3(), side = new THREE.Vector3(), fup = new THREE.Vector3();
  const wing = new THREE.Vector3(), q = new THREE.Vector3(), nb = new THREE.Vector3(), dir = new THREE.Vector3();
  const start = new THREE.Vector3();
  tiers.forEach((tier, ti) => {
    for (let i = 0; i < tier.n; i++) {
      const az = (i / tier.n) * Math.PI * 2 + ti * 0.41 + (r() - 0.5) * 0.3;
      const el = ((tier.el + (r() - 0.5) * 12) * Math.PI) / 180;
      const L = tier.len * (0.92 + r() * 0.14);
      const droop = tier.droop * (0.85 + r() * 0.3);
      dir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
      start.set(top.x + Math.cos(az) * 0.32, Ht + 0.45 + (r() - 0.3) * 0.25 + ti * -0.08, top.z + Math.sin(az) * 0.32);
      const fc = frondCol.clone().lerp(oldCol, ti / 4 + (r() - 0.5) * 0.15);
      const vAng = ((32 + r() * 8) * Math.PI) / 180;
      for (const s of [1, -1]) {
        const base = b.vertexCount;
        for (let k = 0; k <= S; k++) {
          const t = k / S;
          p.copy(start).addScaledVector(dir, L * t).addScaledVector(UP, -droop * L * t * t);
          tan.copy(dir).multiplyScalar(L).addScaledVector(UP, -2 * droop * L * t).normalize();
          side.crossVectors(tan, UP);
          if (side.lengthSq() < 1e-6) side.set(-Math.sin(az), 0, Math.cos(az));
          side.normalize();
          fup.crossVectors(side, tan).normalize();
          wing.copy(side).multiplyScalar(s * Math.cos(vAng)).addScaledVector(fup, Math.sin(vAng));
          const w = 0.7 * (1 - 0.6 * t * t) * (t < 0.14 ? 0.45 + (t / 0.14) * 0.55 : 1);
          q.copy(p).addScaledVector(wing, w);
          const v = fr.v0 + (fr.v1 - fr.v0) * t;
          // bent normal: outward from the crown centre, lifted toward the sky
          const shadeK = tier.k * (0.66 + 0.34 * t) * (0.95 + r() * 0.1);
          const wnd = Math.pow(t, 1.3);
          nb.subVectors(p, C).normalize().addScaledVector(fup, 0.45).addScaledVector(UP, 0.3);
          b.vert(p, nb, fr.u0, v, fc, shadeK, wnd, BARK.LEAF);
          nb.subVectors(q, C).normalize().addScaledVector(fup, 0.45).addScaledVector(UP, 0.3);
          b.vert(q, nb, fr.u1, v, fc, shadeK * 1.05, wnd, BARK.LEAF);
        }
        for (let k = 0; k < S; k++) {
          const a = base + k * 2;
          b.quad(a, a + 1, a + 3, a + 2);
        }
      }
    }
  });
  return b.build(0.8);
}

// ---------------------------------------------------------------- fan palm

function fanBlade(b: PlantBuilder, center: THREE.Vector3, petioleDir: THREE.Vector3, R: number, color: THREE.Color, k: number, crownC: THREE.Vector3, droopK: number): void {
  const f = petioleDir.clone().addScaledVector(UP, 0.45).normalize();
  const s = new THREE.Vector3().crossVectors(f, UP);
  if (s.lengthSq() < 1e-6) s.set(1, 0, 0);
  s.normalize();
  const nb = new THREE.Vector3().crossVectors(s, f).normalize();
  const spokes = 9, th0 = (-104 * Math.PI) / 180, th1 = (104 * Math.PI) / 180;
  const rings = [0.42, 1.0];
  const pt = new THREE.Vector3(), n = new THREE.Vector3();
  const [cu, cv] = fanUV(0, 0);
  const c0 = b.vert(center, nb.clone().add(UP), cu, cv, color, k * 0.75, 0.2, BARK.LEAF);
  const ids: number[][] = [];
  for (const rr of rings) {
    const row: number[] = [];
    for (let i = 0; i < spokes; i++) {
      const th = th0 + ((th1 - th0) * i) / (spokes - 1);
      pt.copy(center)
        .addScaledVector(s, Math.sin(th) * R * rr)
        .addScaledVector(f, Math.cos(th) * R * rr)
        .addScaledVector(nb, -Math.abs(Math.sin(th)) * R * rr * 0.24)
        .addScaledVector(UP, -R * 0.3 * rr * rr * (0.3 + 0.7 * Math.abs(Math.sin(th))) * droopK);
      n.subVectors(pt, crownC).normalize().addScaledVector(nb, 0.5).addScaledVector(UP, 0.25);
      const [u, v] = fanUV(th, rr);
      row.push(b.vert(pt, n, u, v, color, k * (0.78 + 0.25 * rr), 0.2 + 0.8 * rr, BARK.LEAF));
    }
    ids.push(row);
  }
  for (let i = 0; i < spokes - 1; i++) {
    b.tri(c0, ids[0][i], ids[0][i + 1]);
    b.quad(ids[0][i], ids[1][i], ids[1][i + 1], ids[0][i + 1]);
  }
}

function petiole(b: PlantBuilder, a: THREE.Vector3, c: THREE.Vector3, w: number, color: THREE.Color): void {
  const [su, sv] = solidUV();
  const d = new THREE.Vector3().subVectors(c, a);
  const s = new THREE.Vector3().crossVectors(d, UP).normalize().multiplyScalar(w);
  const i0 = b.vert(a.clone().sub(s), UP, su, sv, color, 0.85, 0, BARK.LEAF);
  const i1 = b.vert(a.clone().add(s), UP, su, sv, color, 0.85, 0, BARK.LEAF);
  const i2 = b.vert(c.clone().add(s), UP, su, sv, color, 1, 0.3, BARK.LEAF);
  const i3 = b.vert(c.clone().sub(s), UP, su, sv, color, 1, 0.3, BARK.LEAF);
  b.quad(i0, i1, i2, i3);
}

export function fanPalmGeometry(variant = 0): THREE.BufferGeometry {
  const b = new PlantBuilder();
  const r = rng(211 + variant * 13);
  const Ht = FAN_TRUNK[variant % FAN_TRUNK.length];
  const lean = (r() - 0.5) * 0.5;
  const trunk: { p: THREE.Vector3; r: number }[] = [];
  for (let i = 0; i <= 9; i++) {
    const t = i / 9;
    trunk.push({ p: new THREE.Vector3(Math.sin(t * 1.2) * lean, t * Ht, 0), r: 0.24 + 0.08 * (1 - t) + 0.2 * Math.pow(1 - t, 8) });
  }
  b.tube(trunk, 8, '#8C7C68', BARK.FAN, { shade: (t) => 0.85 + 0.15 * t });
  const top = trunk[trunk.length - 1].p;
  b.tube([
    { p: new THREE.Vector3(top.x, Ht - 1.7, 0), r: 0.26 },
    { p: new THREE.Vector3(top.x, Ht - 0.6, 0), r: 0.46 },
    { p: new THREE.Vector3(top.x, Ht + 0.3, 0), r: 0.6 },
    { p: new THREE.Vector3(top.x, Ht + 0.7, 0), r: 0.3 },
  ], 8, '#6E5842', BARK.FAN, { shade: (t) => 0.75 + 0.3 * t });
  const C = new THREE.Vector3(top.x, Ht + 0.9, 0);
  const green = col('#5E7A44'), dead = col('#7A5E3E'), stalk = col('#7B7650');
  const n = 22;
  const d = new THREE.Vector3(), a = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const az = (i / n) * Math.PI * 2 * 2.618 + r() * 0.3; // golden spread
    const el = ((-30 + (i / n) * 95 + (r() - 0.5) * 20) * Math.PI) / 180;
    d.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    a.set(top.x + Math.cos(az) * 0.25, Ht + 0.6, Math.sin(az) * 0.25);
    const pl = 1.25 + r() * 0.35;
    c.copy(a).addScaledVector(d, pl).addScaledVector(UP, -0.12 * pl);
    petiole(b, a, c, 0.05, stalk);
    const lower = el < 0 ? 0.85 : 1;
    fanBlade(b, c, d, 0.95 + r() * 0.15, green.clone().lerp(col('#8A8A4A'), el < -0.2 ? 0.35 : 0), lower * (0.92 + r() * 0.12), C, 1);
  }
  // a few dead fans hanging under the crown
  for (let i = 0; i < 5; i++) {
    const az = i * 1.25 + r();
    d.set(Math.cos(az) * 0.3, -0.95, Math.sin(az) * 0.3).normalize();
    a.set(top.x + Math.cos(az) * 0.45, Ht + 0.2, Math.sin(az) * 0.45);
    c.copy(a).addScaledVector(d, 0.6);
    fanBlade(b, c, d, 0.85, dead, 0.75, C, 0.3);
  }
  return b.build(0.8);
}

// ---------------------------------------------------------------- broadleaf trees

interface BroadSpec {
  seed: number;
  trunks: number; split: number; lean: number;
  barkId: number; bark: string; leaf: string;
  canopyR: number; canopyY: number; canopyH: number;
  limbs: number; clusters: number; size: number; cell: CellId;
}

function broadleaf(o: BroadSpec): THREE.BufferGeometry {
  const b = new PlantBuilder();
  const r = rng(o.seed);
  const tips: THREE.Vector3[] = [];
  for (let k = 0; k < o.trunks; k++) {
    const a0 = (k / o.trunks) * Math.PI * 2 + r();
    const off = o.trunks > 1 ? 0.18 : 0;
    const base = new THREE.Vector3(Math.cos(a0) * off, 0, Math.sin(a0) * off);
    const sp = new THREE.Vector3(Math.cos(a0) * (off * 2.5 + o.lean), o.split * (0.9 + r() * 0.2), Math.sin(a0) * (off * 2.5 + o.lean));
    const mid = base.clone().lerp(sp, 0.5).add(new THREE.Vector3((r() - 0.5) * 0.25, 0, (r() - 0.5) * 0.25));
    const r0 = o.trunks > 1 ? 0.13 : 0.21;
    b.tube([{ p: base.clone().setY(-0.2), r: r0 * 1.25 }, { p: base, r: r0 * 1.15 }, { p: mid, r: r0 }, { p: sp, r: r0 * 0.85 }], 6, o.bark, o.barkId, { shade: (t) => 0.8 + 0.2 * t });
    const limbs = Math.max(2, Math.round(o.limbs / o.trunks));
    for (let i = 0; i < limbs; i++) {
      const a = a0 + (i / limbs) * Math.PI * 2 + (r() - 0.5) * 0.6;
      const reach = o.canopyR * (0.45 + r() * 0.2);
      const end = new THREE.Vector3(Math.cos(a) * reach, o.canopyY - o.canopyH * (0.1 + r() * 0.3), Math.sin(a) * reach);
      const m1 = sp.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.35 + r() * 0.3, 0));
      b.tube([{ p: sp, r: r0 * 0.7 }, { p: m1, r: r0 * 0.45 }, { p: end, r: r0 * 0.22 }], 5, o.bark, o.barkId, { wind: (t) => t * 0.12 });
      for (let j = 0; j < 2; j++) {
        const a2 = a + (j ? 0.7 : -0.7) + (r() - 0.5) * 0.4;
        const tip = new THREE.Vector3(Math.cos(a2) * o.canopyR * (0.75 + r() * 0.15), o.canopyY + (r() - 0.3) * o.canopyH * 0.6, Math.sin(a2) * o.canopyR * (0.75 + r() * 0.15));
        b.tube([{ p: end, r: r0 * 0.2 }, { p: tip, r: 0.025 }], 4, o.bark, o.barkId, { wind: (t) => 0.12 + t * 0.25 });
        tips.push(tip);
      }
    }
  }
  // leaf clusters: on branch tips and spread over the canopy shell (more on the outside)
  const leafC = col(o.leaf);
  const C = new THREE.Vector3(0, o.canopyY - o.canopyH * 0.15, 0);
  const pos: THREE.Vector3[] = tips.map((t) => t.clone());
  while (pos.length < o.clusters) {
    const a = r() * Math.PI * 2, y = -0.55 + r() * 1.5, f = 0.55 + 0.45 * Math.sqrt(r());
    const h = Math.sqrt(Math.max(0, 1 - Math.min(1, y * y)));
    pos.push(new THREE.Vector3(Math.cos(a) * h * o.canopyR * f, o.canopyY + Math.min(y, 1) * o.canopyH * f, Math.sin(a) * h * o.canopyR * f));
  }
  const rect = cellUV(o.cell);
  const ax = new THREE.Vector3(), ay = new THREE.Vector3(), nrm = new THREE.Vector3(), v = new THREE.Vector3();
  for (const p of pos) {
    const radial = Math.min(1, Math.hypot(p.x / o.canopyR, (p.y - o.canopyY) / o.canopyH));
    const height01 = THREE.MathUtils.clamp((p.y - (o.canopyY - o.canopyH)) / (2 * o.canopyH), 0, 1);
    const ao = 0.6 + 0.42 * THREE.MathUtils.clamp(radial * 0.55 + height01 * 0.55, 0, 1);
    const s = o.size * (0.8 + r() * 0.45);
    const out = new THREE.Vector3(p.x, 0, p.z);
    if (out.lengthSq() < 1e-4) out.set(1, 0, 0);
    out.normalize();
    const yaw0 = Math.atan2(out.z, out.x) + Math.PI / 2 + (r() - 0.5) * 0.6;
    const cards = height01 > 0.6 ? 3 : 2;
    for (let c = 0; c < cards; c++) {
      if (c < 2) {
        const yaw = yaw0 + c * Math.PI / 2;
        ax.set(Math.cos(yaw), 0, Math.sin(yaw));
        ay.set((r() - 0.5) * 0.4, 1, (r() - 0.5) * 0.4).normalize();
      } else {
        // a near-horizontal card fills the crown seen from above
        ax.set(Math.cos(yaw0), 0, Math.sin(yaw0));
        ay.set(-Math.sin(yaw0), 0.35, Math.cos(yaw0)).normalize();
      }
      const flip = r() < 0.5;
      const ids: number[] = [];
      for (const [cu, cv] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
        v.copy(p).addScaledVector(ax, (cu - 0.5) * s).addScaledVector(ay, (cv - 0.45) * s);
        nrm.set(v.x / o.canopyR, ((v.y - C.y) / o.canopyH) * 0.8 + 0.35, v.z / o.canopyR);
        const u = rect.u0 + (rect.u1 - rect.u0) * (flip ? 1 - cu : cu);
        const vv = rect.v0 + (rect.v1 - rect.v0) * cv;
        ids.push(b.vert(v, nrm, u, vv, leafC, ao * (cv ? 1.04 : 0.94) * (0.94 + r() * 0.12), 0.35 + 0.4 * radial + 0.25 * cv, BARK.LEAF));
      }
      b.quad(ids[0], ids[1], ids[2], ids[3]);
    }
  }
  return b.build(0.7);
}

export function paloVerdeTreeGeometry(variant = 0): THREE.BufferGeometry {
  return broadleaf({ seed: 301 + variant * 7, trunks: 3, split: 1.1, lean: 0.25, barkId: BARK.SMOOTH, bark: '#8FA35A', leaf: '#B2BC63',
    canopyR: 3.4 + variant * 0.3, canopyY: 4.3, canopyH: 1.45, limbs: 6, clusters: 54, size: 1.5, cell: 'paloverde' });
}
export function mesquiteGeometry(variant = 0): THREE.BufferGeometry {
  return broadleaf({ seed: 401 + variant * 7, trunks: 1, split: 1.5, lean: 0.35, barkId: BARK.ROUGH, bark: '#4B3B2F', leaf: '#5F7B3E',
    canopyR: 4.4 + variant * 0.3, canopyY: 4.5, canopyH: 1.6, limbs: 5, clusters: 72, size: 1.7, cell: 'mesquite' });
}
export function oliveGeometry(variant = 0): THREE.BufferGeometry {
  return broadleaf({ seed: 501 + variant * 7, trunks: 2, split: 1.5, lean: 0.2, barkId: BARK.ROUGH, bark: '#6F675B', leaf: '#8E9C78',
    canopyR: 3.2 + variant * 0.2, canopyY: 4.0, canopyH: 1.85, limbs: 6, clusters: 74, size: 1.4, cell: 'olive' });
}

// ---------------------------------------------------------------- ground plants

/** Low mounded shrub (Texas sage, lantana, brittlebush type) from crossed cluster cards. */
export function shrubGeometry(variant = 0): THREE.BufferGeometry {
  const b = new PlantBuilder();
  const r = rng(601 + variant * 5);
  const rect = cellUV('shrub');
  const c = col(variant ? '#8E9A7E' : '#6B8550');
  const ax = new THREE.Vector3(), ay = new THREE.Vector3(), v = new THREE.Vector3(), n = new THREE.Vector3();
  const C = new THREE.Vector3(0, 0.15, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + r() * 0.5, d = i === 0 ? 0 : 0.35 + r() * 0.2;
    const p = new THREE.Vector3(Math.cos(a) * d, 0.45 + (i === 0 ? 0.15 : 0), Math.sin(a) * d);
    const s = 0.95 + r() * 0.3;
    for (let k = 0; k < 2; k++) {
      const yaw = a + k * Math.PI / 2;
      ax.set(Math.cos(yaw), 0, Math.sin(yaw));
      ay.set(0, 1, 0);
      const ids: number[] = [];
      for (const [cu, cv] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
        v.copy(p).addScaledVector(ax, (cu - 0.5) * s).addScaledVector(ay, (cv - 0.5) * s * 0.9);
        v.y = Math.max(v.y, 0.02);
        n.subVectors(v, C).multiply(new THREE.Vector3(1, 1.4, 1)).addScaledVector(UP, 0.4);
        const u = rect.u0 + (rect.u1 - rect.u0) * cu, vv = rect.v0 + (rect.v1 - rect.v0) * cv;
        ids.push(b.vert(v, n, u, vv, c, 0.7 + 0.35 * cv, 0.15 + 0.25 * cv, BARK.LEAF));
      }
      b.quad(ids[0], ids[1], ids[2], ids[3]);
    }
  }
  return b.build(0.2);
}

/** Agave rosette: thick pointed blue-grey leaves with a creased midrib and a dark tip spine. */
export function agaveGeometry(variant = 0): THREE.BufferGeometry {
  const b = new PlantBuilder();
  const r = rng(701 + variant * 3);
  const [su, sv] = solidUV();
  const body = col(variant ? '#8AA39A' : '#7C9C99'), margin = col('#B4C2A8'), spine = col('#3E3226');
  const n = 16;
  const dir = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3(), nn = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const inner = i >= 10;
    const az = i * 2.399 + r() * 0.2;
    const el = ((inner ? 62 : 28) + r() * 14) * Math.PI / 180;
    const L = (inner ? 0.75 : 0.95) * (0.9 + r() * 0.2);
    dir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    side.crossVectors(dir, UP).normalize();
    up.crossVectors(side, dir).normalize();
    const base = new THREE.Vector3(Math.cos(az) * 0.06, 0.08, Math.sin(az) * 0.06);
    const rows: number[][] = [];
    const segs = 3;
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      p.copy(base).addScaledVector(dir, L * t).addScaledVector(UP, -0.12 * L * t * t);
      const w = 0.11 * Math.pow(1 - t * 0.85, 0.9);
      const row: number[] = [];
      for (const sd of [-1, 0, 1]) {
        q.copy(p).addScaledVector(side, sd * w).addScaledVector(up, sd === 0 ? w * 0.45 : 0);
        nn.copy(up).addScaledVector(side, sd * 0.5).addScaledVector(dir, 0.15).add(new THREE.Vector3(Math.cos(az), 0.4, Math.sin(az)).multiplyScalar(0.6));
        row.push(b.vert(q, nn, su, sv, sd === 0 ? body : body.clone().lerp(margin, 0.45), 0.8 + 0.25 * t, 0, BARK.AGAVE));
      }
      rows.push(row);
    }
    p.copy(base).addScaledVector(dir, L * 1.12).addScaledVector(UP, -0.12 * L);
    const tip = b.vert(p, up, su, sv, spine, 1, 0, BARK.AGAVE);
    for (let k = 0; k < segs; k++) {
      b.quad(rows[k][0], rows[k + 1][0], rows[k + 1][1], rows[k][1]);
      b.quad(rows[k][1], rows[k + 1][1], rows[k + 1][2], rows[k][2]);
    }
    b.tri(rows[segs][0], tip, rows[segs][1]);
    b.tri(rows[segs][1], tip, rows[segs][2]);
  }
  return b.build(0.1);
}

/**
 * Decomposed-granite planting bed, radius 1 (scaled per instance). The centre is
 * domed 6 cm up and the rim dips 8 cm below grade, so the edge meets the
 * terrain in a clean intersection line instead of z-fighting with it.
 */
export function bedGeometry(variant = 0): THREE.BufferGeometry {
  const b = new PlantBuilder();
  const r = rng(801 + variant);
  const [su, sv] = solidUV();
  const dg = col('#B79A79'), rock = col('#8F857C');
  const seg = 18;
  const centre = b.vert(new THREE.Vector3(0, 0.06, 0), UP, su, sv, dg, 1, 0, BARK.GRAVEL);
  const ring = (rad: number, y: number, k: number) => {
    const ids: number[] = [];
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const wob = 1 + (r() - 0.5) * 0.12;
      ids.push(b.vert(new THREE.Vector3(Math.cos(a) * rad * wob, y, Math.sin(a) * rad * wob), UP, su, sv, dg, k, 0, BARK.GRAVEL));
    }
    return ids;
  };
  const r1 = ring(0.92, 0.035, 0.97), r2 = ring(1.08, -0.08, 0.9);
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    b.tri(centre, r1[j], r1[i]);
    b.quad(r1[i], r1[j], r2[j], r2[i]);
  }
  // a few boulders
  for (let k = 0; k < 3; k++) {
    const g = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
    const a = r() * Math.PI * 2, d = 0.35 + r() * 0.45, s = 0.13 + r() * 0.12;
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const base = b.vertexCount;
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3(pos.getX(i) * s * 1.3, pos.getY(i) * s * 0.7 + 0.05, pos.getZ(i) * s).add(new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d));
      b.vert(v, new THREE.Vector3(nor.getX(i), nor.getY(i), nor.getZ(i)), su, sv, rock, 0.85 + r() * 0.2, 0, BARK.GRAVEL);
    }
    for (let i = 0; i < pos.count; i += 3) b.tri(base + i, base + i + 1, base + i + 2);
    g.dispose();
  }
  return b.build(0.1);
}

// ---------------------------------------------------------------- far impostors

/** Two crossed vertical cards painted with the species' far image; base at y = 0. */
export function impostorGeometry(cell: 'impDate' | 'impFan' | 'impPaloverde' | 'impBroad', tint: [number, number, number] = [1, 1, 1]): THREE.BufferGeometry {
  const b = new PlantBuilder();
  const [W, H] = IMPOSTOR_SIZE[cell];
  const white = new THREE.Color(tint[0], tint[1], tint[2]);
  for (let k = 0; k < 2; k++) {
    const yaw = k * Math.PI / 2 + Math.PI / 4;
    const ax = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
    const out = new THREE.Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
    const ids: number[] = [];
    for (const [cu, cv] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      const p = new THREE.Vector3().addScaledVector(ax, (cu - 0.5) * W).setY(cv * H);
      const n = out.clone().multiplyScalar(0.25).addScaledVector(ax, (cu - 0.5) * 0.6).add(new THREE.Vector3(0, 0.4 + cv * 0.6, 0));
      const [u, v] = cardUV(cell, cu, cv);
      ids.push(b.vert(p, n, u, v, white, 1, cv * 0.25, BARK.IMPOSTOR));
    }
    b.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  return b.build(0.5);
}
