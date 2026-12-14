// Builds public/assets/models/sparky.glb from the CC0 KayKit "Adventurers" pack
// (Kay Lousberg, kaylousberg.com): the Knight, whose clean-shaven head,
// smirk and swept-back hair read closest to Sparky. One-off asset step, not part of `npm run build`.
//
//   npm i --no-save @gltf-transform/core@4 @gltf-transform/extensions@4 @gltf-transform/functions@4 meshoptimizer
//   node scripts/assets/build-sparky-model.mjs <path to KayKit Knight.glb>
//
// What it does: drops the helmet, cape and weapons; pulls the ears into devil points;
// moves the gloves onto the skin swatch and the boots and tunic skirt onto dark swatches
// (the runtime paints the atlas from src/config/styleGuide.ts); keeps only the clips the
// game plays; resamples + quantizes + meshopt-compresses everything.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, resample, quantize, meshopt, weld, unweld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const [src, ...flags] = process.argv.slice(2);
const OUT = flags.find((f) => f.startsWith('--out='))?.slice(6) ?? 'public/assets/models/sparky.glb';

export const KEEP_CLIPS = ['Idle', 'Walking_A', 'Running_A', 'Jump_Start', 'Jump_Idle', 'Jump_Land', 'Jump_Full_Short', 'Cheer', 'Interact'];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(src);
const root = doc.getRoot();

// Props (hat, cape, weapons, shield, mug) are the only unskinned meshes: drop them all.
for (const n of root.listNodes()) if (n.getMesh() && !n.getSkin()) n.dispose();
// Disposing an Animation leaves its samplers alive (and their keyframe accessors with them), so free those first.
for (const a of root.listAnimations()) {
  if (KEEP_CLIPS.includes(a.getName())) continue;
  for (const c of a.listChannels()) c.dispose();
  for (const smp of a.listSamplers()) smp.dispose();
  a.dispose();
}

// ---- shape and recolour: devil ears, red hands, dark shorts and boots ----
// Ears: the two small skin components at the sides of the head; pull their tops up, out and back into points.
for (const node of root.listNodes()) {
  if (!/Head$/.test(node.getName())) continue;
  for (const prim of node.getMesh().listPrimitives()) {
    const pos = prim.getAttribute('POSITION'), idx = prim.getIndices().getArray();
    const parent = Array.from({ length: pos.getCount() }, (_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    // vertices split at UV seams share a position: union those too
    const key = new Map();
    for (let i = 0; i < pos.getCount(); i++) {
      const k = pos.getElement(i, []).map((v) => v.toFixed(4)).join();
      if (key.has(k)) parent[find(i)] = find(key.get(k)); else key.set(k, i);
    }
    for (let t = 0; t < idx.length; t += 3) { parent[find(idx[t + 1])] = find(idx[t]); parent[find(idx[t + 2])] = find(idx[t]); }
    const comps = new Map();
    for (let i = 0; i < pos.getCount(); i++) { const r = find(i); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(i); }
    let ears = 0;
    for (const verts of comps.values()) {
      const xs = verts.map((i) => Math.abs(pos.getElement(i, [])[0]));
      if (Math.min(...xs) < 0.33 || Math.max(...xs) > 0.6) continue;
      ears++;
      for (const i of verts) {
        const p = pos.getElement(i, []);
        const t = Math.max(0, (p[1] - 1.36) / 0.3);
        pos.setElement(i, [p[0] + Math.sign(p[0]) * t * t * 0.07, p[1] + t * t * 0.2, p[2] - t * t * 0.06]);
      }
    }
    console.log('ears shaped:', ears);
  }
}
await doc.transform(unweld());
const cellOf = (u, v) => [Math.floor(u * 8), Math.floor(v * 4)];
const remap = (name, col, row, c) => {
  if (col === 3 && row === 0) {
    if (/Arm/.test(name) && Math.abs(c[0]) > 0.55) return [0, 0]; // gloves + forearms -> red skin
    if (/Leg/.test(name)) return [5, 2]; // boots -> dark
    if (/Body/.test(name) && c[1] < 0.5) return [7, 1]; // tunic skirt -> shorts
  }
  return null;
};
let moved = 0;
for (const node of root.listNodes()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  for (const prim of mesh.listPrimitives()) {
    const pos = prim.getAttribute('POSITION'), uv = prim.getAttribute('TEXCOORD_0');
    for (let t = 0; t < pos.getCount(); t += 3) {
      const c = [0, 0, 0], u = [0, 0];
      for (let k = 0; k < 3; k++) { const p = pos.getElement(t + k, []), q = uv.getElement(t + k, []); for (let j = 0; j < 3; j++) c[j] += p[j] / 3; u[0] += q[0] / 3; u[1] += q[1] / 3; }
      const [col, row] = cellOf(u[0], u[1]);
      const to = remap(node.getName(), col, row, c);
      if (!to) continue;
      moved++;
      for (let k = 0; k < 3; k++) { const q = uv.getElement(t + k, []); uv.setElement(t + k, [q[0] + (to[0] - col) / 8, q[1] + (to[1] - row) / 4]); }
    }
  }
}
console.log('triangles recoloured:', moved);

// The swatch atlas is painted at runtime from the style guide (src/player/sparkyModel.ts), so drop the PNG.
for (const m of root.listMaterials()) { m.setBaseColorTexture(null); m.setName('sparky'); }
for (const t of root.listTextures()) t.dispose();

await doc.transform(prune({ keepAttributes: true }), dedup(), weld(), resample({ tolerance: 1e-4 }));

// Drop channels that only hold the bone's rest value (most scale + translation tracks).
const near = (a, b, eps) => a.every((v, i) => Math.abs(v - b[i]) < eps);
let dropped = 0;
for (const anim of root.listAnimations()) {
  for (const ch of anim.listChannels()) {
    const node = ch.getTargetNode(), path = ch.getTargetPath(), out = ch.getSampler().getOutput();
    const rest = path === 'rotation' ? node.getRotation() : path === 'scale' ? node.getScale() : node.getTranslation();
    let constant = true;
    for (let i = 0; i < out.getCount() && constant; i++) constant = near(out.getElement(i, []), rest, path === 'translation' ? 1e-4 : 1e-5);
    if (constant) { ch.getSampler().dispose(); ch.dispose(); dropped++; }
  }
}
console.log('dropped rest-pose channels:', dropped);

await doc.transform(
  prune({ keepAttributes: true }), dedup(),
  quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizeWeight: 8 }),
  prune({ keepAttributes: true }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  prune({ keepAttributes: true }),
);
await io.write(OUT, doc);
console.log('wrote', OUT);
