#!/usr/bin/env node
/**
 * Downloads the CC0 textures and character model the simulator uses, and converts
 * textures to WebP so the whole site stays inside the size budget.
 *
 *   node scripts/fetch-assets.mjs           download (GitHub Actions runner) and write public/assets/
 *
 * Sources (all CC0 1.0): Poly Haven (https://polyhaven.com/license), ambientCG
 * (https://docs.ambientcg.com/license/), three.js RobotExpressive (examples/models/gltf/RobotExpressive/README).
 * The list of what was fetched, with source URLs and licences, is written to public/assets/CREDITS.json
 * and ASSETS.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { unzipSync } from 'fflate';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'assets');
const UA = { 'User-Agent': 'asu-simulator-asset-baker/0.1 (CC0 asset fetch for a campus simulator)' };

/** material key -> Poly Haven id, texel density (metres one texture repeat covers), output size */
const POLYHAVEN = {
  brick: { id: 'red_bricks_04', size: 1024 },
  brick2: { id: 'red_brick_03', size: 1024 },
  stucco: { id: 'beige_wall_001', size: 1024 },
  concrete: { id: 'smooth_concrete_floor', size: 1024 },
  aggregate: { id: 'gravel_embedded_concrete', size: 1024 },
  pavers: { id: 'square_concrete_pavers', size: 1024 },
  brickPavers: { id: 'brick_pavement_02', size: 1024 },
  asphalt: { id: 'asphalt_02', size: 1024 },
  granite: { id: 'sandy_gravel', size: 1024 },
  rocky: { id: 'dry_ground_rocks', size: 1024 },
  roofGravel: { id: 'tarred_gravel', size: 512 },
  metal: { id: 'box_profile_metal_sheet', size: 512 },
};
// No HDRI: the sky is procedural (src/world/sky.ts). A 1k HDR was 1.2 MB that nothing loaded.
const HDRI = {};
const AMBIENTCG = { grass: 'Grass004' };
const MODELS = {
  robot: 'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/RobotExpressive/RobotExpressive.glb',
};

async function get(url) {
  const res = await fetch(url, { headers: UA, redirect: 'follow' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
async function getJson(url) { return JSON.parse((await get(url)).toString('utf8')); }

/** Find a map url in a Poly Haven /files response: files[mapKey]['1k']['jpg'].url */
function phUrl(files, keys, res = '1k') {
  for (const k of Object.keys(files)) {
    if (!keys.some((q) => k.toLowerCase() === q.toLowerCase())) continue;
    const r = files[k][res] ?? files[k]['2k'];
    const f = r?.jpg ?? r?.png;
    if (f?.url) return f.url;
  }
  return null;
}

async function webp(buf, file, size, opts = {}) {
  await sharp(buf).resize(size, size, { fit: 'fill' }).webp({ quality: opts.quality ?? 82, effort: 5, ...(opts.lossless ? { lossless: true } : {}) }).toFile(file);
  return fs.statSync(file).size;
}

async function main() {
  fs.mkdirSync(path.join(OUT, 'textures'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'models'), { recursive: true });
  if (Object.keys(HDRI).length) fs.mkdirSync(path.join(OUT, 'sky'), { recursive: true });
  const credits = [];
  let bytes = 0;

  for (const [key, { id, size }] of Object.entries(POLYHAVEN)) {
    const files = await getJson(`https://api.polyhaven.com/files/${id}`);
    const diff = phUrl(files, ['Diffuse', 'diff']);
    const nor = phUrl(files, ['nor_gl']);
    const arm = phUrl(files, ['arm']);
    if (!diff || !nor || !arm) throw new Error(`${id}: missing maps (${Object.keys(files).join(',')})`);
    const dir = path.join(OUT, 'textures', key);
    fs.mkdirSync(dir, { recursive: true });
    bytes += await webp(await get(diff), path.join(dir, 'color.webp'), size);
    // textures.ts decodes normal and ARM maps at 512 px, so anything larger is wasted download
    bytes += await webp(await get(nor), path.join(dir, 'normal.webp'), Math.min(size, 512), { quality: 88 });
    bytes += await webp(await get(arm), path.join(dir, 'arm.webp'), Math.min(size, 512), { quality: 85 });
    credits.push({ key, title: id, source: 'Poly Haven', url: `https://polyhaven.com/a/${id}`, license: 'CC0-1.0' });
    console.log(`  texture ${key} <- ${id}`);
  }

  for (const [key, id] of Object.entries(AMBIENTCG)) {
    const zip = unzipSync(new Uint8Array(await get(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`)));
    const pick = (re) => { const k = Object.keys(zip).find((n) => re.test(n)); if (!k) throw new Error(`${id}: no ${re} in ${Object.keys(zip).join(',')}`); return Buffer.from(zip[k]); };
    const dir = path.join(OUT, 'textures', key);
    fs.mkdirSync(dir, { recursive: true });
    bytes += await webp(pick(/_Color\.jpg$/i), path.join(dir, 'color.webp'), 1024);
    bytes += await webp(pick(/_NormalGL\.jpg$/i), path.join(dir, 'normal.webp'), 512, { quality: 88 });
    // pack AO (R), roughness (G), metalness 0 (B) like Poly Haven's arm map
    const rough = await sharp(pick(/_Roughness\.jpg$/i)).resize(512, 512).greyscale().raw().toBuffer();
    let ao = null;
    try { ao = await sharp(pick(/_AmbientOcclusion\.jpg$/i)).resize(512, 512).greyscale().raw().toBuffer(); } catch { /* optional */ }
    const px = Buffer.alloc(512 * 512 * 3);
    for (let i = 0; i < 512 * 512; i++) { px[i * 3] = ao ? ao[i] : 255; px[i * 3 + 1] = rough[i]; px[i * 3 + 2] = 0; }
    await sharp(px, { raw: { width: 512, height: 512, channels: 3 } }).webp({ quality: 85 }).toFile(path.join(dir, 'arm.webp'));
    bytes += fs.statSync(path.join(dir, 'arm.webp')).size;
    credits.push({ key, title: id, source: 'ambientCG', url: `https://ambientcg.com/view?id=${id}`, license: 'CC0-1.0' });
    console.log(`  texture ${key} <- ambientCG ${id}`);
  }

  for (const [key, id] of Object.entries(HDRI)) {
    const files = await getJson(`https://api.polyhaven.com/files/${id}`);
    const url = files.hdri?.['1k']?.hdr?.url;
    if (!url) throw new Error(`${id}: no 1k hdr`);
    const buf = await get(url);
    fs.writeFileSync(path.join(OUT, 'sky', `${key}.hdr`), buf);
    bytes += buf.length;
    credits.push({ key, title: id, source: 'Poly Haven', url: `https://polyhaven.com/a/${id}`, license: 'CC0-1.0' });
    console.log(`  hdri ${key} <- ${id}`);
  }

  for (const [key, url] of Object.entries(MODELS)) {
    const buf = await get(url);
    fs.writeFileSync(path.join(OUT, 'models', `${key}.glb`), buf);
    bytes += buf.length;
    credits.push({ key, title: 'RobotExpressive by Tomás Laulhé (Quaternius), modifications by Don McCurdy', source: 'three.js examples', url, license: 'CC0-1.0' });
    console.log(`  model ${key}`);
  }
  // Sparky is built offline from the KayKit Knight (scripts/assets/build-sparky-model.mjs) and committed
  const sparky = path.join(OUT, 'models', 'sparky.glb');
  if (fs.existsSync(sparky)) {
    bytes += fs.statSync(sparky).size;
    credits.push({ key: 'sparky', title: 'KayKit Adventurers (Knight) by Kay Lousberg, reshaped into Sparky', source: 'KayKit', url: 'https://kaylousberg.itch.io/kaykit-adventurers', license: 'CC0-1.0' });
  }

  fs.writeFileSync(path.join(OUT, 'CREDITS.json'), JSON.stringify({ generated: new Date().toISOString(), bytes, assets: credits }, null, 1));
  const md = ['# Third-party assets', '', 'Every asset below is CC0 1.0 (public domain dedication). Credit is given anyway.', '',
    '| Use | Asset | Source | Licence |', '|---|---|---|---|',
    ...credits.map((c) => `| ${c.key} | ${c.title} | [${c.source}](${c.url}) | ${c.license} |`), '',
    'Map data © OpenStreetMap contributors (ODbL 1.0). Transit schedules: Valley Metro GTFS (ODC-BY). Elevation: USGS 3DEP (public domain).', ''];
  fs.writeFileSync(path.join(ROOT, 'ASSETS.md'), md.join('\n'));
  console.log(`total ${(bytes / 1048576).toFixed(2)} MB`);
}
main().catch((e) => { console.error(e); process.exit(1); });
