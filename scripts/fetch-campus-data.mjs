#!/usr/bin/env node
/**
 * ASU Simulator campus data baker.
 *
 *   npm run data:build            fetch live OSM (Overpass) + USGS 3DEP elevation, cache raw responses
 *   npm run data:build -- --refresh   ignore data-cache/ and re-download
 *   npm run data:fallback         skip the network and bake the deterministic synthetic campus
 *
 * Order of sources for each layer:
 *   1. live network (Overpass mirrors; USGS 3DEP ImageServer -> USGS EPQS -> Open-Elevation -> OpenTopoData)
 *   2. raw responses cached in data-cache/ by an earlier successful run
 *   3. deterministic synthetic fallback (hand-placed approximation of the Tempe campus)
 *
 * public/data/meta.json records which source every layer came from, and the HUD/lab
 * surface it, so placeholder data is never mistaken for real survey data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BBOX, ORIGIN, toLocal, bboxLocal } from './lib/projection.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data');
const CACHE = path.join(ROOT, 'data-cache');
const GRID = 64;
const LEVEL_HEIGHT = 3.8;
const DEFAULT_HEIGHT = 11;

const argv = process.argv.slice(2);
const args = new Set(argv);
const OFFLINE = args.has('--offline');
const REFRESH = args.has('--refresh');
/** `--osm-file x.json` / `--dem-file x.tif`: bake from files downloaded by hand instead of the network. */
function argValue(name) { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : null; }
const OSM_FILE = argValue('--osm-file');
const DEM_FILE = argValue('--dem-file');
/** Fail instead of falling back to synthetic data (CI bake, release builds). */
const REQUIRE_REAL = args.has('--require-real');

// ---------------------------------------------------------------------------
// Landmark table (parsed from src/config/landmarks.ts so there is one source)
// ---------------------------------------------------------------------------
export function readLandmarkTable(root = ROOT) {
  const src = fs.readFileSync(path.join(root, 'src/config/landmarks.ts'), 'utf8');
  const re = /id: '(\w+)', name: '([^']+)', lat: ([\d.-]+), lon: ([\d.-]+),[^}]*?clearRadius: (\d+),[^}]*?osmName: '([^']+)'/gs;
  const out = [];
  for (const m of src.matchAll(re)) {
    out.push({ id: m[1], name: m[2], lat: +m[3], lon: +m[4], clearRadius: +m[5], osmName: new RegExp(m[6], 'i') });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Small geometry helpers
// ---------------------------------------------------------------------------
const r1 = (v) => Math.round(v * 10) / 10;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function signedArea(p) {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] - p[i][0]) * (p[j][1] + p[i][1]);
  return a / 2;
}

function perpDist(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  if (!l2) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}

export function simplify(pts, eps = 0.3) {
  if (pts.length < 3) return pts.slice();
  let max = 0, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDist(pts[i], pts[0], pts[pts.length - 1]);
    if (d > max) { max = d; idx = i; }
  }
  if (max > eps) {
    const a = simplify(pts.slice(0, idx + 1), eps);
    const b = simplify(pts.slice(idx), eps);
    return a.slice(0, -1).concat(b);
  }
  return [pts[0], pts[pts.length - 1]];
}

/** Clean a ring: drop closing duplicate, simplify, force counter-clockwise (in x/z). */
export function cleanRing(ring) {
  let p = ring.map(([x, z]) => [r1(x), r1(z)]);
  if (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p.pop();
  p = p.filter((v, i) => i === 0 || v[0] !== p[i - 1][0] || v[1] !== p[i - 1][1]);
  if (p.length >= 4) {
    const closed = simplify([...p, p[0]], 0.3);
    p = closed.slice(0, -1);
  }
  if (p.length < 3) return null;
  if (signedArea(p) < 0) p.reverse();
  return p;
}

function centroidOf(p) {
  let x = 0, z = 0;
  for (const v of p) { x += v[0]; z += v[1]; }
  return [x / p.length, z / p.length];
}

function rect(cx, cz, w, d, yaw = 0) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => [r1(cx + x * c + z * s), r1(cz - x * s + z * c)]);
}

// ---------------------------------------------------------------------------
// OSM parsing (exported for unit tests)
// ---------------------------------------------------------------------------
export function parseHeight(tags) {
  if (tags.height) {
    const h = parseFloat(String(tags.height).replace(',', '.'));
    if (Number.isFinite(h) && h > 0) return /ft|'/.test(tags.height) ? h * 0.3048 : h;
  }
  const lv = parseFloat(tags['building:levels']);
  if (Number.isFinite(lv) && lv > 0) return lv * LEVEL_HEIGHT;
  return DEFAULT_HEIGHT;
}

function buildingKind(tags) {
  const mat = `${tags['building:material'] ?? ''} ${tags['building:facade:material'] ?? ''}`.toLowerCase();
  if (/brick/.test(mat)) return 'brick';
  if (/stucco|plaster|adobe/.test(mat)) return 'stucco';
  return 'generic';
}

const PATH_WIDTH = { footway: 3, pedestrian: 6, path: 2.5, cycleway: 3, residential: 8, tertiary: 11, secondary: 14, primary: 16, service: 5 };

function geomToLocal(geometry) {
  return geometry.map((g) => { const p = toLocal(g.lat, g.lon); return [p.x, p.z]; });
}

/** Join member ways into closed rings by matching endpoints. */
function joinRings(ways) {
  const segs = ways.map((w) => w.slice());
  const rings = [];
  const key = (p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  while (segs.length) {
    let ring = segs.shift();
    let guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 500) {
      const end = key(ring[ring.length - 1]);
      const i = segs.findIndex((s) => key(s[0]) === end || key(s[s.length - 1]) === end);
      if (i < 0) break;
      const s = segs.splice(i, 1)[0];
      ring = ring.concat(key(s[0]) === end ? s.slice(1) : s.reverse().slice(1));
    }
    rings.push(ring);
  }
  return rings;
}

/**
 * Accept every shape an OSM export realistically arrives in and return Overpass `out geom` JSON:
 *  - Overpass JSON with inline geometry (`out geom`)          -> unchanged
 *  - Overpass JSON with node refs (`out body; >; out skel qt;`) -> geometry resolved from the node list
 *  - GeoJSON FeatureCollection (overpass-turbo "Export > GeoJSON") -> converted feature by feature
 */
export function normalizeOsm(json) {
  if (json?.type === 'FeatureCollection') {
    const elements = [];
    let n = 0;
    const ring = (coords) => coords.map(([lon, lat]) => ({ lat, lon }));
    for (const f of json.features ?? []) {
      const props = f.properties ?? {};
      const tags = props.tags ?? Object.fromEntries(Object.entries(props).filter(([k, v]) => !k.startsWith('@') && k !== 'id' && typeof v !== 'object'));
      const idm = String(f.id ?? props['@id'] ?? props.id ?? `x/${n}`).match(/(node|way|relation)\/(\d+)/);
      const type = idm?.[1] ?? 'way', id = Number(idm?.[2] ?? ++n);
      const g = f.geometry;
      if (!g) continue;
      if (g.type === 'Point') elements.push({ type: 'node', id, lat: g.coordinates[1], lon: g.coordinates[0], tags });
      else if (g.type === 'LineString') elements.push({ type: 'way', id, geometry: ring(g.coordinates), tags });
      else if (g.type === 'Polygon') {
        if (g.coordinates.length === 1) elements.push({ type: 'way', id, geometry: ring(g.coordinates[0]), tags });
        else elements.push({ type: 'relation', id, tags, members: g.coordinates.map((c, k) => ({ type: 'way', role: k ? 'inner' : 'outer', geometry: ring(c) })) });
      } else if (g.type === 'MultiPolygon') {
        elements.push({ type: 'relation', id, tags, members: g.coordinates.flatMap((poly) => poly.map((c, k) => ({ type: 'way', role: k ? 'inner' : 'outer', geometry: ring(c) }))) });
      }
    }
    return { elements };
  }
  const els = json?.elements ?? [];
  const needsRefs = els.some((e) => e.type === 'way' && !e.geometry && e.nodes);
  if (!needsRefs) return json;
  const nodes = new Map(els.filter((e) => e.type === 'node').map((e) => [e.id, e]));
  const ways = new Map();
  const out = els.map((e) => {
    if (e.type !== 'way' || e.geometry || !e.nodes) return e;
    const geometry = e.nodes.map((id) => nodes.get(id)).filter(Boolean).map((nd) => ({ lat: nd.lat, lon: nd.lon }));
    const w = { ...e, geometry };
    ways.set(e.id, w);
    return w;
  });
  return {
    ...json,
    elements: out.map((e) => e.type === 'relation' && e.members
      ? { ...e, members: e.members.map((m) => (m.type === 'way' && !m.geometry && ways.get(m.ref) ? { ...m, geometry: ways.get(m.ref).geometry } : m)) }
      : e),
  };
}

export function parseOverpass(json, landmarks = readLandmarkTable()) {
  json = normalizeOsm(json);
  const buildings = [], paths = [], areas = [], trees = [], fountains = [];
  for (const el of json.elements ?? []) {
    const tags = el.tags ?? {};
    if (el.type === 'node') {
      const p = toLocal(el.lat, el.lon);
      if (tags.natural === 'tree') trees.push({ x: r1(p.x), z: r1(p.z), species: /palm|washingtonia|phoenix/i.test(`${tags.species ?? ''}${tags.genus ?? ''}${tags.leaf_type ?? ''}`) ? 'palm' : 'paloverde' });
      if (tags.amenity === 'fountain') fountains.push({ x: r1(p.x), z: r1(p.z), name: tags.name ?? null });
      continue;
    }
    let rings = [];
    if (el.type === 'way' && el.geometry) rings = [geomToLocal(el.geometry)];
    if (el.type === 'relation' && el.members) {
      const outers = el.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => geomToLocal(m.geometry));
      rings = joinRings(outers);
    }
    if (!rings.length) continue;

    if (tags.building && tags.building !== 'no') {
      for (const ring of rings) {
        const poly = cleanRing(ring);
        if (!poly) continue;
        const area = Math.abs(signedArea(poly));
        if (area < 12) continue;
        const name = tags.name ?? null;
        const lm = name ? landmarks.find((l) => l.osmName.test(name)) : undefined;
        buildings.push({ id: `${el.type[0]}${el.id}`, name, h: r1(parseHeight(tags)), kind: buildingKind(tags), landmark: lm?.id ?? null, poly });
      }
      continue;
    }
    if (tags.highway && el.type === 'way') {
      const pts = geomToLocal(el.geometry).map(([x, z]) => [r1(x), r1(z)]);
      const isPalmWalk = /palm walk/i.test(tags.name ?? '');
      const area = tags.area === 'yes';
      if (area) {
        const poly = cleanRing(pts);
        if (poly) areas.push({ kind: isPalmWalk ? 'palmwalk' : 'plaza', poly });
      } else {
        paths.push({ kind: isPalmWalk ? 'palmwalk' : tags.highway, name: tags.name ?? null, width: isPalmWalk ? 9 : PATH_WIDTH[tags.highway] ?? 3, pts: simplify(pts, 0.4) });
      }
      continue;
    }
    const kind = tags.leisure === 'park' || tags.landuse === 'grass' ? 'lawn'
      : tags.leisure === 'pitch' ? 'pitch'
      : tags.natural === 'water' ? 'water'
      : tags.amenity === 'fountain' ? 'fountain' : null;
    if (kind) {
      for (const ring of rings) {
        const poly = cleanRing(ring);
        if (!poly) continue;
        if (kind === 'fountain') { const c = centroidOf(poly); fountains.push({ x: r1(c[0]), z: r1(c[1]), name: tags.name ?? null }); }
        else areas.push({ kind, poly });
      }
    }
  }
  return { buildings, paths, areas, trees, fountains };
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------
async function fetchWithTimeout(url, opts = {}, ms = 90000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ac.signal, headers: { 'User-Agent': 'asu-simulator-data-baker/0.1', ...(opts.headers ?? {}) } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

const OVERPASS_MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];

function overpassQuery() {
  const b = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
  return `[out:json][timeout:120];
(
  way["building"](${b});
  relation["building"](${b});
  way["highway"~"^(footway|pedestrian|path|cycleway|residential|tertiary|secondary|primary|service)$"](${b});
  way["leisure"~"^(park|pitch)$"](${b});
  relation["leisure"~"^(park|pitch)$"](${b});
  way["landuse"="grass"](${b});
  way["natural"="water"](${b});
  node["natural"="tree"](${b});
  node["amenity"="fountain"](${b});
  way["amenity"="fountain"](${b});
);
out geom;`;
}

async function fetchOverpass() {
  const body = new URLSearchParams({ data: overpassQuery() });
  let lastErr;
  for (const url of OVERPASS_MIRRORS) {
    try {
      console.log(`  overpass: ${url}`);
      return await fetchWithTimeout(url, { method: 'POST', body }, 180000);
    } catch (e) {
      lastErr = e;
      console.warn(`  overpass failed (${url}): ${e.message}`);
    }
  }
  throw lastErr;
}

function gridLatLons() {
  const pts = [];
  for (let j = 0; j < GRID; j++) {
    const lat = BBOX.north - (j / (GRID - 1)) * (BBOX.north - BBOX.south); // row 0 = north
    for (let i = 0; i < GRID; i++) {
      const lon = BBOX.west + (i / (GRID - 1)) * (BBOX.east - BBOX.west);
      pts.push({ lat, lon });
    }
  }
  return pts;
}

async function elevUsgsImageServer(pts) {
  const out = [];
  for (let k = 0; k < pts.length; k += 400) {
    const chunk = pts.slice(k, k + 400);
    const geometry = JSON.stringify({ points: chunk.map((p) => [p.lon, p.lat]), spatialReference: { wkid: 4326 } });
    const qs = new URLSearchParams({ geometry, geometryType: 'esriGeometryMultipoint', returnFirstValueOnly: 'true', f: 'json' });
    const json = await fetchWithTimeout('https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/getSamples', { method: 'POST', body: qs });
    if (!json.samples) throw new Error('no samples');
    const sorted = json.samples.slice().sort((a, b) => a.locationId - b.locationId);
    for (const s of sorted) out.push(parseFloat(s.value));
  }
  if (out.length !== pts.length || out.some((v) => !Number.isFinite(v))) throw new Error('incomplete 3DEP samples');
  return out;
}

async function elevUsgsEpqs(pts) {
  const out = new Array(pts.length);
  let i = 0;
  async function worker() {
    while (i < pts.length) {
      const k = i++;
      const p = pts[k];
      const json = await fetchWithTimeout(`https://epqs.nationalmap.gov/v1/json?x=${p.lon}&y=${p.lat}&units=Meters&wkid=4326&includeDate=false`, {}, 30000);
      out[k] = parseFloat(json.value);
    }
  }
  await Promise.all(Array.from({ length: 24 }, worker));
  if (out.some((v) => !Number.isFinite(v))) throw new Error('incomplete EPQS samples');
  return out;
}

async function elevOpenElevation(pts) {
  const out = [];
  for (let k = 0; k < pts.length; k += 200) {
    const chunk = pts.slice(k, k + 200);
    const json = await fetchWithTimeout('https://api.open-elevation.com/api/v1/lookup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locations: chunk.map((p) => ({ latitude: p.lat, longitude: p.lon })) }),
    });
    for (const r of json.results) out.push(r.elevation);
  }
  return out;
}

async function elevOpenTopo(pts) {
  const out = [];
  for (let k = 0; k < pts.length; k += 100) {
    const chunk = pts.slice(k, k + 100);
    const json = await fetchWithTimeout(`https://api.opentopodata.org/v1/ned10m?locations=${chunk.map((p) => `${p.lat},${p.lon}`).join('|')}`);
    for (const r of json.results) out.push(r.elevation);
    await new Promise((res) => setTimeout(res, 1100)); // public API: 1 req/s
  }
  return out;
}

async function fetchElevation() {
  const pts = gridLatLons();
  const sources = [
    ['usgs-3dep-imageserver', elevUsgsImageServer],
    ['usgs-epqs', elevUsgsEpqs],
    ['open-elevation', elevOpenElevation],
    ['opentopodata-ned10m', elevOpenTopo],
  ];
  let lastErr;
  for (const [name, fn] of sources) {
    try {
      console.log(`  elevation: ${name}`);
      const values = await fn(pts);
      return { source: name, values };
    } catch (e) {
      lastErr = e;
      console.warn(`  elevation ${name} failed: ${e.message}`);
    }
  }
  throw lastErr;
}

/** Sample a hand-downloaded DEM GeoTIFF (USGS 1 or 1/3 arc-second tiles are EPSG:4326, metres) at the grid points. */
export async function elevFromGeoTiff(file) {
  const { fromArrayBuffer } = await import('geotiff');
  const buf = fs.readFileSync(file);
  const tiff = await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const img = await tiff.getImage();
  const [ox, oy] = img.getOrigin();
  const [rx, ry] = img.getResolution();
  const W = img.getWidth(), H = img.getHeight();
  const toPx = (lon, lat) => [(lon - ox) / rx - 0.5, (lat - oy) / ry - 0.5];
  if (Math.abs(rx) > 0.01) throw new Error(`${path.basename(file)} is not in degrees (resolution ${rx}); expected an EPSG:4326 DEM`);
  // read only the window around the bbox (+2 px margin)
  const [x0f, y0f] = toPx(BBOX.west, BBOX.north), [x1f, y1f] = toPx(BBOX.east, BBOX.south);
  const x0 = Math.max(0, Math.floor(Math.min(x0f, x1f)) - 2), x1 = Math.min(W, Math.ceil(Math.max(x0f, x1f)) + 3);
  const y0 = Math.max(0, Math.floor(Math.min(y0f, y1f)) - 2), y1 = Math.min(H, Math.ceil(Math.max(y0f, y1f)) + 3);
  if (x1 - x0 < 4 || y1 - y0 < 4) throw new Error(`${path.basename(file)} does not cover the campus bbox`);
  const [band] = await img.readRasters({ window: [x0, y0, x1, y1] });
  const ww = x1 - x0;
  const nodata = Number(img.getGDALNoData() ?? -999999);
  const at = (i, j) => band[Math.min(y1 - y0 - 1, Math.max(0, j)) * ww + Math.min(ww - 1, Math.max(0, i))];
  const values = gridLatLons().map(({ lat, lon }) => {
    const [fx, fy] = toPx(lon, lat);
    const i = Math.floor(fx) - x0, j = Math.floor(fy) - y0, tx = fx - Math.floor(fx), ty = fy - Math.floor(fy);
    return at(i, j) * (1 - tx) * (1 - ty) + at(i + 1, j) * tx * (1 - ty) + at(i, j + 1) * (1 - tx) * ty + at(i + 1, j + 1) * tx * ty;
  });
  if (values.some((v) => !Number.isFinite(v) || v <= nodata + 1 || v < -100)) throw new Error('DEM has no-data cells inside the bbox');
  return { source: `usgs-3dep-geotiff (${path.basename(file)}, ${Math.abs(rx * 3600).toFixed(2)} arc-second)`, values };
}

function readCache(name) {
  const f = path.join(CACHE, name);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}
function writeCache(name, data) {
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(path.join(CACHE, name), JSON.stringify(data));
}

// ---------------------------------------------------------------------------
// Synthetic fallback (deterministic). Approximates the Tempe campus layout:
// street grid, pedestrian malls, Tempe Butte and the stadium saddle.
// It is NOT survey data: meta.json marks every synthetic layer.
// ---------------------------------------------------------------------------
const SYN = {
  universityZ: -89, apacheZ: 712, rioSaladoZ: -1002,
  millX: -632, ruralX: 650, collegeX: -330, stadiumDrX: 330,
  palmWalkX: -18,
  mallsEW: [{ name: 'Tyler Mall', z: 60 }, { name: 'Orange Mall', z: 290 }, { name: 'Lemon Mall', z: 470 }, { name: 'Apache Mall', z: 640 }],
  mallsNS: [{ name: 'Cady Mall', x: -230 }, { name: 'Forest Mall', x: 190 }, { name: 'McAllister Ave', x: 420 }, { name: 'Normal Ave', x: -440 }],
  butte: { x: -242, z: -813 },
  stadium: { x: 56, z: -579 },
};

export function syntheticHeight(x, z) {
  // Tempe Butte: main summit + an east ridge wrapping the stadium's west side.
  const g = (cx, cz, sx, sz, h) => h * Math.exp(-(((x - cx) / sx) ** 2 + ((z - cz) / sz) ** 2));
  let h = g(SYN.butte.x, SYN.butte.z, 150, 115, 84) + g(-120, -760, 110, 85, 42) + g(-330, -880, 120, 90, 30);
  // Small knoll east of the stadium bowl
  h += g(250, -640, 70, 60, 14);
  // Terracing for the stylized desert-butte look
  if (h > 3) h += 0.4 * (Math.round(h / 7) * 7 - h);
  // Stadium bowl sits in a flattened saddle
  const sd = Math.hypot((x - SYN.stadium.x) / 125, (z - SYN.stadium.z) / 105);
  if (sd < 1.15) h *= Math.min(1, Math.max(0, (sd - 0.85) / 0.3));
  // Gentle campus micro-relief, deterministic
  h += 0.25 * Math.sin(x * 0.013) * Math.cos(z * 0.011);
  return h;
}

function syntheticTerrain() {
  const values = [];
  for (const p of gridLatLons()) {
    const l = toLocal(p.lat, p.lon);
    values.push(357 + syntheticHeight(l.x, l.z));
  }
  return values;
}

function syntheticCampus(landmarks) {
  const rand = rng(20261214);
  const lmLocal = landmarks.map((l) => ({ ...l, ...toLocal(l.lat, l.lon) }));
  const bb = bboxLocal();
  const buildings = [], paths = [], areas = [], trees = [], fountains = [];

  const roads = [
    { name: 'University Dr', kind: 'tertiary', w: 18, pts: [[bb.minX, SYN.universityZ], [bb.maxX, SYN.universityZ]] },
    { name: 'Apache Blvd', kind: 'tertiary', w: 18, pts: [[bb.minX, SYN.apacheZ + 40], [bb.maxX, SYN.apacheZ - 25]] },
    { name: 'Mill Ave', kind: 'tertiary', w: 16, pts: [[SYN.millX, bb.minZ], [SYN.millX, bb.maxZ]] },
    { name: 'Rural Rd', kind: 'tertiary', w: 18, pts: [[SYN.ruralX, bb.minZ], [SYN.ruralX, bb.maxZ]] },
    { name: 'Rio Salado Pkwy', kind: 'tertiary', w: 16, pts: [[bb.minX, SYN.rioSaladoZ], [bb.maxX, SYN.rioSaladoZ]] },
    { name: 'College Ave', kind: 'residential', w: 10, pts: [[SYN.collegeX, SYN.universityZ], [SYN.collegeX, -470]] },
    { name: 'Stadium Dr', kind: 'residential', w: 10, pts: [[SYN.stadiumDrX, SYN.universityZ], [SYN.stadiumDrX, SYN.rioSaladoZ]] },
    { name: '6th St', kind: 'residential', w: 9, pts: [[SYN.millX, -330], [SYN.collegeX, -330]] },
    { name: '5th St', kind: 'residential', w: 9, pts: [[SYN.stadiumDrX, -300], [SYN.ruralX, -300]] },
    { name: 'Terrace Rd', kind: 'residential', w: 9, pts: [[SYN.ruralX, 300], [bb.maxX, 300]] },
    { name: 'Lemon St', kind: 'residential', w: 9, pts: [[SYN.ruralX, 520], [bb.maxX, 520]] },
    { name: 'Veterans Way', kind: 'residential', w: 9, pts: [[bb.maxX - 140, SYN.universityZ], [bb.maxX - 140, SYN.apacheZ - 25]] },
  ];
  // OSM splits roads into ways at intersections; mimic that with ~150 m ways.
  for (const r of roads) {
    const [[ax, az], [bx, bz]] = r.pts;
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 150));
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      paths.push({ kind: r.kind, name: r.name, width: r.w, pts: [[r1(ax + (bx - ax) * t0), r1(az + (bz - az) * t0)], [r1(ax + (bx - ax) * t1), r1(az + (bz - az) * t1)]] });
    }
  }

  // Pedestrian malls, split into segments at every crossing (one OSM-like way per block).
  const campusMinX = SYN.millX + 14, campusMaxX = SYN.ruralX - 14, campusMinZ = SYN.universityZ + 14, campusMaxZ = SYN.apacheZ - 10;
  const nsXs = [campusMinX, SYN.millX + 90, ...SYN.mallsNS.map((m) => m.x), SYN.palmWalkX, campusMaxX].sort((a, b) => a - b);
  const ewZs = [campusMinZ, ...SYN.mallsEW.map((m) => m.z), campusMaxZ].sort((a, b) => a - b);
  for (const m of SYN.mallsEW) {
    for (let i = 0; i < nsXs.length - 1; i++) paths.push({ kind: 'pedestrian', name: m.name, width: 7, pts: [[nsXs[i], m.z], [nsXs[i + 1], m.z]] });
  }
  for (const m of SYN.mallsNS) {
    for (let i = 0; i < ewZs.length - 1; i++) paths.push({ kind: 'pedestrian', name: m.name, width: 6, pts: [[m.x, ewZs[i]], [m.x, ewZs[i + 1]]] });
  }
  // Palm Walk: the central north-south spine, also split per block.
  const pwZs = [SYN.universityZ + 9, ...SYN.mallsEW.map((m) => m.z), SYN.apacheZ - 12];
  for (let i = 0; i < pwZs.length - 1; i++) paths.push({ kind: 'palmwalk', name: 'Palm Walk', width: 9, pts: [[SYN.palmWalkX, pwZs[i]], [SYN.palmWalkX, pwZs[i + 1]]] });

  // Lawns and plazas
  const oldMain = lmLocal.find((l) => l.id === 'oldMain');
  const hayden = lmLocal.find((l) => l.id === 'hayden');
  areas.push({ kind: 'lawn', name: 'Old Main Lawn', poly: rect(oldMain.x, oldMain.z + 42, 70, 46) });
  areas.push({ kind: 'lawn', name: 'Hayden Lawn', poly: rect(hayden.x, hayden.z - 75, 90, 60) });
  areas.push({ kind: 'plaza', name: 'Memorial Union Plaza', poly: rect(hayden.x - 10, 300, 70, 30) });
  areas.push({ kind: 'pitch', name: 'Intramural Fields', poly: rect(500, 590, 160, 120) });
  areas.push({ kind: 'lawn', name: 'Alumni Lawn', poly: rect(-120, 380, 60, 70) });
  fountains.push({ x: oldMain.x, z: oldMain.z + 42, name: 'Old Main Fountain' });

  // ---- Buildings ---------------------------------------------------------
  const blocked = (x, z, r) => {
    for (const l of lmLocal) {
      const rad = l.id === 'palmWalk' ? 0 : Math.max(l.clearRadius, 30) + 12;
      if (Math.hypot(x - l.x, z - l.z) < rad + r) return true;
    }
    if (Math.abs(x - SYN.palmWalkX) < 16 + r && z > SYN.universityZ && z < SYN.apacheZ) return true;
    for (const m of SYN.mallsEW) if (Math.abs(z - m.z) < 9 + r && x > campusMinX && x < campusMaxX) return true;
    for (const m of SYN.mallsNS) if (Math.abs(x - m.x) < 8 + r && z > campusMinZ && z < campusMaxZ) return true;
    for (const r2 of roads) {
      const [[ax, az], [bx, bz]] = r2.pts;
      if (perpDist([x, z], [ax, az], [bx, bz]) < r2.w / 2 + 10 + r) return true;
    }
    for (const a of areas) {
      const c = centroidOf(a.poly);
      if (Math.abs(x - c[0]) < 55 + r * 0.5 && Math.abs(z - c[1]) < 45 + r * 0.5) return true;
    }
    if (syntheticHeight(x, z) > 2.5) return true;
    if (Math.hypot((x - SYN.stadium.x) / 150, (z - SYN.stadium.z) / 130) < 1) return true;
    return false;
  };

  const placed = [];
  const overlaps = (x, z, w, d) => placed.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 + 9 && Math.abs(b.z - z) < (b.d + d) / 2 + 7);
  const zones = [
    { minX: campusMinX, maxX: campusMaxX, minZ: campusMinZ, maxZ: campusMaxZ, hMin: 9, hMax: 32, n: 1400 }, // main campus
    { minX: SYN.millX + 15, maxX: SYN.ruralX - 15, minZ: -470, maxZ: SYN.universityZ - 14, hMin: 9, hMax: 40, n: 700 }, // north of University
    { minX: bb.minX + 10, maxX: bb.maxX - 10, minZ: SYN.apacheZ + 18, maxZ: bb.maxZ - 10, hMin: 6, hMax: 18, n: 420 }, // south of Apache
    { minX: SYN.ruralX + 16, maxX: bb.maxX - 10, minZ: SYN.universityZ + 14, maxZ: SYN.apacheZ - 30, hMin: 7, hMax: 22, n: 380 }, // east of Rural
    { minX: bb.minX + 10, maxX: SYN.millX - 16, minZ: -420, maxZ: bb.maxZ - 10, hMin: 7, hMax: 20, n: 220 }, // west of Mill
  ];
  let id = 1;
  for (const zn of zones) {
    for (let k = 0; k < zn.n; k++) {
      const w = 16 + rand() * 42, d = 14 + rand() * 34;
      const x = zn.minX + w / 2 + rand() * (zn.maxX - zn.minX - w);
      const z = zn.minZ + d / 2 + rand() * (zn.maxZ - zn.minZ - d);
      const r = Math.max(w, d) / 2;
      if (blocked(x, z, r * 0.7) || overlaps(x, z, w, d)) continue;
      placed.push({ x, z, w, d });
      const roll = rand();
      const kind = roll < 0.22 ? 'brick' : roll < 0.4 ? 'stucco' : 'generic';
      const h = zn.hMin + Math.pow(rand(), 1.6) * (zn.hMax - zn.hMin);
      // Some L-shaped footprints for variety
      let poly = rect(x, z, w, d);
      if (rand() < 0.3 && w > 34 && d > 26) {
        const cw = w * 0.45, cd = d * 0.45;
        const [x0, z0] = [x - w / 2, z - d / 2];
        poly = [[x0, z0], [x0 + w, z0], [x0 + w, z0 + d - cd], [x0 + w - cw, z0 + d - cd], [x0 + w - cw, z0 + d], [x0, z0 + d]].map(([a, b]) => [r1(a), r1(b)]);
      }
      const ring = cleanRing(poly);
      buildings.push({ id: `syn${id++}`, name: null, h: r1(h), kind, landmark: null, poly: ring });
      // Building access footway to the nearest mall/road edge (short, like OSM service paths)
      const targetZ = [...SYN.mallsEW.map((m) => m.z), SYN.universityZ, SYN.apacheZ].reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a));
      const startZ = z + (targetZ > z ? d / 2 : -d / 2);
      if (Math.abs(targetZ - startZ) < 90) paths.push({ kind: 'footway', name: null, width: 2.5, pts: [[r1(x), r1(startZ)], [r1(x), r1(targetZ)]] });
      const targetX = [...SYN.mallsNS.map((m) => m.x), SYN.palmWalkX, SYN.millX, SYN.ruralX].reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
      const startX = x + (targetX > x ? w / 2 : -w / 2);
      if (Math.abs(targetX - startX) < 70 && Math.abs(targetX - startX) > 4) paths.push({ kind: 'footway', name: null, width: 2.5, pts: [[r1(startX), r1(z)], [r1(targetX), r1(z)]] });
    }
  }

  // ---- Vegetation --------------------------------------------------------
  // Palm Walk palms come from the palmWalk landmark module.
  for (let x = bb.minX + 20; x < bb.maxX - 20; x += 24) {
    if (Math.abs(x - SYN.palmWalkX) < 20) continue;
    trees.push({ x: r1(x), z: SYN.universityZ + 13, species: 'palm' });
  }
  for (const m of SYN.mallsEW) {
    for (let x = campusMinX + 10; x < campusMaxX; x += 26 + rand() * 18) {
      if (blocked(x, m.z + 7.5, 0) && blocked(x, m.z - 7.5, 0)) { /* still allow mall trees */ }
      if (Math.abs(x - SYN.palmWalkX) < 18) continue;
      trees.push({ x: r1(x), z: r1(m.z + (rand() < 0.5 ? 6 : -6)), species: 'paloverde' });
    }
  }
  for (let k = 0; k < 900; k++) {
    const x = bb.minX + rand() * (bb.maxX - bb.minX);
    const z = bb.minZ + rand() * (bb.maxZ - bb.minZ);
    const h = syntheticHeight(x, z);
    if (h > 6) { if (rand() < 0.55) trees.push({ x: r1(x), z: r1(z), species: 'saguaro' }); continue; }
    if (blocked(x, z, 2) || placed.some((b) => Math.abs(b.x - x) < b.w / 2 + 3 && Math.abs(b.z - z) < b.d / 2 + 3)) continue;
    if (rand() < 0.3) trees.push({ x: r1(x), z: r1(z), species: rand() < 0.75 ? 'paloverde' : 'saguaro' });
  }

  return { buildings, paths, areas, trees, fountains };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function terrainJson(values, source) {
  const bb = bboxLocal();
  const ref = values[0] === undefined ? 357 : null;
  // Elevation is stored relative to Old Main (origin). Sample nearest grid cell to origin.
  const fx = ((ORIGIN.lon - BBOX.west) / (BBOX.east - BBOX.west)) * (GRID - 1);
  const fy = ((BBOX.north - ORIGIN.lat) / (BBOX.north - BBOX.south)) * (GRID - 1);
  const i0 = Math.floor(fx), j0 = Math.floor(fy), tx = fx - i0, ty = fy - j0;
  const at = (i, j) => values[j * GRID + i];
  const originElev = ref ?? (at(i0, j0) * (1 - tx) * (1 - ty) + at(i0 + 1, j0) * tx * (1 - ty) + at(i0, j0 + 1) * (1 - tx) * ty + at(i0 + 1, j0 + 1) * tx * ty);
  return {
    source,
    grid: GRID,
    // row 0 = north edge (minZ), column 0 = west edge (minX)
    minX: r1(bb.minX), maxX: r1(bb.maxX), minZ: r1(bb.minZ), maxZ: r1(bb.maxZ),
    originElevation: Math.round(originElev * 100) / 100,
    heights: values.map((v) => Math.round((v - originElev) * 100) / 100),
  };
}

async function main() {
  const landmarks = readLandmarkTable();
  console.log(`ASU Simulator data baker  (bbox ${BBOX.south},${BBOX.west} -> ${BBOX.north},${BBOX.east})`);
  const meta = { generatedAt: new Date().toISOString(), bbox: BBOX, origin: ORIGIN, sources: {}, notes: [] };

  // ---- OSM layer
  let osm = null;
  if (OSM_FILE) {
    osm = normalizeOsm(JSON.parse(fs.readFileSync(OSM_FILE, 'utf8')));
    meta.sources.osm = `osm-file (${path.basename(OSM_FILE)})`;
    writeCache('overpass.json', osm);
  } else if (!OFFLINE) {
    const cached = REFRESH ? null : readCache('overpass.json');
    if (cached) { osm = cached; meta.sources.osm = 'osm-overpass (data-cache)'; }
    else {
      try { osm = await fetchOverpass(); writeCache('overpass.json', osm); meta.sources.osm = 'osm-overpass (live)'; }
      catch (e) { meta.notes.push(`Overpass unreachable: ${e.message}`); }
    }
  }
  let campus;
  if (osm) {
    campus = parseOverpass(osm, landmarks);
    meta.osmAttribution = '© OpenStreetMap contributors, ODbL 1.0';
    // Palm Walk's palms and paver spine are owned by src/world/landmarks/palmWalk.ts.
  } else {
    campus = syntheticCampus(landmarks);
    meta.sources.osm = 'synthetic-fallback';
    meta.notes.push('Buildings, paths, lawns and trees are a deterministic hand-placed approximation of the Tempe campus, not OpenStreetMap data. Run `npm run data:build` with network access to replace them.');
  }

  // ---- Elevation layer
  let elev = null;
  if (DEM_FILE) {
    elev = await elevFromGeoTiff(DEM_FILE);
    writeCache('elevation.json', elev);
  } else if (!OFFLINE) {
    const cached = REFRESH ? null : readCache('elevation.json');
    if (cached) { elev = { ...cached, source: `${cached.source} (data-cache)` }; }
    else {
      try { elev = await fetchElevation(); writeCache('elevation.json', elev); }
      catch (e) { meta.notes.push(`Elevation services unreachable: ${e.message}`); }
    }
  }
  let terrain;
  if (elev) { terrain = terrainJson(elev.values, elev.source); meta.sources.terrain = elev.source; }
  else {
    terrain = terrainJson(syntheticTerrain(), 'synthetic-fallback');
    meta.sources.terrain = 'synthetic-fallback';
    meta.notes.push(`Terrain is a synthetic Tempe Butte model (${Math.round(Math.max(...terrain.heights))} m above Old Main), not USGS 3DEP data.`);
  }

  // ---- Write
  fs.mkdirSync(OUT, { recursive: true });
  const write = (name, data) => { fs.writeFileSync(path.join(OUT, name), JSON.stringify(data)); return fs.statSync(path.join(OUT, name)).size; };
  const sizes = {
    'buildings.json': write('buildings.json', { source: meta.sources.osm, buildings: campus.buildings }),
    'paths.json': write('paths.json', { source: meta.sources.osm, paths: campus.paths, areas: campus.areas }),
    'vegetation.json': write('vegetation.json', { source: meta.sources.osm, trees: campus.trees, fountains: campus.fountains }),
    'terrain.json': write('terrain.json', terrain),
  };
  const summit = Math.max(...terrain.heights);
  meta.stats = {
    buildings: campus.buildings.length,
    landmarkMatches: [...new Set(campus.buildings.filter((b) => b.landmark).map((b) => b.landmark))],
    paths: campus.paths.length,
    areas: campus.areas.length,
    trees: campus.trees.length,
    fountains: campus.fountains.length,
    terrainReliefM: Math.round(summit * 10) / 10,
  };
  write('meta.json', meta);

  console.log('\nLayer sources:', meta.sources);
  console.log('Stats:', meta.stats);
  for (const [k, v] of Object.entries(sizes)) console.log(`  ${k.padEnd(16)} ${(v / 1024).toFixed(1)} KB`);
  for (const n of meta.notes) console.log(`  note: ${n}`);

  const fail = [];
  if (meta.stats.buildings <= 300) fail.push(`buildings ${meta.stats.buildings} <= 300`);
  if (meta.stats.paths <= 500) fail.push(`paths ${meta.stats.paths} <= 500`);
  if (summit < 60) fail.push(`terrain relief ${summit} m < 60 m`);
  if (REQUIRE_REAL && /synthetic/.test(JSON.stringify(meta.sources))) fail.push(`a layer fell back to synthetic data (${JSON.stringify(meta.sources)})`);
  if (fail.length) { console.error(`\nData verification FAILED: ${fail.join('; ')}`); process.exitCode = 1; }
  else console.log('\nData verification passed (buildings > 300, paths > 500, Tempe Butte relief >= 60 m).');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
