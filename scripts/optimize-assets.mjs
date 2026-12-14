#!/usr/bin/env node
/**
 * Shrinks what scripts/fetch-assets.mjs writes to public/assets/ so the first visit downloads less.
 * Idempotent: safe to run again, it only touches files that are still larger than they need to be.
 *
 *   node scripts/optimize-assets.mjs            rewrite public/assets in place
 *   node scripts/optimize-assets.mjs --check    exit 1 if anything still needs optimizing (CI gate)
 *
 * - Normal maps: src/engine/textures.ts decodes normal and ARM maps at 512 px on every device, so any
 *   larger file is downloaded and then thrown away by the browser's resize. They are re-encoded at 512.
 * - glTF models: meshopt geometry + animation compression (EXT_meshopt_compression), quantized
 *   attributes, deduplicated accessors. Meshopt decodes faster than Draco and is built to be
 *   followed by HTTP gzip, which GitHub Pages applies to model/gltf-binary.
 *   The loader must call setMeshoptDecoder(MeshoptDecoder) (src/player/avatar.ts does).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, meshopt, resample } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'public', 'assets');
const CHECK = process.argv.includes('--check');
/** Size the runtime decodes each map at (must match makeArrays() in src/engine/textures.ts). */
export const DECODE_SIZE = { normal: 512, arm: 512 };
export const NORMAL_QUALITY = 88;

let todo = 0, saved = 0;

async function textures() {
  const dir = path.join(ASSETS, 'textures');
  if (!fs.existsSync(dir)) return;
  for (const key of fs.readdirSync(dir)) {
    for (const [map, size] of Object.entries(DECODE_SIZE)) {
      const f = path.join(dir, key, `${map}.webp`);
      if (!fs.existsSync(f)) continue;
      const buf = fs.readFileSync(f);
      const { width = 0 } = await sharp(buf).metadata();
      if (width <= size) continue;
      todo++;
      if (CHECK) { console.log(`  needs optimizing: textures/${key}/${map}.webp (${width}px > ${size}px)`); continue; }
      const out = await sharp(buf).resize(size, size, { kernel: 'lanczos3' })
        .webp({ quality: map === 'normal' ? NORMAL_QUALITY : 85, effort: 6 }).toBuffer();
      fs.writeFileSync(f, out);
      saved += buf.length - out.length;
      console.log(`  textures/${key}/${map}.webp ${width}px -> ${size}px, ${(buf.length / 1024).toFixed(0)} KB -> ${(out.length / 1024).toFixed(0)} KB`);
    }
  }
}

async function models() {
  const dir = path.join(ASSETS, 'models');
  if (!fs.existsSync(dir)) return;
  await MeshoptEncoder.ready; await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.glb'))) {
    const f = path.join(dir, name);
    const before = fs.statSync(f).size;
    const doc = await io.read(f);
    if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === EXTMeshoptCompression.EXTENSION_NAME)) continue;
    todo++;
    if (CHECK) { console.log(`  needs optimizing: models/${name} (no meshopt compression)`); continue; }
    // no prune(): keep every node (bone names are an API for src/player). resample() drops redundant animation keys losslessly.
    await doc.transform(dedup(), resample(), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    await io.write(f, doc);
    const after = fs.statSync(f).size;
    saved += before - after;
    console.log(`  models/${name} ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB (meshopt)`);
  }
}

await textures();
await models();
if (CHECK) {
  if (todo) { console.error(`${todo} asset(s) are larger than the runtime needs; run node scripts/optimize-assets.mjs`); process.exit(1); }
  console.log('assets: all optimized');
} else console.log(todo ? `optimized ${todo} asset(s), saved ${(saved / 1048576).toFixed(2)} MB` : 'assets: nothing to do');
