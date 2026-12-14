#!/usr/bin/env node
/**
 * City-life data baker: roads with lanes, traffic signals, crossings, light rail and streetcar track,
 * transit stops, scheduled transit (Valley Metro GTFS), amenities and the A Mountain trails.
 *
 *   node scripts/fetch-city-life.mjs                  network, then data-cache/ (life-overpass.json, gtfs.zip)
 *   node scripts/fetch-city-life.mjs --refresh        ignore the cache and download again
 *   node scripts/fetch-city-life.mjs --require-real   fail unless OSM and GTFS both came from real sources
 *   node scripts/fetch-city-life.mjs --offline        bake from the cache only (roads from data-cache/overpass.json if
 *                                                     life-overpass.json is missing; no transit schedule)
 *
 * Output: public/data/life.json (schema in src/life/types.ts). Every layer records its source in meta.sources.
 * Valley Metro GTFS is published under the Open Data Commons Attribution License (ODC-BY); OSM under ODbL.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { BBOX, toLocal, bboxLocal } from './lib/projection.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data');
const CACHE = path.join(ROOT, 'data-cache');
const args = new Set(process.argv.slice(2));
const OFFLINE = args.has('--offline');
const REFRESH = args.has('--refresh');
const REQUIRE_REAL = args.has('--require-real');

const GTFS_URL = 'https://phoenixopendata.com/dataset/3eae9a4a-98b9-40c8-8df7-8c00c1756235/resource/28ccc0a5-49c8-495c-b91f-193de5ce2cb7/download/googletransit.zip';
const OVERPASS_MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
/** Hayden Butte summit; trails within this radius are the hike network. */
const SUMMIT = { lat: 33.4285, lon: -111.9358 };
const BUTTE_RADIUS = 480;
/** World rectangle in local metres; transit shapes are clipped to it plus a margin so vehicles enter from off-screen. */
const W = bboxLocal();
const CLIP_MARGIN = 120;
const PAD_DEG = 0.004; // ~400 m: fetch a little beyond the world so roads and track run to the edge

const r1 = (v) => Math.round(v * 10) / 10;

/** Baked terrain (public/data/terrain.json) so trails are kept only where they actually climb the butte. */
let TERRAIN = null;
try { TERRAIN = JSON.parse(fs.readFileSync(path.join(OUT, 'terrain.json'), 'utf8')); } catch { /* no terrain yet */ }
function heightAt(x, z) {
  const t = TERRAIN; if (!t) return 0;
  const n = t.grid;
  const fx = Math.min(n - 1, Math.max(0, ((x - t.minX) / (t.maxX - t.minX)) * (n - 1)));
  const fz = Math.min(n - 1, Math.max(0, ((z - t.minZ) / (t.maxZ - t.minZ)) * (n - 1)));
  const i0 = Math.min(n - 2, Math.floor(fx)), j0 = Math.min(n - 2, Math.floor(fz));
  const tx = fx - i0, tz = fz - j0, h = t.heights;
  return h[j0 * n + i0] * (1 - tx) * (1 - tz) + h[j0 * n + i0 + 1] * tx * (1 - tz) + h[(j0 + 1) * n + i0] * (1 - tx) * tz + h[(j0 + 1) * n + i0 + 1] * tx * tz;
}

// ---------------------------------------------------------------------------
// Download helpers
// ---------------------------------------------------------------------------
async function fetchWithTimeout(url, opts = {}, ms = 120000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ac.signal, headers: { 'User-Agent': 'asu-simulator-data-baker/0.1', ...(opts.headers ?? {}) } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(t);
  }
}

export function lifeQuery() {
  const b = `${(BBOX.south - PAD_DEG).toFixed(5)},${(BBOX.west - PAD_DEG).toFixed(5)},${(BBOX.north + PAD_DEG).toFixed(5)},${(BBOX.east + PAD_DEG).toFixed(5)}`;
  return `[out:json][timeout:180][bbox:${b}];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|unclassified|service|living_street)$"];
  node["highway"~"^(traffic_signals|crossing|stop)$"];
  way["railway"~"^(light_rail|tram|rail)$"];
  node["railway"~"^(stop|tram_stop|station|halt)$"];
  node["public_transport"~"^(stop_position|platform|station)$"];
  way["public_transport"="platform"];
  way["railway"="platform"];
  node["highway"="bus_stop"];
  way["highway"~"^(path|footway|steps|track)$"];
  node["amenity"~"^(restaurant|cafe|fast_food|bar|pub|ice_cream|food_court|bicycle_parking|bicycle_rental|kick-scooter_rental|bench|drinking_water|shelter|waste_basket|library|theatre|cinema|bank|atm|pharmacy)$"];
  way["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bicycle_parking|parking|marketplace|food_court|library|theatre)$"];
  nwr["shop"];
  nwr["tourism"~"^(attraction|artwork|viewpoint|hotel|museum)$"];
  node["natural"="peak"];
);
out body geom qt;
relation["type"="route"]["route"~"^(bus|tram|light_rail)$"];
out tags;`;
}

async function fetchOverpass() {
  const body = new URLSearchParams({ data: lifeQuery() });
  let lastErr;
  for (const url of OVERPASS_MIRRORS) {
    try {
      console.log(`  overpass: ${url}`);
      return await (await fetchWithTimeout(url, { method: 'POST', body }, 200000)).json();
    } catch (e) {
      lastErr = e;
      console.warn(`  overpass failed (${url}): ${e.message}`);
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// OSM -> roads, signals, rail, stops, amenities, trails
// ---------------------------------------------------------------------------
const ROAD_CLS = {
  motorway: 'primary', motorway_link: 'primary', trunk: 'primary', trunk_link: 'primary', primary: 'primary', primary_link: 'primary',
  secondary: 'secondary', secondary_link: 'secondary', tertiary: 'tertiary', tertiary_link: 'tertiary',
  residential: 'residential', living_street: 'residential', unclassified: 'unclassified', service: 'service',
};

const inWorld = (x, z, m = 0) => x >= W.minX - m && x <= W.maxX + m && z >= W.minZ - m && z <= W.maxZ + m;
const local = (g) => { const p = toLocal(g.lat, g.lon); return [r1(p.x), r1(p.z)]; };

/** Keep the parts of a polyline that lie inside the world (plus margin); returns the pieces. */
function clipPieces(pts, margin) {
  const pieces = [];
  let cur = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const inside = inWorld(p[0], p[1], margin);
    if (inside) {
      if (!cur.length && i > 0) cur.push(pts[i - 1]); // keep one point outside so it runs off the edge
      cur.push(p);
    } else if (cur.length) {
      cur.push(p);
      pieces.push(cur);
      cur = [];
    }
  }
  if (cur.length) pieces.push(cur);
  return pieces.filter((c) => c.length >= 2);
}

/** Per-direction lane count from OSM tags (lanes:forward etc., or total lanes split by direction). */
export function lanesPerDirection(t, oneway) {
  const n = (v) => { const k = parseInt(v, 10); return Number.isFinite(k) && k > 0 ? k : null; };
  const fwd = n(t['lanes:forward']);
  if (fwd) return fwd;
  const total = n(t.lanes);
  if (total) return oneway ? total : Math.max(1, Math.floor(total / 2));
  const cls = ROAD_CLS[t.highway];
  if (cls === 'primary') return oneway ? 2 : 2;
  if (cls === 'secondary') return oneway ? 2 : 1;
  return 1;
}

/** OSM maxspeed to metres per second (US default unit is mph; "km/h" suffix respected). */
export function maxspeedMs(v) {
  if (!v) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?/i.exec(String(v));
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = (m[2] || 'mph').toLowerCase();
  return Math.round((unit === 'mph' ? n * 0.44704 : n / 3.6) * 10) / 10;
}

export function parseLifeOsm(json) {
  const roads = [], signals = [], crossings = [], rail = [], stops = [], amenities = [], trails = [];
  const routeRels = [];
  const summit = toLocal(SUMMIT.lat, SUMMIT.lon);
  const seenStop = new Map();
  const addStop = (id, name, mode, x, z) => {
    if (!name || !inWorld(x, z, 60)) return;
    const key = `${mode}:${name}`;
    const prev = seenStop.get(key);
    // several stop nodes per station (platforms, stop positions): keep the first and average nearby ones
    if (prev && Math.hypot(prev.x - x, prev.z - z) < 120) { prev.n++; prev.x += (x - prev.x) / prev.n; prev.z += (z - prev.z) / prev.n; return; }
    const s = { id, name, mode, x, z, n: 1 };
    seenStop.set(prev ? `${key}#${id}` : key, s);
    stops.push(s);
  };
  for (const e of json.elements ?? []) {
    const t = e.tags ?? {};
    if (e.type === 'relation') {
      if (t.type === 'route') routeRels.push({ id: e.id, route: t.route, ref: t.ref ?? null, name: t.name ?? null, colour: t.colour ?? null });
      continue;
    }
    if (e.type === 'node') {
      const [x, z] = local(e);
      if (!inWorld(x, z, 40)) continue;
      if (t.highway === 'traffic_signals') signals.push([x, z]);
      else if (t.highway === 'crossing' || t.highway === 'stop') crossings.push([x, z]);
      if (t.railway === 'tram_stop' || (t.public_transport && t.tram === 'yes')) addStop(`osm${e.id}`, t.name, 'tram', x, z);
      else if (t.railway === 'station' || t.railway === 'stop' || t.railway === 'halt' || (t.public_transport && (t.light_rail === 'yes' || t.train === 'yes'))) addStop(`osm${e.id}`, t.name, 'light_rail', x, z);
      else if (t.highway === 'bus_stop' || (t.public_transport && t.bus === 'yes')) addStop(`osm${e.id}`, t.name, 'bus', x, z);
      const kind = t.amenity ?? (t.shop ? 'shop' : null) ?? t.tourism ?? null;
      if (kind) amenities.push({ kind, name: t.name ?? null, x, z, cuisine: t.cuisine ?? null });
      continue;
    }
    if (e.type !== 'way' || !e.geometry) continue;
    const pts = e.geometry.map(local);
    const hw = t.highway;
    if (ROAD_CLS[hw] && t.area !== 'yes') {
      const oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === '-1' || /motorway|_link$/.test(hw) && t.oneway !== 'no' || t.junction === 'roundabout';
      const ordered = t.oneway === '-1' ? pts.slice().reverse() : pts;
      if (hw === 'service' && t.service && t.service !== 'alley' && t.service !== 'driveway') { /* parking aisles etc. */ }
      for (const piece of clipPieces(ordered, 40)) {
        roads.push({ id: e.id, cls: ROAD_CLS[hw], name: t.name ?? null, lanes: lanesPerDirection(t, oneway), oneway, maxspeed: maxspeedMs(t.maxspeed), pts: piece, ...(t.service ? { service: t.service } : {}) });
      }
      continue;
    }
    if (t.railway === 'light_rail' || t.railway === 'tram' || t.railway === 'rail') {
      if (t.service === 'yard' || t.service === 'siding' || t.usage === 'industrial' && t.railway !== 'rail') continue;
      for (const piece of clipPieces(pts, 80)) rail.push({ id: e.id, kind: t.railway, name: t.name ?? null, bridge: t.bridge === 'yes' || t.bridge === 'viaduct', pts: piece });
      continue;
    }
    if (hw === 'path' || hw === 'footway' || hw === 'steps' || hw === 'track') {
      const base = heightAt(summit.x + BUTTE_RADIUS, summit.z + BUTTE_RADIUS);
      // on the butte: near the summit and climbing at least 6 m above the surrounding plain somewhere along the way
      const near = pts.some(([x, z]) => Math.hypot(x - summit.x, z - summit.z) < BUTTE_RADIUS && (!TERRAIN || heightAt(x, z) - Math.min(base, 0) > 6));
      if (near) trails.push({ id: e.id, kind: hw, name: t.name ?? null, surface: t.surface ?? null, pts });
      continue;
    }
    const kind = t.amenity ?? (t.shop ? 'shop' : null) ?? t.tourism ?? null;
    if (kind && pts.length) {
      let cx = 0, cz = 0;
      for (const p of pts) { cx += p[0]; cz += p[1]; }
      cx = r1(cx / pts.length); cz = r1(cz / pts.length);
      if (inWorld(cx, cz)) amenities.push({ kind, name: t.name ?? null, x: cx, z: cz, cuisine: t.cuisine ?? null });
      if ((t.public_transport === 'platform' || t.railway === 'platform') && t.name) addStop(`osm${e.id}`, t.name, t.tram === 'yes' ? 'tram' : 'light_rail', cx, cz);
    }
  }
  for (const s of stops) { s.x = r1(s.x); s.z = r1(s.z); delete s.n; }
  return { roads, signals, crossings, rail, stops, amenities, trails, routeRels };
}

// ---------------------------------------------------------------------------
// GTFS -> scheduled routes clipped to the world
// ---------------------------------------------------------------------------
export function parseCsv(text) {
  const rows = [];
  let i = 0, field = '', row = [], q = false;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 2; continue; } q = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"') { q = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\n' || c === '\r') {
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
      if (c === '\r' && text[i + 1] === '\n') i++;
      i++; continue;
    }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const head = (rows.shift() ?? []).map((h) => h.replace(/^﻿/, '').trim());
  return rows.map((r) => Object.fromEntries(head.map((h, k) => [h, r[k] ?? ''])));
}

const hms = (s) => { const [h, m, sec] = s.split(':').map(Number); return h * 3600 + m * 60 + (sec || 0); };
const ymd = (d) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;

/** Weekday (Wednesday) service ids active on the first Wednesday on or after `from` that has service. */
export function pickServiceDay(calendar, calendarDates, from = new Date()) {
  for (let k = 0; k < 120; k++) {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + k));
    if (d.getUTCDay() !== 3) continue;
    const day = ymd(d);
    const ids = new Set(calendar.filter((c) => c.wednesday === '1' && c.start_date <= day && day <= c.end_date).map((c) => c.service_id));
    for (const cd of calendarDates) if (cd.date === day) { if (cd.exception_type === '1') ids.add(cd.service_id); else ids.delete(cd.service_id); }
    if (ids.size) return { day, ids };
  }
  return { day: null, ids: new Set() };
}

/** Distance along a polyline of the closest point to p, searching forward from `fromD` (keeps stops in order). */
function projectForward(line, p, fromD) {
  let best = { d: fromD, dist: Infinity };
  for (let i = 0; i < line.pts.length - 1; i++) {
    if (line.cum[i + 1] < fromD - 1) continue;
    const [ax, az] = line.pts[i], [bx, bz] = line.pts[i + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const u = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / l2));
    const x = ax + dx * u, z = az + dz * u;
    const dist = Math.hypot(p[0] - x, p[1] - z);
    const d = line.cum[i] + Math.sqrt(l2) * u;
    if (dist < best.dist - 1e-6 && d >= fromD - 1) best = { d, dist };
  }
  return best;
}
function lineOf(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, length: cum[cum.length - 1] };
}

/** Light simplification so shapes stay small (Douglas-Peucker, 0.8 m). */
function simplify(pts, eps = 0.8) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = -1, mi = -1;
    const [ax, az] = pts[a], [bx, bz] = pts[b];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / l; if (d > md) { md = d; mi = i; } }
    if (md > eps) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function classifyRoute(r) {
  const type = Number(r.route_type);
  const label = `${r.route_short_name} ${r.route_long_name}`.toLowerCase();
  if (type === 0 || type === 900) return /streetcar|tram|^s\b/.test(label) || /streetcar/.test(label) ? 'tram' : 'light_rail';
  if (type === 1 || type === 2) return 'light_rail';
  if (type === 3 || type === 700) return /orbit|flash|shuttle|circulator|mercury|venus|earth|mars|jupiter|saturn/.test(label) ? 'shuttle' : 'bus';
  return null;
}

export function gtfsToRoutes(files, now = new Date()) {
  const csv = (name) => (files[name] ? parseCsv(strFromU8(files[name])) : []);
  const routes = csv('routes.txt');
  const trips = csv('trips.txt');
  const stopsAll = csv('stops.txt');
  const calendar = csv('calendar.txt');
  const calendarDates = csv('calendar_dates.txt');
  const service = pickServiceDay(calendar, calendarDates, now);

  // Stops near the world
  const stopPos = new Map();
  const worldStops = new Set();
  for (const s of stopsAll) {
    const lat = parseFloat(s.stop_lat), lon = parseFloat(s.stop_lon);
    if (!Number.isFinite(lat)) continue;
    const p = toLocal(lat, lon);
    stopPos.set(s.stop_id, { x: r1(p.x), z: r1(p.z), name: s.stop_name });
    if (inWorld(p.x, p.z, 40)) worldStops.add(s.stop_id);
  }
  const tripById = new Map();
  for (const t of trips) if (service.ids.has(t.service_id)) tripById.set(t.trip_id, t);

  // stop_times is large: scan once, keep only trips that touch a world stop
  const st = files['stop_times.txt'] ? strFromU8(files['stop_times.txt']) : '';
  const lines = st.split(/\r?\n/);
  const head = lines[0].replace(/^﻿/, '').split(',').map((h) => h.trim());
  const ci = (h) => head.indexOf(h);
  const [iTrip, iArr, iDep, iStop, iSeq, iDist] = [ci('trip_id'), ci('arrival_time'), ci('departure_time'), ci('stop_id'), ci('stop_sequence'), ci('shape_dist_traveled')];
  const times = new Map();
  for (let k = 1; k < lines.length; k++) {
    const L = lines[k];
    if (!L) continue;
    const f = L.split(',');
    const tid = f[iTrip];
    if (!tripById.has(tid)) continue;
    let a = times.get(tid);
    if (!a) times.set(tid, (a = []));
    a.push({ stop: f[iStop], seq: +f[iSeq], arr: f[iArr] ? hms(f[iArr]) : NaN, dep: f[iDep] ? hms(f[iDep]) : NaN, dist: iDist >= 0 && f[iDist] !== '' ? +f[iDist] : NaN });
  }

  // Shapes (only those used by trips that touch the world)
  const touching = [...times.entries()].filter(([, a]) => a.some((s) => worldStops.has(s.stop)));
  const neededShapes = new Set(touching.map(([tid]) => tripById.get(tid).shape_id));
  const shapePts = new Map();
  for (const r of csv('shapes.txt')) {
    if (!neededShapes.has(r.shape_id)) continue;
    let a = shapePts.get(r.shape_id);
    if (!a) shapePts.set(r.shape_id, (a = []));
    const p = toLocal(+r.shape_pt_lat, +r.shape_pt_lon);
    a.push({ seq: +r.shape_pt_sequence, p: [r1(p.x), r1(p.z)] });
  }
  for (const [k, a] of shapePts) shapePts.set(k, lineOf(a.sort((x, y) => x.seq - y.seq).map((q) => q.p)));

  const routeById = new Map(routes.map((r) => [r.route_id, r]));
  const out = new Map();
  for (const [tid, st0] of touching) {
    const trip = tripById.get(tid);
    const route = routeById.get(trip.route_id);
    const mode = route && classifyRoute(route);
    if (!mode) continue;
    const shape = shapePts.get(trip.shape_id);
    if (!shape || shape.pts.length < 2) continue;
    const sts = st0.sort((a, b) => a.seq - b.seq);
    // stop distances along the full shape, in order
    let d = 0;
    const sd = [];
    for (const s of sts) {
      const pos = stopPos.get(s.stop);
      if (!pos) continue;
      const pr = projectForward(shape, [pos.x, pos.z], d);
      if (pr.dist > 80) continue;
      d = pr.d;
      const tA = Number.isFinite(s.arr) ? s.arr : s.dep, tD = Number.isFinite(s.dep) ? s.dep : s.arr;
      if (Number.isFinite(tA)) sd.push({ d, tA, tD, stop: s.stop });
    }
    if (sd.length < 2) continue;
    // time at any distance: linear between stops, with dwell between arrival and departure
    const timeAt = (x) => {
      if (x <= sd[0].d) return sd[0].tD - (sd[0].d - x) / Math.max(1, (sd[1].d - sd[0].d) / Math.max(1, sd[1].tA - sd[0].tD));
      for (let k = 0; k < sd.length - 1; k++) {
        const a = sd[k], b = sd[k + 1];
        if (x <= b.d) { const u = b.d - a.d > 0.01 ? (x - a.d) / (b.d - a.d) : 1; return a.tD + (b.tA - a.tD) * u; }
      }
      const a = sd[sd.length - 2], b = sd[sd.length - 1];
      const v = Math.max(1, (b.d - a.d) / Math.max(1, b.tA - a.tD));
      return b.tD + (x - b.d) / v;
    };
    // clip the shape to the world, keep the longest inside piece
    const piece = clipPieces(shape.pts, CLIP_MARGIN).map((p) => lineOf(p)).sort((a, b) => b.length - a.length)[0];
    if (!piece || piece.length < 80) continue;
    // distance of piece start along the full shape
    const off = projectForward(shape, piece.pts[0], 0).d;
    // insert stop points with dwell (two identical points) so vehicles stop at platforms
    const pts = simplify(piece.pts);
    const pl = lineOf(pts);
    const samples = [];
    for (let k = 0; k < pts.length; k++) samples.push({ p: pts[k], d: pl.cum[k] });
    for (const s of sd) {
      const local = s.d - off;
      if (local <= 0 || local >= pl.length || s.tD - s.tA < 1) continue;
      let k = 1;
      while (k < samples.length && samples[k].d < local) k++;
      const a = samples[k - 1], b = samples[k];
      const u = (local - a.d) / Math.max(0.01, b.d - a.d);
      const p = [r1(a.p[0] + (b.p[0] - a.p[0]) * u), r1(a.p[1] + (b.p[1] - a.p[1]) * u)];
      samples.splice(k, 0, { p, d: local, dwell: 'arr', t: s.tA }, { p, d: local, dwell: 'dep', t: s.tD });
    }
    const tt = samples.map((s) => (s.dwell ? s.t : timeAt(s.d + off)));
    for (let k = 1; k < tt.length; k++) if (tt[k] < tt[k - 1]) tt[k] = tt[k - 1];
    const t0 = Math.round(tt[0]);
    const rel = tt.map((v) => Math.round(v - t0));
    const dir = trip.direction_id === '1' ? 1 : 0;
    const sp = samples.map((s) => s.p);
    const stopIds = sd.filter((s) => s.d - off > 0 && s.d - off < pl.length).map((s) => s.stop);

    let R = out.get(route.route_id);
    if (!R) {
      out.set(route.route_id, (R = {
        id: route.route_id, mode, short: route.route_short_name || route.route_long_name, name: route.route_long_name || route.route_short_name,
        color: route.route_color ? `#${route.route_color.toLowerCase()}` : (mode === 'bus' ? '#4f6b8a' : '#b3a369'),
        textColor: route.route_text_color ? `#${route.route_text_color.toLowerCase()}` : '#ffffff',
        shapes: [], trips: [], source: 'gtfs', _variants: [],
      }));
    }
    // one shape per direction: the first variant seen (by most trips later); other variants mapped by proportion
    R._variants.push({ dir, pts: sp, len: pl.length, stopIds, t0: t0 % 86400, rel });
  }
  // choose the dominant clipped variant per direction and re-time the others onto it
  const result = [];
  for (const R of out.values()) {
    for (const dir of [0, 1]) {
      const vs = R._variants.filter((v) => v.dir === dir);
      if (!vs.length) continue;
      const groups = [];
      for (const v of vs) {
        const g = groups.find((q) => Math.abs(q.len - v.len) / q.len < 0.08 && Math.hypot(q.pts[0][0] - v.pts[0][0], q.pts[0][1] - v.pts[0][1]) < 60
          && Math.hypot(q.pts.at(-1)[0] - v.pts.at(-1)[0], q.pts.at(-1)[1] - v.pts.at(-1)[1]) < 60);
        if (g) g.items.push(v); else groups.push({ ...v, items: [v] });
      }
      groups.sort((a, b) => b.items.length - a.items.length);
      const g = groups[0];
      R.shapes.push({ dir, pts: g.pts, stopIds: g.stopIds });
      const n = g.pts.length;
      for (const v of g.items) {
        if (v.pts.length === n) { R.trips.push({ dir, t0: v.t0, times: v.rel }); continue; }
        // re-time a variant with a different point count onto the dominant shape by distance fraction
        const gl = lineOf(g.pts), vl = lineOf(v.pts);
        const times = gl.cum.map((dd) => {
          const x = (dd / gl.length) * vl.length;
          let k = 1; while (k < vl.cum.length - 1 && vl.cum[k] < x) k++;
          const u = (x - vl.cum[k - 1]) / Math.max(0.01, vl.cum[k] - vl.cum[k - 1]);
          return Math.round(v.rel[k - 1] + (v.rel[k] - v.rel[k - 1]) * Math.min(1, Math.max(0, u)));
        });
        for (let k = 1; k < times.length; k++) if (times[k] < times[k - 1]) times[k] = times[k - 1];
        R.trips.push({ dir, t0: v.t0, times });
      }
    }
    R.trips.sort((a, b) => a.t0 - b.t0);
    delete R._variants;
    if (R.trips.length) result.push(R);
  }
  // stops used by these routes, for the platform / shelter builders
  const usedStops = new Map();
  for (const R of result) for (const s of R.shapes) for (const id of s.stopIds) {
    const p = stopPos.get(id);
    if (p && inWorld(p.x, p.z, 40)) usedStops.set(id, { id, name: p.name, mode: R.mode === 'shuttle' ? 'bus' : R.mode, x: p.x, z: p.z });
  }
  return { routes: result, stops: [...usedStops.values()], serviceDay: service.day };
}

async function loadGtfs() {
  const cached = path.join(CACHE, 'gtfs.zip');
  if (!OFFLINE && (REFRESH || !fs.existsSync(cached))) {
    console.log(`  gtfs: ${GTFS_URL}`);
    const res = await fetchWithTimeout(GTFS_URL, {}, 300000);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(cached, buf);
    return { buf, source: 'valley-metro-gtfs (live)' };
  }
  if (fs.existsSync(cached)) return { buf: fs.readFileSync(cached), source: 'valley-metro-gtfs (cached)' };
  return null;
}

// ---------------------------------------------------------------------------
async function main() {
  const meta = { sources: {}, attribution: ['Map data © OpenStreetMap contributors, ODbL 1.0'], notes: [], generated: new Date().toISOString() };
  const failures = [];
  fs.mkdirSync(CACHE, { recursive: true });

  // OSM
  let osm = null;
  const cachedOsm = path.join(CACHE, 'life-overpass.json');
  if (!OFFLINE && (REFRESH || !fs.existsSync(cachedOsm))) {
    try { osm = await fetchOverpass(); fs.writeFileSync(cachedOsm, JSON.stringify(osm)); meta.sources.osm = 'osm-overpass (live)'; }
    catch (e) { console.warn(`  overpass unavailable: ${e.message}`); }
  }
  if (!osm && fs.existsSync(cachedOsm)) { osm = JSON.parse(fs.readFileSync(cachedOsm, 'utf8')); meta.sources.osm = 'osm-overpass (cached)'; }
  if (!osm && fs.existsSync(path.join(CACHE, 'overpass.json'))) {
    osm = JSON.parse(fs.readFileSync(path.join(CACHE, 'overpass.json'), 'utf8'));
    meta.sources.osm = 'osm-overpass (campus cache: roads and paths only)';
    meta.notes.push('Built from the campus cache: no signals, rail, stops or shops until the life bake runs.');
  }
  if (!osm) failures.push('no OSM data for city life');
  const parsed = osm ? parseLifeOsm(osm) : { roads: [], signals: [], crossings: [], rail: [], stops: [], amenities: [], trails: [], routeRels: [] };

  // GTFS
  let routes = [];
  let gtfsStops = [];
  try {
    const g = await loadGtfs();
    if (g) {
      const files = unzipSync(new Uint8Array(g.buf), { filter: (f) => /^(routes|trips|stops|stop_times|shapes|calendar|calendar_dates|feed_info|agency)\.txt$/.test(f.name.split('/').pop()) });
      const flat = Object.fromEntries(Object.entries(files).map(([k, v]) => [k.split('/').pop(), v]));
      const r = gtfsToRoutes(flat);
      routes = r.routes;
      gtfsStops = r.stops;
      meta.sources.transit = `${g.source}, service day ${r.serviceDay}`;
      meta.attribution.push('Transit schedules: Valley Metro GTFS, Open Data Commons Attribution License (ODC-BY)');
      if (flat['feed_info.txt']) {
        const fi = parseCsv(strFromU8(flat['feed_info.txt']))[0];
        if (fi) meta.notes.push(`GTFS feed ${fi.feed_publisher_name ?? ''} ${fi.feed_version ?? ''} valid ${fi.feed_start_date ?? '?'}-${fi.feed_end_date ?? '?'}`.trim());
      }
    } else failures.push('no GTFS feed (not cached, offline)');
  } catch (e) {
    console.warn(`  gtfs unavailable: ${e.message}`);
    failures.push(`GTFS failed: ${e.message}`);
  }
  if (!routes.length) meta.sources.transit = meta.sources.transit ?? 'none';

  // Prefer GTFS stop positions for stops served by those routes; keep OSM stations too
  const stops = [...gtfsStops];
  for (const s of parsed.stops) if (!stops.some((q) => q.mode === s.mode && Math.hypot(q.x - s.x, q.z - s.z) < 40)) stops.push(s);

  const life = {
    meta,
    roads: parsed.roads, signals: parsed.signals, crossings: parsed.crossings, rail: parsed.rail, stops,
    routes, amenities: parsed.amenities, trails: parsed.trails,
  };
  meta.stats = {
    roads: life.roads.length, signals: life.signals.length, crossings: life.crossings.length, rail: life.rail.length,
    stops: life.stops.length, routes: routes.map((r) => `${r.mode}:${r.short}(${r.trips.length})`), amenities: life.amenities.length, trails: life.trails.length,
    osmRouteRelations: parsed.routeRels.map((r) => `${r.route}:${r.ref ?? r.name}`),
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'life.json'), JSON.stringify(life));
  // the campus needs only carriageways and tracks before the first frame (plant clearance); the rest loads after
  fs.writeFileSync(path.join(OUT, 'life-roads.json'), JSON.stringify(roadsOnly(life)));
  const size = fs.statSync(path.join(OUT, 'life.json')).size;
  console.log(JSON.stringify({ ...meta.stats, osmRouteRelations: meta.stats.osmRouteRelations.length, bytes: size }, null, 1));
  if (REQUIRE_REAL) {
    if (!/live|cached\)$/.test(meta.sources.osm ?? '') || /campus cache/.test(meta.sources.osm ?? '')) failures.push(`OSM source is ${meta.sources.osm}`);
    if (!routes.length) failures.push('no scheduled transit routes');
    if (!life.rail.length) failures.push('no rail track');
    if (failures.length) { console.error(`REQUIRE_REAL failed:\n - ${failures.join('\n - ')}`); process.exit(1); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

export function roadsOnly(life) {
  return { roads: (life.roads ?? []).map(({ cls, lanes, oneway, pts }) => ({ cls, lanes, oneway, pts })), rail: (life.rail ?? []).map(({ pts }) => ({ pts })) };
}
