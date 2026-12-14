#!/usr/bin/env node
/**
 * Bakes a fine elevation patch and a few OpenStreetMap details for Tempe Butte ("A" Mountain)
 * into public/data/butte.json.
 *
 * The campus-wide terrain (public/data/terrain.json) is a 64 x 64 grid, about 30 m per cell,
 * which turns the butte into a smooth blob. The hike needs the real ridges, gullies, twin peaks
 * and the saddle by the stadium, so this script fetches the butte alone at about 2.5 m spacing.
 *
 * Sources, tried in order:
 *   1. USGS 3DEP dynamic elevation service (exportImage, best available: 1 m lidar on the butte)
 *   2. OpenTopoData ned10m (USGS 1/3 arc-second, 10 m), sampled on a 10 m grid
 * Elevation is public domain (USGS). Map details © OpenStreetMap contributors (ODbL 1.0).
 *
 * Heights are stored relative to terrain.json's originElevation, in centimetres, as a base64
 * Int16 array (row 0 = north, col 0 = west), same projection as the rest of the data.
 *
 *   node scripts/fetch-butte-data.mjs            fetch and write
 *   node scripts/fetch-butte-data.mjs --require-best   fail unless the 3DEP service answered
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toLatLon, toLocal } from './lib/projection.mjs';
import { encodeHeights } from './lib/heightCodec.mjs';

const HEIGHT_QUANT_CM = 2;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public/data/butte.json');
const TERRAIN = path.join(ROOT, 'public/data/terrain.json');
const REQUIRE_BEST = process.argv.includes('--require-best');

/** Patch bounds in local metres (covers the butte, its trailheads and the stadium saddle). */
export const PATCH = { minX: -660, maxX: 180, minZ: -1140, maxZ: -400 };
const STEP = 2.5;

async function fetchRaw(url, opts = {}, ms = 120000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ac.signal, headers: { 'User-Agent': 'asu-simulator-data-baker/0.1', ...(opts.headers ?? {}) } });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url.slice(0, 80)}`);
    return res;
  } finally {
    clearTimeout(t);
  }
}

function gridSpec() {
  const nx = Math.round((PATCH.maxX - PATCH.minX) / STEP) + 1;
  const nz = Math.round((PATCH.maxZ - PATCH.minZ) / STEP) + 1;
  return { nx, nz };
}

function latLonBox(margin = 0.0004) {
  const nw = toLatLon(PATCH.minX, PATCH.minZ), se = toLatLon(PATCH.maxX, PATCH.maxZ);
  return { west: nw.lon - margin, east: se.lon + margin, north: nw.lat + margin, south: se.lat - margin };
}

/** 1. USGS 3DEP exportImage as an EPSG:4326 float GeoTIFF, then bilinear resample to the local grid. */
async function fromUsgs() {
  const box = latLonBox();
  // about 1.2 m per pixel so the resample to 2.5 m averages real lidar detail
  const W = Math.round(((box.east - box.west) * 111320 * Math.cos((33.428 * Math.PI) / 180)) / 1.2);
  const H = Math.round(((box.north - box.south) * 111320) / 1.2);
  const url = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage'
    + `?bbox=${box.west},${box.south},${box.east},${box.north}&bboxSR=4326&imageSR=4326&size=${W},${H}`
    + '&format=tiff&pixelType=F32&noDataInterpretation=esriNoDataMatchAny&interpolation=RSP_BilinearInterpolation&f=image';
  const res = await fetchRaw(url);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error(`3DEP returned ${buf.length} bytes: ${buf.toString().slice(0, 200)}`);
  const { fromArrayBuffer } = await import('geotiff');
  const tiff = await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const img = await tiff.getImage();
  const [band] = await img.readRasters();
  const w = img.getWidth(), h = img.getHeight();
  const [ox, oy] = img.getOrigin();
  const [rx, ry] = img.getResolution();
  const at = (i, j) => band[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))];
  const sample = (lat, lon) => {
    const fx = (lon - ox) / rx - 0.5, fy = (lat - oy) / ry - 0.5;
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    return at(i, j) * (1 - tx) * (1 - ty) + at(i + 1, j) * tx * (1 - ty) + at(i, j + 1) * (1 - tx) * ty + at(i + 1, j + 1) * tx * ty;
  };
  const { nx, nz } = gridSpec();
  const vals = new Float64Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const { lat, lon } = toLatLon(PATCH.minX + i * STEP, PATCH.minZ + j * STEP);
    vals[j * nx + i] = sample(lat, lon);
  }
  if (vals.some((v) => !Number.isFinite(v) || v < 200 || v > 700)) throw new Error('3DEP raster has no-data cells on the butte');
  return { source: `usgs-3dep-dynamic (exportImage ${w}x${h}, ~${(Math.abs(rx) * 111320 * 0.835).toFixed(1)} m/px)`, vals };
}

/** 2. OpenTopoData ned10m on a 10 m grid, bilinear up to the 2.5 m grid. */
async function fromOpenTopo() {
  const S = 10;
  const cx = Math.round((PATCH.maxX - PATCH.minX) / S) + 1, cz = Math.round((PATCH.maxZ - PATCH.minZ) / S) + 1;
  const pts = [];
  for (let j = 0; j < cz; j++) for (let i = 0; i < cx; i++) pts.push(toLatLon(PATCH.minX + i * S, PATCH.minZ + j * S));
  const coarse = [];
  for (let k = 0; k < pts.length; k += 100) {
    const chunk = pts.slice(k, k + 100);
    const res = await fetchRaw(`https://api.opentopodata.org/v1/ned10m?locations=${chunk.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join('|')}`);
    const json = await res.json();
    for (const r of json.results) coarse.push(r.elevation);
    await new Promise((r) => setTimeout(r, 1100));
  }
  const { nx, nz } = gridSpec();
  const vals = new Float64Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const fx = (i * STEP) / S, fz = (j * STEP) / S;
    const i0 = Math.min(cx - 2, Math.floor(fx)), j0 = Math.min(cz - 2, Math.floor(fz)), tx = fx - i0, tz = fz - j0;
    const c = (a, b) => coarse[b * cx + a];
    vals[j * nx + i] = c(i0, j0) * (1 - tx) * (1 - tz) + c(i0 + 1, j0) * tx * (1 - tz) + c(i0, j0 + 1) * (1 - tx) * tz + c(i0 + 1, j0 + 1) * tx * tz;
  }
  return { source: 'opentopodata-ned10m (10 m grid)', vals };
}

/** OSM details on the butte: peaks, rock outcrops, benches, viewpoints, fences, water tanks, info boards. */
async function fromOverpass() {
  const box = latLonBox(0);
  const b = `${box.south},${box.west},${box.north},${box.east}`;
  const q = `[out:json][timeout:90];
(
  node["natural"~"^(peak|rock|stone|saddle)$"](${b});
  way["natural"~"^(bare_rock|scree|cliff|ridge)$"](${b});
  node["amenity"~"^(bench|shelter|drinking_water|waste_basket)$"](${b});
  node["tourism"~"^(viewpoint|information|artwork)$"](${b});
  way["tourism"~"^(viewpoint|artwork)$"](${b});
  node["historic"](${b});
  way["historic"](${b});
  way["barrier"~"^(fence|wall|retaining_wall|handrail)$"](${b});
  way["man_made"~"^(storage_tank|water_tower|mast|tower)$"](${b});
  node["man_made"~"^(storage_tank|water_tower|mast|tower|survey_point|flagpole)$"](${b});
  way["leisure"="nature_reserve"](${b});
);
out geom tags;`;
  for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter']) {
    try {
      const res = await fetchRaw(url, { method: 'POST', body: new URLSearchParams({ data: q }) });
      const json = await res.json();
      const out = [];
      for (const e of json.elements ?? []) {
        const tags = e.tags ?? {};
        const keep = {};
        for (const k of ['name', 'natural', 'amenity', 'tourism', 'historic', 'barrier', 'man_made', 'leisure', 'ele', 'height', 'material', 'backrest']) if (tags[k]) keep[k] = tags[k];
        if (e.type === 'node') { const p = toLocal(e.lat, e.lon); out.push({ id: e.id, type: 'node', tags: keep, pts: [[+p.x.toFixed(1), +p.z.toFixed(1)]] }); }
        else if (Array.isArray(e.geometry)) out.push({ id: e.id, type: 'way', tags: keep, pts: e.geometry.map((g) => { const p = toLocal(g.lat, g.lon); return [+p.x.toFixed(1), +p.z.toFixed(1)]; }) });
      }
      return out;
    } catch (err) {
      console.warn(`  overpass ${url} failed: ${err.message}`);
    }
  }
  return [];
}

async function main() {
  const terrain = JSON.parse(fs.readFileSync(TERRAIN, 'utf8'));
  const origin = terrain.originElevation;
  let dem;
  try {
    console.log('butte: USGS 3DEP dynamic service');
    dem = await fromUsgs();
  } catch (e) {
    console.warn(`  3DEP failed: ${e.message}`);
    if (REQUIRE_BEST) throw e;
    console.log('butte: OpenTopoData ned10m');
    dem = await fromOpenTopo();
  }
  const { nx, nz } = gridSpec();
  const cm = new Int16Array(nx * nz);
  let max = -Infinity, maxI = 0;
  for (let k = 0; k < cm.length; k++) {
    const rel = dem.vals[k] - origin;
    cm[k] = Math.round(rel * 100);
    if (rel > max) { max = rel; maxI = k; }
  }
  const peak = { x: PATCH.minX + (maxI % nx) * STEP, z: PATCH.minZ + Math.floor(maxI / nx) * STEP, h: +max.toFixed(2) };
  console.log('butte: OpenStreetMap details');
  const osm = await fromOverpass();
  const out = {
    source: dem.source,
    generatedAt: new Date().toISOString(),
    originElevation: origin,
    minX: PATCH.minX, maxX: PATCH.maxX, minZ: PATCH.minZ, maxZ: PATCH.maxZ, nx, nz, step: STEP,
    peak,
    // 2 cm steps (at most 1 cm off), well inside USGS 3DEP's ~10 cm vertical accuracy; see scripts/lib/heightCodec.mjs
    heightsQuantCm: HEIGHT_QUANT_CM,
    heights: encodeHeights(cm, nx, nz, HEIGHT_QUANT_CM),
    osm,
    attribution: 'Elevation: USGS 3DEP (public domain). Map details © OpenStreetMap contributors (ODbL 1.0).',
  };
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote ${path.relative(ROOT, OUT)}: ${nx}x${nz} @ ${STEP} m from ${dem.source}; highest point ${peak.h} m above Old Main at (${peak.x}, ${peak.z}); ${osm.length} OSM features`);
}

main().catch((e) => { console.error(e); process.exit(1); });
