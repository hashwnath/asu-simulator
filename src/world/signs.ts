import * as THREE from 'three';
import { patch } from '../engine/materials';
import { edgeFrames, isReplacedByLandmark, type BuildingRecord, type Frame, type ResolvedLandmark } from './buildings';
import { centroid, closestOnSegment, pointInPolygon, polyAABB, polygonArea, type AABB, type Poly } from './geom';
import type { PathRecord } from './paths';
import type { CollisionWorld } from '../player/collision';

/**
 * Building signage, all from one canvas text atlas drawn at load (Inter, no logo artwork):
 *  - monument: low ASU building-name signs (charcoal panel, white name, gold rule) beside the
 *    footpath nearest each named campus building. One merged mesh.
 *  - letters: free-standing channel letters, cut out of the atlas: lit tenant names on the
 *    Marina Heights towers north of the butte (red State Farm, blue Carvana) and pale metal
 *    letters on a few campus venues. One merged mesh that glows with the night uniform.
 * Two draw calls for every sign on the map. Research and sources: docs/signs-research.md.
 */

// ---------------------------------------------------------------------------------------------
// What goes where
// ---------------------------------------------------------------------------------------------

export interface LetterSpec {
  /** OSM `name` of the building it is mounted on */
  osm: string;
  text: string;
  /** face colour (sRGB hex) */
  color: string;
  /** cap height of the letters (m) */
  cap: number;
  /** 0 = unlit metal letters, 1 = internally lit faces */
  glow: number;
  /** 'ends': the two short ends of the tower top (Marina Heights sign package); 'road': the long face nearest a road */
  mount: 'ends' | 'road';
}

/**
 * Rooftop tenant signs north of the butte. Plain text in the tenant's colour, never the logo.
 * State Farm: the Marina Heights sign package (City of Tempe) puts internally lit channel letters
 * up to 10 ft tall at the squared-off ends of each tower's penthouse, max two per building, red LED.
 * Carvana: subleased Building A / "Building 1" at 300 E Rio Salado Pkwy (Marina Heights) in 2019.
 */
export const ROOFTOP_SIGNS: LetterSpec[] = [
  { osm: 'Marina Heights Building #1', text: 'Carvana', color: '#00AED9', cap: 3.0, glow: 1, mount: 'ends' },
  { osm: 'Marina Heights Building #2', text: 'State Farm', color: '#E31837', cap: 3.0, glow: 1, mount: 'ends' },
  { osm: 'Marina Heights Building #4', text: 'State Farm', color: '#E31837', cap: 3.0, glow: 1, mount: 'ends' },
  { osm: 'Marina Heights Building #5', text: 'State Farm', color: '#E31837', cap: 3.0, glow: 1, mount: 'ends' },
];

/** Wall-mounted metal letters on big campus venues (name on the street face, softly halo-lit at night). */
export const WALL_LETTERS: LetterSpec[] = [
  { osm: 'Mullett Arena', text: 'Mullett Arena', color: '#E8E8E8', cap: 1.3, glow: 0.08, mount: 'road' },
  { osm: 'Sun Devil Fitness Complex', text: 'Sun Devil Fitness Complex', color: '#E8E8E8', cap: 1.0, glow: 0.08, mount: 'road' },
];

/** Landmarks whose module stands where the OSM footprint is and which carry a monument sign. */
const LANDMARK_SIGNS: Partial<Record<string, string>> = {
  oldMain: 'Old Main', hayden: 'Hayden Library', memorialUnion: 'Memorial Union', gammage: 'ASU Gammage', biodesign: 'Biodesign Institute',
};

/** OSM name -> the name as signed (abbreviations, stray spaces). */
const DISPLAY: Record<string, string> = {
  'Ira D . Payne Educational Hall': 'Ira D. Payne Educational Hall',
  'H B Farmer Education Building': 'H.B. Farmer Education Building',
  'Sch. Human Ev. Soc. Chg': 'School of Human Evolution and Social Change',
  'Sun Devil Campus Stores - Tempe Campus': 'Sun Devil Campus Stores',
  'Grady Gammage Memorial Auditorium': 'ASU Gammage',
  'Greek Leadership Village - BLDG C': 'Greek Leadership Village C',
};

/** Wings of one complex share a single sign (the real ones are signed per complex at its main walk). */
const COMPLEX: [RegExp, string][] = [
  [/^Physical Science [A-H] Wing$/, 'Physical Sciences Center'],
  [/^Life Sciences ([A-E]-Wing|Center)$/, 'Life Sciences Center'],
  [/^Interdisciplinary [AB] Wing$/, 'Interdisciplinary Building'],
  [/^Business Administration( C Wing)?$/, 'Business Administration'],
];

export function displayName(osm: string): string {
  return DISPLAY[osm] ?? osm.replace(/\s+/g, ' ').trim();
}

/** Short form for the minimap. */
export function shortName(name: string): string {
  return name
    .replace(/Interdisciplinary Science and Technology Building \(ISTB\)/, 'ISTB')
    .replace(/ (Building|Center|Hall)$/, '')
    .replace(/^(.{22}).+$/, '$1…');
}

const ASU_WORDS = /\b(hall|wing|building|center|library|lecture|classroom|institute|commons|engineering|sciences?|psychology|music|art|design|education|chapel|theatre|pavilion|union|fitness|arena|complex|club|annex|dome|gymnastics|wrestling|aquatic|stores|house|plant|facility|performance|village|towers|walton|istb|wexler|goldwater|sonora|manzanita|palo verde|tooker|weatherup|studies|writers|honors)\b/i;
const NOT_ASU = /parking|garage|tempe (police|city|community|towne|mission)|city of tempe|union tempe|university house|university gateway|university inn|mirabella|marina heights|hayden (ferry|square|flour|silos)|edgewater|bridgeview|hotel|\binn\b|westin|omni|hilton|moxy|apartments|condominium|church|methodist|lutheran|newman|islamic|religion|congregational|moeur house|birchett|elias|post office|national guard|transportation|orchidhouse|centerpoint|canopy|sports performance|equipment yard|central plant|chiller|heat & power|university towers|north locker|golf|\bbbts\b|\balber\b|\brpf\b|towne centre|cowden|bike co-op|ramada|vista del sol|villas|greek leadership|family studies|piedmont|annex|warehouse/i;

/** True for named ASU academic / student buildings that would carry a building-name sign. */
export function isAsuBuilding(name: string, area: number): boolean {
  if (!ASU_WORDS.test(name) || NOT_ASU.test(name)) return false;
  return area >= 450 || /chapel|writers/i.test(name);
}

// ---------------------------------------------------------------------------------------------
// Plan (pure: no DOM, no three)
// ---------------------------------------------------------------------------------------------

export interface MonumentSign {
  name: string;
  buildingId: string;
  x: number; z: number;
  /** ground under the plinth (lowest corner) */
  y: number;
  /** outward unit normal of the face (toward the path) */
  nx: number; nz: number;
  /** distance to the nearest footpath centreline (m), Infinity if none within reach */
  pathDist: number;
}

export interface LetterSign {
  text: string;
  color: string;
  glow: number;
  buildingId: string;
  /** centre of the letter band on the wall (just proud of it) */
  x: number; y: number; z: number;
  nx: number; nz: number;
  cap: number;
  /** building top (m) */
  top: number;
}

export interface BuildingLabel {
  name: string;
  short: string;
  asu: boolean;
  poly: Poly;
  aabb: AABB;
  cx: number; cz: number;
  area: number;
}

export interface SignPlan {
  monuments: MonumentSign[];
  letters: LetterSign[];
  labels: BuildingLabel[];
}

export interface SignInput {
  buildings: BuildingRecord[];
  landmarks: ResolvedLandmark[];
  paths: PathRecord[];
  heightAt: (x: number, z: number) => number;
  /** footprint test (buildings, landmarks, earlier signs) */
  blocked: (x: number, z: number, r: number) => boolean;
}

/** Monument sign size (m): panel face, panel depth, plinth. */
export const MONUMENT = { faceW: 2.4, faceH: 0.8, depth: 0.26, plinthW: 2.7, plinthD: 0.62, plinthH: 0.28 } as const;

const FOOT_KINDS = new Set(['footway', 'path', 'pedestrian', 'palmwalk', 'cycleway']);

interface Seg { ax: number; az: number; bx: number; bz: number; half: number; foot: boolean }

/** Uniform grid of path segments for nearest-path queries. */
class SegGrid {
  private cells = new Map<string, Seg[]>();
  constructor(paths: PathRecord[], private size = 24) {
    for (const p of paths) {
      const foot = FOOT_KINDS.has(p.kind);
      for (let i = 0; i + 1 < p.pts.length; i++) {
        const [ax, az] = p.pts[i], [bx, bz] = p.pts[i + 1];
        const s: Seg = { ax, az, bx, bz, half: p.width / 2, foot };
        const x0 = Math.floor(Math.min(ax, bx) / size), x1 = Math.floor(Math.max(ax, bx) / size);
        const z0 = Math.floor(Math.min(az, bz) / size), z1 = Math.floor(Math.max(az, bz) / size);
        for (let i2 = x0; i2 <= x1; i2++) for (let j = z0; j <= z1; j++) {
          const k = `${i2},${j}`;
          (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(s);
        }
      }
    }
  }
  /** Nearest footpath centreline distance, and whether (x, z) stands on any path or road (with margin). */
  probe(x: number, z: number, reach: number): { foot: number; onWay: boolean } {
    let foot = Infinity, onWay = false;
    const r = Math.ceil(reach / this.size);
    const ci = Math.floor(x / this.size), cj = Math.floor(z / this.size);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      for (const s of this.cells.get(`${i},${j}`) ?? []) {
        const [px, pz] = closestOnSegment(x, z, s.ax, s.az, s.bx, s.bz);
        const d = Math.hypot(x - px, z - pz);
        if (d < s.half + (s.foot ? 0.7 : 1.6)) onWay = true;
        if (s.foot && d < foot) foot = d;
      }
    }
    return { foot, onWay };
  }
}

function groundOf(poly: Poly, heightAt: (x: number, z: number) => number): number {
  let g = Infinity;
  for (const [x, z] of poly) g = Math.min(g, heightAt(x, z));
  return g;
}

/** Plinth corners of a monument sign at (x, z) facing (nx, nz). */
export function monumentFootprint(x: number, z: number, nx: number, nz: number): Poly {
  const rx = nz, rz = -nx, hw = MONUMENT.plinthW / 2, hd = MONUMENT.plinthD / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([a, b]) => [x + rx * a + nx * b, z + rz * a + nz * b]);
}

/** Name records grouped (multipart relations, duplicate ways) with their biggest polygon first. */
function groupByName(buildings: BuildingRecord[]): Map<string, BuildingRecord[]> {
  const out = new Map<string, BuildingRecord[]>();
  for (const b of buildings) {
    if (!b.name || b.poly.length < 3) continue;
    (out.get(b.name) ?? out.set(b.name, []).get(b.name)!).push(b);
  }
  for (const list of out.values()) list.sort((a, b) => Math.abs(polygonArea(b.poly)) - Math.abs(polygonArea(a.poly)));
  return out;
}

export function planSigns(inp: SignInput): SignPlan {
  const { buildings, landmarks, heightAt, blocked } = inp;
  const grid = new SegGrid(inp.paths);
  const groups = groupByName(buildings);
  const monuments: MonumentSign[] = [];
  const labels: BuildingLabel[] = [];
  const taken = (x: number, z: number) => monuments.some((m) => Math.hypot(m.x - x, m.z - z) < 7);

  // ---- monument signs ----
  const candidates: { name: string; rec: BuildingRecord; landmark: boolean }[] = [];
  const doneLandmark = new Set<string>();
  for (const [osm, list] of groups) {
    const rec = list[0];
    const area = list.reduce((s, b) => s + Math.abs(polygonArea(b.poly)), 0);
    if (rec.landmark) {
      const signed = LANDMARK_SIGNS[rec.landmark];
      if (!signed || doneLandmark.has(rec.landmark)) continue;
      // the biggest OSM footprint of the landmark carries its sign
      const all = buildings.filter((b) => b.landmark === rec.landmark).sort((a, b) => Math.abs(polygonArea(b.poly)) - Math.abs(polygonArea(a.poly)));
      if (all[0] !== rec) continue;
      doneLandmark.add(rec.landmark);
      candidates.push({ name: signed, rec, landmark: true });
      continue;
    }
    if (isReplacedByLandmark(rec, landmarks)) continue;
    if (!isAsuBuilding(osm, area)) continue;
    const complex = COMPLEX.find(([rx]) => rx.test(osm));
    const name = complex ? complex[1] : displayName(osm);
    const prev = candidates.find((c) => c.name === name);
    if (prev) { if (Math.abs(polygonArea(rec.poly)) > Math.abs(polygonArea(prev.rec.poly))) prev.rec = rec; continue; }
    candidates.push({ name, rec, landmark: false });
  }
  // the atlas holds MAX_MONUMENTS faces: the campus core first
  candidates.sort((a, b) => Math.hypot(...centroid(a.rec.poly)) - Math.hypot(...centroid(b.rec.poly)));

  for (const c of candidates) {
    if (monuments.length >= MAX_MONUMENTS) break;
    const poly = c.rec.poly;
    const frames = edgeFrames(poly).filter((f) => f.len >= 5);
    if (!frames.length) continue;
    const longest = frames.reduce((a, f) => (f.len > a.len ? f : a), frames[0]);
    let best: { x: number; z: number; f: Frame; foot: number; score: number } | null = null;
    for (const f of frames) {
      const ts = f.len >= 16 ? [0.25, 0.5, 0.75] : [0.5];
      for (const t of ts) {
        const s = f.len * t;
        // keep clear of the entrance canopy that generic buildings get mid-way along their longest side
        if (!c.landmark && f === longest && Math.abs(s - f.len / 2) < 4.5) continue;
        for (const d of [3.2, 4.4, 5.8, 7.5]) {
          const x = f.ax + f.ux * s + f.nx * d, z = f.az + f.uz * s + f.nz * d;
          if (blocked(x, z, 1.7) || taken(x, z)) continue;
          const pr = grid.probe(x, z, 26);
          if (pr.onWay) continue;
          // close to a walk, then close to the wall; landmarks may sit a little further out
          const score = (Number.isFinite(pr.foot) ? pr.foot : 60) + d * 0.35;
          if (!best || score < best.score) best = { x, z, f, foot: pr.foot, score };
        }
      }
    }
    if (!best) continue;
    const { x, z, f } = best;
    const fp = monumentFootprint(x, z, f.nx, f.nz);
    const y = Math.min(...fp.map(([px, pz]) => heightAt(px, pz))) - 0.08;
    monuments.push({ name: c.name, buildingId: c.rec.id, x, z, y, nx: f.nx, nz: f.nz, pathDist: best.foot });
  }

  // ---- channel letters ----
  const letters: LetterSign[] = [];
  const byName = (osm: string) => groups.get(osm)?.[0];
  for (const spec of ROOFTOP_SIGNS.concat(WALL_LETTERS)) {
    const rec = byName(spec.osm);
    if (!rec) continue;
    const frames = edgeFrames(rec.poly);
    if (!frames.length) continue;
    const ground = groundOf(rec.poly, heightAt);
    const top = ground + Math.max(3, rec.h);
    const longest = frames.reduce((a, f) => (f.len > a.len ? f : a), frames[0]);
    let faces: Frame[];
    if (spec.mount === 'ends') {
      const ends = frames.filter((f) => Math.abs(f.ux * longest.ux + f.uz * longest.uz) < 0.5 && f.len >= 15).sort((a, b) => b.len - a.len);
      faces = ends.length ? [ends[0]] : [];
      const opp = ends.find((f) => f.nx * ends[0].nx + f.nz * ends[0].nz < -0.5);
      if (opp) faces.push(opp);
    } else {
      const long = frames.filter((f) => f.len >= Math.max(20, longest.len * 0.5));
      const roadDist = (f: Frame) => {
        let best = Infinity;
        for (const p of inp.paths) {
          if (FOOT_KINDS.has(p.kind)) continue;
          const mx = f.ax + f.ux * f.len / 2 + f.nx * 4, mz = f.az + f.uz * f.len / 2 + f.nz * 4;
          for (let i = 0; i + 1 < p.pts.length; i++) {
            const [qx, qz] = closestOnSegment(mx, mz, p.pts[i][0], p.pts[i][1], p.pts[i + 1][0], p.pts[i + 1][1]);
            best = Math.min(best, Math.hypot(mx - qx, mz - qz));
          }
        }
        return best;
      };
      faces = long.length ? [long.reduce((a, f) => (roadDist(f) < roadDist(a) ? f : a), long[0])] : [];
    }
    for (const f of faces) {
      const em = spec.cap / CAP_PER_EM;
      const y = top - (spec.mount === 'ends' ? 1.2 : 1.0) - (em * CELL_H_EM) / 2;
      letters.push({
        text: spec.text, color: spec.color, glow: spec.glow, buildingId: rec.id,
        x: f.ax + f.ux * f.len / 2 + f.nx * 0.22, y, z: f.az + f.uz * f.len / 2 + f.nz * 0.22,
        nx: f.nx, nz: f.nz, cap: spec.cap, top,
      });
    }
  }

  // ---- proximity / minimap labels: every named footprint that is drawn (or a landmark) ----
  for (const [osm, list] of groups) {
    const rec = list[0];
    const name = displayName(osm);
    for (const b of list) {
      // label only what is drawn: generic footprints that are kept, and landmark footprints where the landmark stands
      if (b.landmark) {
        const lm = landmarks.find((l) => l.id === b.landmark);
        const [bx, bz] = centroid(b.poly);
        if (!lm || Math.hypot(bx - lm.x, bz - lm.z) > Math.max(lm.clearRadius, 40)) continue;
      } else if (isReplacedByLandmark(b, landmarks)) continue;
      const [cx, cz] = centroid(b.poly);
      const area = Math.abs(polygonArea(b.poly));
      labels.push({ name, short: shortName(name), asu: isAsuBuilding(osm, area) || !!rec.landmark, poly: b.poly, aabb: polyAABB(b.poly), cx, cz, area });
    }
  }
  return { monuments, letters, labels };
}

/** Distance from (x, z) to a footprint (0 inside). */
export function distanceToPoly(x: number, z: number, poly: Poly): number {
  if (pointInPolygon(x, z, poly)) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % poly.length];
    const [px, pz] = closestOnSegment(x, z, ax, az, bx, bz);
    best = Math.min(best, Math.hypot(x - px, z - pz));
  }
  return best;
}

/** The named building nearest to (x, z) within `reach` metres (inside a footprint counts as 0). */
export function nearestLabel(labels: readonly BuildingLabel[], x: number, z: number, reach = 25): { label: BuildingLabel; d: number } | null {
  let best: { label: BuildingLabel; d: number } | null = null;
  for (const l of labels) {
    const a = l.aabb;
    if (x < a.minX - reach || x > a.maxX + reach || z < a.minZ - reach || z > a.maxZ + reach) continue;
    const d = distanceToPoly(x, z, l.poly);
    // ties (touching wings) go to the bigger building
    if (d <= reach && (!best || d < best.d - 0.5 || (Math.abs(d - best.d) <= 0.5 && l.area > best.label.area))) best = { label: l, d };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Atlas layout (2048 x 2048): letter cells 1024 x 128 on top, a white block, then monument faces
// ---------------------------------------------------------------------------------------------

export const ATLAS = 2048;
const LETTER_W = 1024, LETTER_H = 128;
const LETTER_ROWS = 2;
/** em size of letter text in a letter cell (px), and cell height / em */
const LETTER_EM = 100;
const CELL_H_EM = LETTER_H / LETTER_EM;
/** Inter cap height / em */
const CAP_PER_EM = 0.727;
const WHITE = { x: 4, y: LETTER_ROWS * LETTER_H + 4, s: 24 };
const MON_Y0 = LETTER_ROWS * LETTER_H + 32;
const MON_W = 336, MON_H = 112, MON_COLS = 6;
export const MAX_MONUMENTS = MON_COLS * Math.floor((ATLAS - MON_Y0) / MON_H);
export const MAX_LETTER_TEXTS = (ATLAS / LETTER_W) * LETTER_ROWS;

interface Rect { x: number; y: number; w: number; h: number }
export interface AtlasLayout { letters: Map<string, Rect>; monuments: Rect[]; white: Rect }

export function layoutAtlas(plan: SignPlan): AtlasLayout {
  const letters = new Map<string, Rect>();
  for (const l of plan.letters) {
    if (letters.has(l.text) || letters.size >= MAX_LETTER_TEXTS) continue;
    const i = letters.size;
    letters.set(l.text, { x: (i % 2) * LETTER_W, y: Math.floor(i / 2) * LETTER_H, w: LETTER_W, h: LETTER_H });
  }
  const monuments = plan.monuments.slice(0, MAX_MONUMENTS).map((_, i) => ({ x: (i % MON_COLS) * MON_W, y: MON_Y0 + Math.floor(i / MON_COLS) * MON_H, w: MON_W, h: MON_H }));
  return { letters, monuments, white: { x: WHITE.x, y: WHITE.y, w: WHITE.s, h: WHITE.s } };
}

const PANEL = '#1F1C1B';
const RULE = '#FFC627';

/** Fit `text` into `maxW` px starting at `size` px; returns the font size used. */
function fit(ctx: CanvasRenderingContext2D, text: string, size: number, maxW: number, weight = 300): number {
  ctx.font = `${weight} ${size}px Inter, "Helvetica Neue", Arial, sans-serif`;
  const w = ctx.measureText(text).width;
  if (w <= maxW) return size;
  const s = Math.floor(size * maxW / w);
  ctx.font = `${weight} ${s}px Inter, "Helvetica Neue", Arial, sans-serif`;
  return s;
}

/** Inter Light thickened with a stroke of the same colour (sign lettering reads heavier than UI text). */
function boldText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, k = 0.05): void {
  ctx.lineWidth = Math.max(1, size * k);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle as string;
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
}

/** Split a name into at most two balanced lines. */
export function wrapName(name: string): string[] {
  const words = name.split(' ');
  if (words.length < 3 && name.length < 22) return [name];
  if (name.length <= 20) return [name];
  let best = [name], bestD = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    const d = Math.max(a.length, b.length);
    if (d < bestD) { bestD = d; best = [a, b]; }
  }
  return best;
}

export function drawAtlas(canvas: HTMLCanvasElement | OffscreenCanvas, plan: SignPlan, lay: AtlasLayout): void {
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, ATLAS, ATLAS);
  ctx.textBaseline = 'alphabetic';
  // letter cells: white glyphs on transparent (vertex colour tints them)
  for (const [text, r] of lay.letters) {
    ctx.fillStyle = '#ffffff';
    const size = fit(ctx, text, LETTER_EM, r.w - 60, 400);
    ctx.textAlign = 'center';
    // baseline so the caps are centred vertically in the cell
    boldText(ctx, text, r.x + r.w / 2, r.y + r.h / 2 + size * CAP_PER_EM / 2, size, 0.13);
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(lay.white.x, lay.white.y, lay.white.w, lay.white.h);
  // monument faces: charcoal panel, white name (one or two lines), short gold rule, small caption
  ctx.textAlign = 'left';
  plan.monuments.slice(0, lay.monuments.length).forEach((m, i) => {
    const r = lay.monuments[i];
    ctx.fillStyle = PANEL;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    // a fine lighter reveal around the face, like the routed edge of an aluminium panel
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 2;
    ctx.strokeRect(r.x + 5, r.y + 5, r.w - 10, r.h - 10);
    const left = r.x + 20, maxW = r.w - 38;
    const lines = wrapName(m.name);
    ctx.fillStyle = '#F4F1EA';
    if (lines.length === 1) {
      const s = fit(ctx, lines[0], 31, maxW);
      boldText(ctx, lines[0], left, r.y + 56, s);
    } else {
      const s = Math.min(fit(ctx, lines[0], 25, maxW), fit(ctx, lines[1], 25, maxW));
      ctx.font = `300 ${s}px Inter, "Helvetica Neue", Arial, sans-serif`;
      boldText(ctx, lines[0], left, r.y + 37, s);
      boldText(ctx, lines[1], left, r.y + 37 + s * 1.15, s);
    }
    ctx.fillStyle = RULE;
    ctx.fillRect(left, r.y + 73, 34, 3);
    ctx.fillStyle = 'rgba(244,241,234,0.72)';
    ctx.font = '300 10.5px Inter, "Helvetica Neue", Arial, sans-serif';
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '1.5px';
    ctx.fillText('ARIZONA STATE UNIVERSITY', left, r.y + 95);
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px';
  });
}

// ---------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------

class QuadWriter {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; glow: number[] = []; idx: number[] = [];
  /** Quad centred at c, spanning w along r and h along up (0,1,0), facing n; uv rect in atlas px (u left->right as seen from the front). */
  quad(c: THREE.Vector3, r: THREE.Vector3, n: THREE.Vector3, w: number, h: number, uvr: Rect, color: THREE.Color, glow = 0, up = new THREE.Vector3(0, 1, 0)): void {
    const i = this.pos.length / 3;
    const u0 = (uvr.x + 1) / ATLAS, u1 = (uvr.x + uvr.w - 1) / ATLAS;
    const v1 = 1 - (uvr.y + 1) / ATLAS, v0 = 1 - (uvr.y + uvr.h - 1) / ATLAS;
    const corners: [number, number, number, number][] = [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]];
    for (const [a, b, u, v] of corners) {
      this.pos.push(c.x + r.x * a * w / 2 + up.x * b * h / 2, c.y + r.y * a * w / 2 + up.y * b * h / 2, c.z + r.z * a * w / 2 + up.z * b * h / 2);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(u, v);
      this.col.push(color.r, color.g, color.b);
      this.glow.push(glow);
    }
    // r x up = n for a front-facing quad
    const cross = new THREE.Vector3().crossVectors(r, up);
    if (cross.dot(n) >= 0) this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    else this.idx.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }
  /** Axis box: centre c, half extents along r (sx), up (sy), n (sz); front/back faces get `face`, the rest `white`. */
  box(c: THREE.Vector3, r: THREE.Vector3, n: THREE.Vector3, sx: number, sy: number, sz: number, white: Rect, color: THREE.Color, face?: Rect, faceColor?: THREE.Color): void {
    const up = new THREE.Vector3(0, 1, 0);
    const at = (a: number, b: number, d: number) => c.clone().addScaledVector(r, a).addScaledVector(up, b).addScaledVector(n, d);
    const fc = faceColor ?? color;
    // front (+n) and back (-n, its own right is -r so text reads correctly from behind)
    this.quad(at(0, 0, sz), r, n, sx * 2, sy * 2, face ?? white, face ? fc : color);
    this.quad(at(0, 0, -sz), r.clone().negate(), n.clone().negate(), sx * 2, sy * 2, face ?? white, face ? fc : color);
    // sides (+r, -r)
    this.quad(at(sx, 0, 0), n.clone().negate(), r, sz * 2, sy * 2, white, color);
    this.quad(at(-sx, 0, 0), n, r.clone().negate(), sz * 2, sy * 2, white, color);
    // top
    this.quad(at(0, sy, 0), r, up, sx * 2, sz * 2, white, color, 0, n.clone().negate());
  }
  build(withGlow: boolean): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (withGlow) g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** Merged monument mesh geometry (plinths, panels, both faces textured). */
export function monumentGeometry(plan: SignPlan, lay: AtlasLayout): THREE.BufferGeometry {
  const w = new QuadWriter();
  const plinth = new THREE.Color('#8E877D'), panel = new THREE.Color(PANEL), white = new THREE.Color(1, 1, 1);
  const M = MONUMENT;
  plan.monuments.slice(0, lay.monuments.length).forEach((m, i) => {
    const n = new THREE.Vector3(m.nx, 0, m.nz).normalize();
    const r = new THREE.Vector3(m.nz, 0, -m.nx).normalize();
    // plinth sunk 0.2 m so slopes never show a gap
    w.box(new THREE.Vector3(m.x, m.y + (M.plinthH - 0.2) / 2, m.z), r, n, M.plinthW / 2, (M.plinthH + 0.2) / 2, M.plinthD / 2, lay.white, plinth);
    const cy = m.y + M.plinthH + M.faceH / 2;
    w.box(new THREE.Vector3(m.x, cy, m.z), r, n, M.faceW / 2, M.faceH / 2, M.depth / 2, lay.white, panel, lay.monuments[i], white);
    // thin cap
    w.box(new THREE.Vector3(m.x, cy + M.faceH / 2 + 0.025, m.z), r, n, M.faceW / 2 + 0.03, 0.025, M.depth / 2 + 0.03, lay.white, panel);
  });
  return w.build(false);
}

/** Merged channel-letter geometry: one cut-out quad per sign face. */
export function letterGeometry(plan: SignPlan, lay: AtlasLayout): THREE.BufferGeometry {
  const w = new QuadWriter();
  for (const l of plan.letters) {
    const rect = lay.letters.get(l.text);
    if (!rect) continue;
    const em = l.cap / CAP_PER_EM;
    const h = em * CELL_H_EM, wd = h * (rect.w / rect.h);
    const n = new THREE.Vector3(l.nx, 0, l.nz).normalize();
    const r = new THREE.Vector3(l.nz, 0, -l.nx).normalize();
    w.quad(new THREE.Vector3(l.x, l.y, l.z), r, n, wd, h, rect, new THREE.Color(l.color), l.glow);
  }
  return w.build(true);
}

/** World-space height of a letter quad (for tests). */
export function letterQuadHeight(l: LetterSign): number { return (l.cap / CAP_PER_EM) * CELL_H_EM; }

// ---------------------------------------------------------------------------------------------
// Materials + build
// ---------------------------------------------------------------------------------------------

function makeAtlas(plan: SignPlan, lay: AtlasLayout): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ATLAS;
  drawAtlas(canvas, plan, lay);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  // Inter is bundled (@fontsource); redraw once it has loaded so the first frame never shows a fallback face
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (fonts?.load) {
    Promise.all([fonts.load('300 32px Inter'), fonts.load('400 100px Inter')])
      .then(() => { drawAtlas(canvas, plan, lay); tex.needsUpdate = true; })
      .catch(() => undefined);
  }
  return tex;
}

export interface SignBuild {
  group: THREE.Group;
  plan: SignPlan;
  labels: BuildingLabel[];
  atlas: THREE.CanvasTexture | null;
}

export function buildSigns(inp: Omit<SignInput, 'blocked'> & { collisions: CollisionWorld }): SignBuild {
  const plan = planSigns({ ...inp, blocked: (x, z, r) => inp.collisions.blocked(x, z, r) });
  const lay = layoutAtlas(plan);
  // signs are solid: the player walks around them and plants keep clear
  for (const m of plan.monuments.slice(0, lay.monuments.length)) inp.collisions.add(monumentFootprint(m.x, m.z, m.nx, m.nz));
  const atlas = makeAtlas(plan, lay);
  const group = new THREE.Group();
  group.name = 'signs';
  group.userData.monuments = plan.monuments; // capture scripts frame shots with these
  group.userData.letters = plan.letters;

  const monMat = new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: 0.62, metalness: 0.12, envMapIntensity: 0.5 });
  patch(monMat, {
    key: 'asu-sign-monument',
    // white lettering catches the little ground uplight at night; panel stays dark (below the bloom threshold)
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * smoothstep(0.45, 0.8, dot(diffuseColor.rgb, vec3(0.3333))) * uNight * 0.55;',
  });
  const mon = new THREE.Mesh(monumentGeometry(plan, lay), monMat);
  mon.name = 'signs:monuments';
  mon.receiveShadow = true;
  group.add(mon);

  const letMat = new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: 0.35, metalness: 0.1, transparent: true, depthWrite: false, alphaTest: 0.02 });
  patch(letMat, {
    key: 'asu-sign-letters',
    vertexDecl: 'attribute float aGlow;\nvarying float vGlow;',
    vertexMain: 'vGlow = aGlow;',
    fragmentDecl: 'varying float vGlow;',
    // lit faces: a soft self-light by day, bright enough at dusk/night to bloom (threshold 1.0)
    emissive: 'totalEmissiveRadiance += diffuseColor.rgb * vGlow * (0.3 + uNight * 10.0);',
  });
  const let_ = new THREE.Mesh(letterGeometry(plan, lay), letMat);
  let_.name = 'signs:letters';
  let_.renderOrder = 2;
  group.add(let_);
  return { group, plan, labels: plan.labels, atlas };
}
