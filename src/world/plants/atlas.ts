import * as THREE from 'three';
import { rng } from '../geom';

/**
 * One 1024 x 1024 foliage atlas, painted on a canvas at start-up (nothing is
 * downloaded). Every plant on campus samples it, so all vegetation shares one
 * material and one draw call.
 *
 * Near-LOD cells (frond, fan, leaf clusters) are painted in light greys: the
 * plant colour comes from vertex colours, so one painted fan serves a green
 * crown and a dead brown skirt alike. Impostor cells (bottom half) are painted
 * in full colour, because a far card has no geometry to carry colour.
 *
 * Alpha handling, from the usual alpha-tested foliage recipe:
 *  - transparent texels get the cell's leaf colour instead of black, so mips do
 *    not grow dark fringes;
 *  - the mip chain is built here with per-cell alpha-coverage preservation
 *    (alpha rescaled so the same fraction of texels passes the alpha test at
 *    every level), so far canopies do not thin out and vanish
 *    (I. Castano, "Computing alpha mipmaps", 2010);
 *  - the material uses alphaToCoverage, which softens the cut-out edges when
 *    MSAA is on and falls back to a plain alpha test when it is not.
 *
 * Plant facts used for the painting (pages opened 2026-12-14):
 *  - Date palm: pinnate fronds up to 5-7 m, leaflets in a V along the midrib,
 *    blue-green to grey-green, diamond leaf-scar pattern on the trunk, orange
 *    fruit masses. https://ask.ifas.ufl.edu/publication/FR314/pdf ,
 *    https://apps.cals.arizona.edu/arboretum/taxon.aspx?id=207
 *  - Mexican fan palm: slender trunk, bright shiny fan leaves with drooping
 *    tips. https://www.asu.edu/lib/camartin/plants/Plant%20html%20files/washingtoniarobusta.html
 */
export const ATLAS_SIZE = 1024;

export type CellId =
  | 'frond' | 'fan' | 'solid'
  | 'paloverde' | 'mesquite' | 'olive' | 'shrub'
  | 'impDate' | 'impFan' | 'impPaloverde' | 'impBroad';

/** Canvas pixel rects [x, y, w, h], y down. */
export const CELLS: Record<CellId, readonly [number, number, number, number]> = {
  frond: [0, 0, 128, 1024],
  fan: [128, 0, 384, 384],
  solid: [128, 384, 384, 128],
  paloverde: [512, 0, 256, 256],
  mesquite: [768, 0, 256, 256],
  olive: [512, 256, 256, 256],
  shrub: [768, 256, 256, 256],
  impDate: [128, 512, 224, 512],
  impFan: [352, 512, 224, 512],
  impPaloverde: [576, 512, 224, 512],
  impBroad: [800, 512, 224, 512],
};

/** Impostor card sizes in metres (width, height) at instance scale 1; the paintings use the same frame. */
export const IMPOSTOR_SIZE: Record<'impDate' | 'impFan' | 'impPaloverde' | 'impBroad', readonly [number, number]> = {
  impDate: [10.5, 11.5],
  impFan: [5.5, 19.5],
  impPaloverde: [8.2, 7.2],
  impBroad: [9.6, 7.4],
};

export interface UVRect { u0: number; v0: number; u1: number; v1: number }

/** GL uv rect of a cell (v0 = bottom of the painted cell), inset by `insetPx` texels. */
export function cellUV(id: CellId, insetPx = 1.5): UVRect {
  const [x, y, w, h] = CELLS[id];
  const s = ATLAS_SIZE;
  return { u0: (x + insetPx) / s, u1: (x + w - insetPx) / s, v0: 1 - (y + h - insetPx) / s, v1: 1 - (y + insetPx) / s };
}

/** Fan-leaf painting frame: centre and radius inside the fan cell (canvas px). */
const FAN_C = { x: 192, y: 0.6 * 384, r: 0.46 * 384 };
/** uv of a point on the painted fan: theta from straight up (radians, +right), r in 0..1. */
export function fanUV(theta: number, r: number): [number, number] {
  const [cx0, cy0] = CELLS.fan;
  const px = cx0 + FAN_C.x + Math.sin(theta) * r * FAN_C.r;
  const py = cy0 + FAN_C.y - Math.cos(theta) * r * FAN_C.r;
  return [px / ATLAS_SIZE, 1 - py / ATLAS_SIZE];
}

/** uv of the opaque white block that bark and other solid parts sample. */
export function solidUV(): [number, number] {
  const r = cellUV('solid', 8);
  return [(r.u0 + r.u1) / 2, (r.v0 + r.v1) / 2];
}

// ---------------------------------------------------------------- painting

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function grey(v: number, a = 1): string {
  const c = Math.max(0, Math.min(255, Math.round(v)));
  return `rgba(${c},${c},${c},${a})`;
}

function shade(hex: string, k: number, jitter = 0): string {
  // canvas wants sRGB components: parse the hex directly (THREE.Color would hand back linear values)
  const n = parseInt(hex.replace('#', ''), 16);
  const f = (x: number) => Math.max(0, Math.min(255, Math.round(x * k + jitter)));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Narrow lanceolate leaf from (x,y) along angle a (radians, 0 = +x), length len, max width w. */
function leaf(ctx: Ctx, x: number, y: number, a: number, len: number, w: number, bend = 0): void {
  const ca = Math.cos(a), sa = Math.sin(a);
  const px = -sa, py = ca;
  const tx = x + ca * len, ty = y + sa * len;
  const mx = x + ca * len * 0.45 + px * bend, my = y + sa * len * 0.45 + py * bend;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(mx + px * w, my + py * w, tx, ty);
  ctx.quadraticCurveTo(mx - px * w, my - py * w, x, y);
  ctx.fill();
}

function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number, rot: number): void {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(rx, 0.5), Math.max(ry, 0.5), rot, 0, Math.PI * 2);
  ctx.fill();
}

/** Half of a date-palm frond: rachis along the left edge, leaflets angled toward the tip. Base at the bottom. */
function paintFrond(ctx: Ctx): void {
  const [x0, y0, w, h] = CELLS.frond;
  const r = rng(11);
  // leaflets in two layers at different angles, like the V-ranked Phoenix leaflets
  const n = 96;
  for (let layer = 0; layer < 2; layer++) {
    for (let i = 0; i < n; i++) {
      const t = (i + r() * 0.6) / n; // 0 base .. 1 tip
      const y = y0 + h - 4 - t * (h - 10);
      const spine = t < 0.16;
      const taper = 1 - Math.pow(Math.max(0, (t - 0.62) / 0.38), 1.6) * 0.72;
      const len = spine ? 24 + t * 160 : (150 + r() * 40) * taper;
      // angle from the rachis (vertical): leaflets point toward the tip (up = -y)
      const ang = (layer ? 28 : 46) + r() * 10 - (spine ? 10 : 0);
      const a = -Math.PI / 2 + (ang * Math.PI) / 180; // canvas angle: -90deg is up, add toward +x
      ctx.fillStyle = grey(spine ? 175 + r() * 25 : 200 + r() * 50 - layer * 18);
      leaf(ctx, x0 + 3, y, a, Math.min(len, (w - 6) / Math.sin((ang * Math.PI) / 180)), spine ? 1.3 : 3.2 + r() * 1.2, (r() - 0.5) * 6);
    }
  }
  // rachis
  ctx.fillStyle = grey(235);
  ctx.beginPath();
  ctx.moveTo(x0, y0 + h);
  ctx.lineTo(x0 + 7, y0 + h);
  ctx.lineTo(x0 + 2, y0 + 4);
  ctx.lineTo(x0, y0 + 4);
  ctx.fill();
}

/** Costapalmate fan: pleated solid inner blade, split tapering segment tips outside. */
function paintFan(ctx: Ctx): void {
  const [x0, y0] = CELLS.fan;
  const cx = x0 + FAN_C.x, cy = y0 + FAN_C.y, R = FAN_C.r;
  const r = rng(23);
  const seg = 46, th0 = (-108 * Math.PI) / 180, th1 = (108 * Math.PI) / 180;
  const P = (th: number, rr: number): [number, number] => [cx + Math.sin(th) * rr, cy - Math.cos(th) * rr];
  for (let i = 0; i < seg; i++) {
    const a = th0 + ((th1 - th0) * i) / seg, b = th0 + ((th1 - th0) * (i + 1)) / seg, m = (a + b) / 2;
    // pleat: alternate light and dark halves
    for (const [s0, s1, v] of [[a, m, 228], [m, b, 196]] as [number, number, number][]) {
      ctx.fillStyle = grey(v + r() * 14);
      ctx.beginPath();
      ctx.moveTo(...P(s0, R * 0.05));
      ctx.lineTo(...P(s0, R * 0.64));
      ctx.lineTo(...P(s1, R * 0.64));
      ctx.lineTo(...P(s1, R * 0.05));
      ctx.fill();
    }
    // free segment tip with a split, tapering to a point
    const tipR = R * (0.9 + r() * 0.1);
    const jig = (r() - 0.5) * 0.04;
    ctx.fillStyle = grey(212 + r() * 22);
    ctx.beginPath();
    ctx.moveTo(...P(a + 0.004, R * 0.62));
    ctx.lineTo(...P(m + jig - 0.006, tipR));
    ctx.lineTo(...P(m + jig + 0.006, tipR * 0.97));
    ctx.lineTo(...P(b - 0.004, R * 0.62));
    ctx.fill();
  }
  // hastula (darker centre where the petiole meets the blade)
  ctx.fillStyle = grey(170);
  ellipse(ctx, cx, cy, R * 0.07, R * 0.05, 0);
}

/** A leaf cluster card: twigs from the bottom centre, leaves along them, roughly round silhouette. */
function paintCluster(ctx: Ctx, id: CellId, kind: 'tiny' | 'pinnate' | 'lance' | 'round', seed: number): void {
  const [x0, y0, w, h] = CELLS[id];
  const r = rng(seed);
  const cx = x0 + w / 2, cy = y0 + h / 2;
  const inside = (x: number, y: number) => Math.hypot(x - cx, (y - cy) * 1.05) < w * 0.47;
  if (kind === 'round') {
    // dense shrub mass: many small rounded leaves, a few pale flower dots
    for (let i = 0; i < 900; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * w * 0.45;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d * 0.95;
      ctx.fillStyle = grey(165 + r() * 80 + (1 - d / (w * 0.45)) * -20);
      ellipse(ctx, x, y, 4 + r() * 3, 2.6 + r() * 2, r() * Math.PI);
    }
    for (let i = 0; i < 40; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * w * 0.42;
      ctx.fillStyle = grey(255);
      ellipse(ctx, cx + Math.cos(a) * d, cy + Math.sin(a) * d, 2.2, 2.2, 0);
    }
    return;
  }
  // twig skeleton
  const twigs: [number, number, number, number, number][] = []; // x, y, angle, length, width
  const main = -Math.PI / 2 + (r() - 0.5) * 0.4;
  twigs.push([cx, y0 + h - 4, main, h * 0.85, 3]);
  const side = kind === 'tiny' ? 9 : kind === 'pinnate' ? 7 : 8;
  for (let i = 0; i < side; i++) {
    const t = 0.15 + (i / side) * 0.7;
    const bx = cx + Math.cos(main) * h * 0.85 * t, by = y0 + h - 4 + Math.sin(main) * h * 0.85 * t;
    const a = main + (i % 2 ? 1 : -1) * (0.6 + r() * 0.5);
    twigs.push([bx, by, a, (0.3 + r() * 0.25) * h * (1 - Math.abs(t - 0.45)), 1.6]);
  }
  for (const [x, y, a, len, tw] of twigs) {
    ctx.strokeStyle = grey(150);
    ctx.lineWidth = tw;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    ctx.stroke();
    const step = kind === 'tiny' ? 5 : kind === 'pinnate' ? 13 : 7;
    for (let d = 8; d < len; d += step) {
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
      for (const s of [1, -1]) {
        if (kind === 'tiny') {
          // palo verde: slender green twiglets with tiny leaflets, very airy
          const la = a + s * (0.9 + r() * 0.4), ll = 10 + r() * 14;
          ctx.strokeStyle = grey(185 + r() * 40);
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(px, py);
          const ex = px + Math.cos(la) * ll, ey = py + Math.sin(la) * ll;
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.fillStyle = grey(205 + r() * 45);
          for (let k = 3; k < ll; k += 3.2) if (inside(px + Math.cos(la) * k, py + Math.sin(la) * k)) ellipse(ctx, px + Math.cos(la) * k, py + Math.sin(la) * k, 1.9, 1.2, la);
        } else if (kind === 'pinnate') {
          // mesquite: bipinnate pinnae with many small leaflet pairs
          const la = a + s * (0.75 + r() * 0.3), ll = 26 + r() * 16;
          for (let k = 3; k < ll; k += 3.4) {
            const qx = px + Math.cos(la) * k, qy = py + Math.sin(la) * k;
            if (!inside(qx, qy)) continue;
            for (const s2 of [1, -1]) {
              ctx.fillStyle = grey(175 + r() * 70);
              leaf(ctx, qx, qy, la + s2 * 1.2, 7 + r() * 2.5, 1.5);
            }
          }
        } else {
          // olive: narrow lanceolate leaves, two-tone (silvery undersides)
          const la = a + s * (0.45 + r() * 0.5);
          if (!inside(px, py)) continue;
          ctx.fillStyle = r() < 0.4 ? grey(232 + r() * 23) : grey(170 + r() * 40);
          leaf(ctx, px, py, la, 20 + r() * 10, 3.4 + r(), (r() - 0.5) * 4);
        }
      }
    }
  }
}

/** Map metres in an impostor frame (x centred, y up from the ground) to canvas px. */
function frame(id: keyof typeof IMPOSTOR_SIZE) {
  const [x0, y0, w, h] = CELLS[id];
  const [W, H] = IMPOSTOR_SIZE[id];
  return {
    X: (xm: number) => x0 + (xm / W + 0.5) * w,
    Y: (ym: number) => y0 + h - (ym / H) * h,
    sx: w / W, sy: h / H,
  };
}

function paintImpostorDate(ctx: Ctx): void {
  const f = frame('impDate');
  const r = rng(31);
  const Ht = 6.9;
  // trunk with diamond hatching
  ctx.fillStyle = shade('#7A6248', 1);
  ctx.beginPath();
  ctx.moveTo(f.X(-0.45), f.Y(0)); ctx.lineTo(f.X(0.45), f.Y(0)); ctx.lineTo(f.X(0.38), f.Y(Ht)); ctx.lineTo(f.X(-0.38), f.Y(Ht));
  ctx.fill();
  ctx.strokeStyle = shade('#7A6248', 0.6);
  ctx.lineWidth = 1;
  for (let y = 0.3; y < Ht; y += 0.32) {
    ctx.beginPath(); ctx.moveTo(f.X(-0.4), f.Y(y)); ctx.lineTo(f.X(0.4), f.Y(y + 0.25)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(f.X(0.4), f.Y(y)); ctx.lineTo(f.X(-0.4), f.Y(y + 0.25)); ctx.stroke();
  }
  // fronds: back (dark) to front (light), arching under gravity, leaflets as ticks
  const fronds: { az: number; el: number; depth: number }[] = [];
  for (let i = 0; i < 44; i++) fronds.push({ az: r() * Math.PI * 2, el: -0.6 + r() * 1.7, depth: r() });
  fronds.sort((a, b) => a.depth - b.depth);
  for (const fr of fronds) {
    const L = 4.2 + r() * 0.5;
    const dirX = Math.cos(fr.az) * Math.cos(fr.el), dirY = Math.sin(fr.el);
    const droop = 0.3 + (1 - (fr.el + 0.6) / 1.7) * 0.35;
    const k = 0.62 + fr.depth * 0.45;
    const col = shade('#6E8A5F', k);
    let px = 0, py = Ht + 0.4;
    for (let s = 1; s <= 12; s++) {
      const t = s / 12;
      const x = dirX * L * t, y = Ht + 0.4 + dirY * L * t - droop * L * t * t;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(f.X(px), f.Y(py)); ctx.lineTo(f.X(x), f.Y(y)); ctx.stroke();
      // leaflets
      const tl = 0.55 * (1 - t * 0.6) * (t < 0.12 ? 0.4 : 1);
      ctx.lineWidth = 1.2;
      for (const sd of [1, -1]) {
        ctx.beginPath();
        ctx.moveTo(f.X(x), f.Y(y));
        ctx.lineTo(f.X(x + sd * tl * 0.55 + dirX * tl * 0.3), f.Y(y - tl * 0.75 + 0.1));
        ctx.stroke();
      }
      px = x; py = y;
    }
  }
}

function paintImpostorFan(ctx: Ctx): void {
  const f = frame('impFan');
  const r = rng(37);
  const Ht = 16.2;
  ctx.fillStyle = shade('#8C7C68', 1);
  ctx.beginPath();
  ctx.moveTo(f.X(-0.5), f.Y(0)); ctx.lineTo(f.X(0.5), f.Y(0)); ctx.lineTo(f.X(0.25), f.Y(Ht)); ctx.lineTo(f.X(-0.25), f.Y(Ht));
  ctx.fill();
  // trimmed boot collar
  ctx.fillStyle = shade('#6E5842', 1);
  ctx.beginPath();
  ctx.moveTo(f.X(-0.3), f.Y(Ht - 1.6)); ctx.lineTo(f.X(0.3), f.Y(Ht - 1.6)); ctx.lineTo(f.X(0.65), f.Y(Ht + 0.3)); ctx.lineTo(f.X(-0.65), f.Y(Ht + 0.3));
  ctx.fill();
  // fans: small wedges around the crown
  for (let i = 0; i < 26; i++) {
    const az = r() * Math.PI * 2, el = -0.5 + r() * 1.6;
    const d = 1.2 + r() * 0.5;
    const cx = Math.cos(az) * Math.cos(el) * d, cy = Ht + 0.7 + Math.sin(el) * d;
    const R = 0.85 + r() * 0.2;
    const a0 = Math.atan2(Math.sin(el), Math.cos(az) * Math.cos(el));
    ctx.fillStyle = shade('#5E7A44', 0.7 + r() * 0.45);
    ctx.beginPath();
    ctx.moveTo(f.X(cx), f.Y(cy));
    for (let k = 0; k <= 8; k++) {
      const a = a0 - 1.5 + (3 * k) / 8;
      const rr = R * (0.85 + 0.15 * (k % 2));
      ctx.lineTo(f.X(cx + Math.cos(a) * rr), f.Y(cy + Math.sin(a) * rr * 0.8));
    }
    ctx.fill();
  }
}

function paintImpostorCanopy(ctx: Ctx, id: 'impPaloverde' | 'impBroad', o: { trunks: number; bark: string; leaf: string; cy: number; rx: number; ry: number; dots: number; dot: number; seed: number }): void {
  const f = frame(id);
  const r = rng(o.seed);
  ctx.strokeStyle = shade(o.bark, 1);
  for (let i = 0; i < o.trunks; i++) {
    const bx = (i - (o.trunks - 1) / 2) * 0.35;
    ctx.lineWidth = 0.32 * f.sx;
    ctx.beginPath(); ctx.moveTo(f.X(bx), f.Y(0));
    const split = 1.4;
    ctx.lineTo(f.X(bx * 1.5), f.Y(split)); ctx.stroke();
    for (let k = 0; k < 3; k++) {
      ctx.lineWidth = 0.14 * f.sx;
      ctx.beginPath(); ctx.moveTo(f.X(bx * 1.5), f.Y(split));
      ctx.lineTo(f.X(bx + (k - 1) * o.rx * 0.5 + (r() - 0.5)), f.Y(o.cy - o.ry * 0.2 + r()));
      ctx.stroke();
    }
  }
  // canopy: shaded stamps, darker low and inside, lighter top
  for (let i = 0; i < o.dots; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r());
    const x = Math.cos(a) * d * o.rx, y = o.cy + Math.sin(a) * d * o.ry;
    const lit = 0.62 + 0.4 * ((y - (o.cy - o.ry)) / (2 * o.ry)) + (r() - 0.5) * 0.18;
    ctx.fillStyle = shade(o.leaf, lit);
    ellipse(ctx, f.X(x), f.Y(y), o.dot * f.sx * (0.7 + r() * 0.6), o.dot * f.sy * 0.6 * (0.7 + r() * 0.6), r() * 3);
  }
}

/** Fill transparent texels with the average opaque colour of their cell (kills dark mip fringes). */
function bleed(px: Uint8ClampedArray): void {
  for (const id of Object.keys(CELLS) as CellId[]) {
    const [x0, y0, w, h] = CELLS[id];
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const i = (y * ATLAS_SIZE + x) * 4;
      if (px[i + 3] > 128) { r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; }
    }
    if (!n) continue;
    r /= n; g /= n; b /= n;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const i = (y * ATLAS_SIZE + x) * 4;
      if (px[i + 3] < 8) { px[i] = r; px[i + 1] = g; px[i + 2] = b; }
    }
  }
}

/** Box-filtered mip chain with per-cell alpha-coverage preservation. `rgba` rows run bottom-up (GL order). */
export function buildMips(rgba: Uint8Array, size: number, alphaRef: number): { data: Uint8Array; width: number; height: number }[] {
  const ref = alphaRef * 255;
  const rects = (Object.values(CELLS) as (readonly [number, number, number, number])[]).map(([x, y, w, h]) => [x, size - (y + h), w, h] as const); // to GL rows
  const coverage = (d: Uint8Array, s: number, rx: number, ry: number, rw: number, rh: number, scale: number) => {
    let n = 0, c = 0;
    for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) { n++; if (d[(y * s + x) * 4 + 3] * scale >= ref) c++; }
    return n ? c / n : 0;
  };
  const target = rects.map(([x, y, w, h]) => coverage(rgba, size, x, y, w, h, 1));
  const levels = [{ data: rgba, width: size, height: size }];
  let prev = rgba, ps = size, lvl = 0;
  while (ps > 1) {
    const s = ps >> 1;
    lvl++;
    const d = new Uint8Array(s * s * 4);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const o = (y * s + x) * 4;
      const a = ((2 * y) * ps + 2 * x) * 4, b = a + 4, c = a + ps * 4, e = c + 4;
      for (let k = 0; k < 4; k++) d[o + k] = (prev[a + k] + prev[b + k] + prev[c + k] + prev[e + k] + 2) >> 2;
    }
    // rescale alpha per cell so the alpha-tested area stays constant
    const f = size / s;
    if (s >= 8) rects.forEach(([x, y, w, h], i) => {
      const rx = Math.floor(x / f), ry = Math.floor(y / f), rw = Math.max(1, Math.floor(w / f)), rh = Math.max(1, Math.floor(h / f));
      if (target[i] <= 0 || target[i] >= 0.999) return;
      let lo = 0.5, hi = 4;
      for (let it = 0; it < 9; it++) {
        const mid = (lo + hi) / 2;
        if (coverage(d, s, rx, ry, rw, rh, mid) < target[i]) lo = mid; else hi = mid;
      }
      const k = (lo + hi) / 2;
      for (let yy = ry; yy < ry + rh; yy++) for (let xx = rx; xx < rx + rw; xx++) {
        const o = (yy * s + xx) * 4 + 3;
        d[o] = Math.min(255, Math.round(d[o] * k));
      }
    });
    levels.push({ data: d, width: s, height: s });
    prev = d; ps = s;
  }
  void lvl;
  return levels;
}

function makeCanvas(): { ctx: Ctx; read: () => Uint8ClampedArray } | null {
  const S = ATLAS_SIZE;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx) return { ctx, read: () => ctx.getImageData(0, 0, S, S).data };
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(S, S);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (ctx) return { ctx, read: () => ctx.getImageData(0, 0, S, S).data };
  }
  return null;
}

let cached: THREE.Texture | null = null;

/**
 * The shared foliage atlas (painted once). Without a canvas (unit tests in
 * Node) it returns a tiny opaque white texture so geometry code still runs.
 */
export function foliageAtlas(alphaTest = 0.42): THREE.Texture {
  if (cached) return cached;
  const cv = makeCanvas();
  if (!cv) {
    const t = new THREE.DataTexture(new Uint8Array(4 * 4 * 4).fill(255), 4, 4, THREE.RGBAFormat);
    t.needsUpdate = true;
    cached = t;
    return t;
  }
  const { ctx } = cv;
  ctx.clearRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);
  ctx.lineCap = 'round';
  paintFrond(ctx);
  paintFan(ctx);
  {
    const [x, y, w, h] = CELLS.solid;
    ctx.fillStyle = grey(255);
    ctx.fillRect(x, y, w, h);
  }
  paintCluster(ctx, 'paloverde', 'tiny', 41);
  paintCluster(ctx, 'mesquite', 'pinnate', 43);
  paintCluster(ctx, 'olive', 'lance', 47);
  paintCluster(ctx, 'shrub', 'round', 53);
  paintImpostorDate(ctx);
  paintImpostorFan(ctx);
  paintImpostorCanopy(ctx, 'impPaloverde', { trunks: 3, bark: '#8FA35A', leaf: '#A6B45F', cy: 4.3, rx: 3.6, ry: 1.7, dots: 1500, dot: 0.13, seed: 61 });
  paintImpostorCanopy(ctx, 'impBroad', { trunks: 1, bark: '#4B3B2F', leaf: '#6E8250', cy: 4.4, rx: 4.3, ry: 1.9, dots: 1300, dot: 0.17, seed: 67 });

  const px = cv.read();
  bleed(px);
  // flip rows into GL order (row 0 = bottom)
  const S = ATLAS_SIZE;
  const rgba = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) rgba.set(px.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), y * S * 4);
  const mips = buildMips(rgba, S, alphaTest);
  const tex = new THREE.DataTexture(rgba, S, S, THREE.RGBAFormat);
  tex.mipmaps = mips as unknown as THREE.DataTexture['mipmaps'];
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  tex.name = 'foliage-atlas';
  cached = tex;
  return tex;
}
