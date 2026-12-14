import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EXTENDED, JERSEY_COLORS, PALETTE, type JerseyColor } from '../config/styleGuide';
import { patch } from '../engine/materials';
import { CLIP_FOR_STATE, FLY_FRAME_TIME, MODEL_SCALE } from './sparkyAnim';

/**
 * Turns the CC0 KayKit "Adventurers" Knight (Kay Lousberg, kaylousberg.com),
 * pre-processed by scripts/assets/build-sparky-model.mjs into sparky.glb, into
 * Sparky the Sun Devil:
 *
 * - The six skinned parts are merged into ONE SkinnedMesh with one material
 *   (1 draw call, 1 in the shadow pass).
 * - Its 8x4 swatch atlas is rebuilt at runtime from the style guide, so the
 *   jersey switch only rewrites a few cells: devil-red skin and hands, near
 *   black hair, jersey tunic and sleeves, trims in the contrasting school colour,
 *   dark shorts and boots. A fresnel rim keeps him readable at night.
 * - Gold curved horns, eye catchlights and a goatee on the head bone, a gold
 *   trident in the right fist, a pointed tail on the hips that sways in the
 *   vertex shader. The pipeline already pulled the ears into points.
 *
 * Output space ("rig space"): metres, feet at y = 0, facing +Z, 1.85 m tall.
 */

/** Bone names in sparky.glb (three.js strips the dots: "handslot.r" -> "handslotr"). */
export const SPARKY_BONES = {
  root: 'root',
  hips: 'hips',
  head: 'head',
  rightPalm: 'handslotr',
  upperArmL: 'upperarml',
  upperArmR: 'upperarmr',
} as const;
export const BODY_MESH_NAME = 'SparkyBody';
export const REQUIRED_CLIPS = [...new Set(Object.values(CLIP_FOR_STATE))];

/** Pivot height (m) for the flying pitch, about the belly. */
export const POSE_PIVOT = 0.85;
/** Model units (GLB space) to rig space. */
const M = (x: number, y: number, z: number) => new THREE.Vector3(x * MODEL_SCALE, y * MODEL_SCALE, z * MODEL_SCALE);

// ---------------------------------------------------------------- atlas

/** The atlas cells the model uses ("col,row", 8 x 4, row 0 at the top), by role. */
const CELLS = {
  skin: ['0,0'], // head, ears, nose, hands, forearms
  hair: ['1,0'], // hair + brows
  eyes: ['2,0'],
  jersey: ['3,0'], // tunic + sleeves
  trim: ['4,0', '7,0', '0,1'], // arm bands, collar + trims, chest sun emblem
  gold: ['1,1', '2,1'], // emblem ribbon, belt buckle
  dark: ['6,0', '7,1', '5,2'], // belt + straps, shorts + trousers, boots
} as const;
const AW = 256, AH = 256, CW = AW / 8, CH = AH / 4;

/** Trim colour that reads against the chosen jersey. */
export function trimColorFor(j: JerseyColor): string { return j === 'Gold' ? PALETTE.ASU_MAROON : PALETTE.ASU_GOLD; }

function roleColors(j: JerseyColor): Record<keyof typeof CELLS, THREE.Color> {
  const dark = new THREE.Color(EXTENDED.SPARKY_DARK);
  return {
    skin: new THREE.Color(EXTENDED.SPARKY_SKIN),
    hair: dark.clone().multiplyScalar(0.55),
    eyes: dark.clone().multiplyScalar(0.25),
    jersey: new THREE.Color(JERSEY_COLORS[j]),
    trim: new THREE.Color(trimColorFor(j)),
    gold: new THREE.Color(PALETTE.ASU_GOLD),
    dark,
  };
}

/** Repaint the atlas for a jersey: each cell a soft top-lit vertical gradient (the source's shading style). */
export function paintAtlas(tex: THREE.DataTexture, j: JerseyColor): void {
  const px = tex.image.data as Uint8Array;
  const srgb = { r: 0, g: 0, b: 0 };
  const colors = roleColors(j);
  for (const role of Object.keys(CELLS) as (keyof typeof CELLS)[]) {
    colors[role].getRGB(srgb, THREE.SRGBColorSpace);
    for (const cell of CELLS[role]) {
      const [col, row] = cell.split(',').map(Number);
      for (let y = 0; y < CH; y++) {
        const f = 1.22 - 0.5 * (y / (CH - 1)); // lighter at the top of each part, deeper below
        const r = Math.min(255, srgb.r * f * 255), g = Math.min(255, srgb.g * f * 255), b = Math.min(255, srgb.b * f * 255);
        for (let x = 0; x < CW; x++) {
          const i = ((row * CH + y) * AW + col * CW + x) * 4;
          px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
        }
      }
    }
  }
  tex.needsUpdate = true;
}

export interface SparkyMaterials {
  /** The whole body: atlas-mapped, with a fresnel rim that brightens at night. */
  body: THREE.MeshStandardMaterial;
  atlas: THREE.DataTexture;
  /** Horns, goatee, catchlights, trident (vertex coloured, gold metal). */
  accent: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  /** uTailPhase (rad), uTailSway (m at the tip). */
  tailUniforms: { uTailPhase: { value: number }; uTailSway: { value: number } };
}

/** Rim light: lifts the silhouette against dusk and night skies (uNight 0..1 from the sky). */
const RIM = /* glsl */ `
{
  float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
  float rim = pow(1.0 - facing, 3.0);
  totalEmissiveRadiance += diffuseColor.rgb * (rim * (0.22 + 1.2 * uNight) + 0.24 * uNight);
}`;

export function createSparkyMaterials(): SparkyMaterials {
  const atlas = new THREE.DataTexture(new Uint8Array(AW * AH * 4), AW, AH, THREE.RGBAFormat);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.flipY = false;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.generateMipmaps = true;
  paintAtlas(atlas, 'Gold');
  const body = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.62, metalness: 0, envMapIntensity: 0.8 });
  body.name = 'sparky';
  patch(body, { key: 'asu-sparky-body', emissive: RIM });

  const accent = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.55, envMapIntensity: 1.1 });
  // near-white vertices (the eye catchlights) glow a little so the eyes always read alive
  // gold metal goes near black against a night sky: the same rim keeps the horns and trident reading
  patch(accent, { key: 'asu-sparky-accent', emissive: `totalEmissiveRadiance += vColor.rgb * smoothstep(0.6, 0.8, min(vColor.r, min(vColor.g, vColor.b))) * 0.5;\n${RIM}` });

  const tailUniforms = { uTailPhase: { value: 0 }, uTailSway: { value: 0.08 } };
  const tail = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, envMapIntensity: 0.8 });
  patch(tail, {
    key: 'asu-sparky-tail',
    uniforms: tailUniforms,
    vertexDecl: 'attribute float aTail;\nuniform float uTailPhase;\nuniform float uTailSway;',
    // travelling wave down the tail: the root stays put, the tip whips
    vertexPre: /* glsl */ `
      float tw = pow(aTail, 1.4);
      transformed.x += sin(uTailPhase - aTail * 2.6) * uTailSway * tw;
      transformed.y += cos(uTailPhase * 0.5 - aTail * 2.0) * uTailSway * 0.35 * tw;`,
    emissive: RIM,
  });
  return { body, atlas, accent, tail, tailUniforms };
}

export function applyJersey(mats: SparkyMaterials, j: JerseyColor): void {
  paintAtlas(mats.atlas, j);
}

export interface SparkyRig {
  /** Rig space container: add under the avatar root. */
  root: THREE.Group;
  /** Pitch / hover group (pivot at POSE_PIVOT) for the flying pose. */
  pose: THREE.Group;
  /** The GLB scene: the AnimationMixer's root (bones resolve by name under it). */
  model: THREE.Object3D;
  body: THREE.SkinnedMesh;
  clips: Map<string, THREE.AnimationClip>;
  bones: Record<keyof typeof SPARKY_BONES, THREE.Object3D>;
  /** Model y offset at rest (m). */
  modelY: number;
  /** How far the hips rise at the held fly frame (m); subtract while flying. */
  flyLift: number;
  attachments: { head: THREE.Mesh; trident: THREE.Mesh; tail: THREE.Mesh };
  /** Trident grip point and the palm bone's rest matrix, both in rig space (for keeping the staff upright). */
  tridentGrip: THREE.Vector3;
  palmRest: THREE.Matrix4;
}

interface GltfLike { scene: THREE.Object3D; animations: THREE.AnimationClip[] }

/** A plain float copy of an attribute (the GLB's are quantized, possibly interleaved). */
function floatAttr(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, Ctor: typeof Float32Array | typeof Uint16Array = Float32Array): THREE.BufferAttribute {
  const out = new Ctor(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  return new THREE.BufferAttribute(out, a.itemSize);
}

export function buildSparkyRig(gltf: GltfLike, mats: SparkyMaterials): SparkyRig {
  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const flyLift = measureFlyLift(model, gltf.animations);

  const parts: THREE.SkinnedMesh[] = [];
  model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) parts.push(o as THREE.SkinnedMesh); });
  if (!parts.length) throw new Error('sparky: no skinned parts');
  const first = parts[0];
  // Bring every part into the first part's bind space, then merge into one geometry.
  const toFirst = new THREE.Matrix4();
  const geos = parts.map((p) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', floatAttr(p.geometry.attributes.position));
    g.setAttribute('normal', floatAttr(p.geometry.attributes.normal));
    g.setAttribute('uv', floatAttr(p.geometry.attributes.uv));
    // skin indices refer to each part's own skeleton: re-point them at the first part's bones
    const map = p.skeleton.bones.map((b) => first.skeleton.bones.indexOf(b));
    if (map.some((i) => i < 0)) throw new Error('sparky: parts do not share a skeleton');
    const si = floatAttr(p.geometry.attributes.skinIndex, Uint16Array);
    for (let i = 0; i < si.array.length; i++) (si.array as Uint16Array)[i] = map[si.array[i]];
    g.setAttribute('skinIndex', si);
    g.setAttribute('skinWeight', floatAttr(p.geometry.attributes.skinWeight));
    g.setIndex(p.geometry.index ? Array.from(p.geometry.index.array as ArrayLike<number>) : Array.from({ length: p.geometry.attributes.position.count }, (_, i) => i));
    // Each part is quantized on its own, with the dequantization folded into its inverse bind
    // matrices: re-express it in the first part's space, where first.skeleton's inverses hold.
    const b = p.skeleton.bones[0], j = first.skeleton.bones.indexOf(b);
    toFirst.copy(first.skeleton.boneInverses[j]).invert().multiply(p.skeleton.boneInverses[0]);
    toFirst.premultiply(first.bindMatrixInverse).multiply(p.bindMatrix);
    g.applyMatrix4(toFirst);
    return g;
  });
  const geo = mergeGeometries(geos, false);
  if (!geo) throw new Error('sparky: could not merge body');
  const holder = first.parent ?? model;
  const local = first.matrix.clone();
  for (const p of parts) { p.removeFromParent(); p.geometry.dispose(); (p.material as THREE.Material).dispose(); }
  model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) (m.material as THREE.MeshStandardMaterial).map?.dispose(); });

  const body = new THREE.SkinnedMesh(geo, mats.body);
  body.name = BODY_MESH_NAME;
  body.castShadow = true;
  body.frustumCulled = false; // always near the camera; bind-pose bounds go stale once animated
  local.decompose(body.position, body.quaternion, body.scale); // where the first part hung, so its bind matrix holds
  holder.add(body);
  model.updateMatrixWorld(true);
  body.bind(first.skeleton, first.bindMatrix);

  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of gltf.animations) clips.set(c.name, c);

  // Rig space: root -> pose (pivot) -> model (scaled GLB)
  const root = new THREE.Group();
  root.name = 'sparky:rig';
  const pose = new THREE.Group();
  pose.position.y = POSE_PIVOT;
  root.add(pose);
  model.scale.setScalar(MODEL_SCALE);
  const modelY = -POSE_PIVOT;
  model.position.y = modelY;
  pose.add(model);
  root.updateMatrixWorld(true);

  const bone = (k: keyof typeof SPARKY_BONES) => {
    const b = model.getObjectByName(SPARKY_BONES[k]);
    if (!b) throw new Error(`sparky: bone ${SPARKY_BONES[k]} missing`);
    return b;
  };
  const boneMap = {} as Record<keyof typeof SPARKY_BONES, THREE.Object3D>;
  for (const k of Object.keys(SPARKY_BONES) as (keyof typeof SPARKY_BONES)[]) boneMap[k] = bone(k);

  const head = attach(root, boneMap.head, headAccessoryGeometry(), mats.accent, 'sparky:horns');
  const trident = attach(root, boneMap.rightPalm, tridentGeometry(), mats.accent, 'sparky:trident');
  const tail = attach(root, boneMap.hips, tailGeometry(), mats.tail, 'sparky:tail');

  const palmRest = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(boneMap.rightPalm.matrixWorld);
  return { root, pose, model, body, clips, bones: boneMap, modelY, flyLift, attachments: { head, trident, tail }, tridentGrip: TRIDENT_GRIP.clone(), palmRest };
}

/** Parent `geo` (authored in rig space, rest pose) to `bone` so it follows it. */
function attach(root: THREE.Object3D, bone: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const boneInRig = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(bone.matrixWorld);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(boneInRig.invert());
  bone.add(mesh);
  return mesh;
}

/** Hips rise at the held fly frame, in metres at mascot scale (restores the pose afterwards). */
function measureFlyLift(model: THREE.Object3D, clips: THREE.AnimationClip[]): number {
  const clip = clips.find((c) => c.name === CLIP_FOR_STATE.fly);
  const hips = model.getObjectByName(SPARKY_BONES.hips);
  if (!clip || !hips) return 0;
  const saved: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][] = [];
  model.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  const p = new THREE.Vector3();
  model.updateMatrixWorld(true);
  const restY = hips.getWorldPosition(p).y;
  const mixer = new THREE.AnimationMixer(model);
  mixer.clipAction(clip).play();
  mixer.setTime(FLY_FRAME_TIME);
  model.updateMatrixWorld(true);
  const flyY = hips.getWorldPosition(p).y;
  mixer.stopAllAction();
  mixer.uncacheRoot(model);
  for (const [o, pos, q, s] of saved) { o.position.copy(pos); o.quaternion.copy(q); o.scale.copy(s); }
  model.updateMatrixWorld(true);
  return (flyY - restY) * MODEL_SCALE;
}

// ---------------------------------------------------------------- accessories

/** Tube along `curve` whose radius follows `radius(s)`, s = 0..1. */
function taperedTube(curve: THREE.Curve<THREE.Vector3>, segs: number, radial: number, radius: (s: number) => number, extra?: (s: number) => number): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [], nrm: number[] = [], sAttr: number[] = [], idx: number[] = [];
  const p = new THREE.Vector3(), d = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    curve.getPointAt(s, p);
    const r = radius(s);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      d.copy(frames.normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      pos.push(p.x + d.x * r, p.y + d.y * r, p.z + d.z * r);
      nrm.push(d.x, d.y, d.z);
      sAttr.push(extra ? extra(s) : s);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * (radial + 1) + j, b = a + radial + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aTail', new THREE.Float32BufferAttribute(sAttr, 1));
  g.setIndex(idx);
  return g;
}

/** Keep only position/normal (+ aTail), add a flat vertex colour. */
function paint(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, tail = 1): THREE.BufferGeometry {
  const out = g.index ? g : g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'aTail') out.deleteAttribute(k);
  const n = out.attributes.position.count;
  const c = new THREE.Color(color);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!out.attributes.aTail) out.setAttribute('aTail', new THREE.BufferAttribute(new Float32Array(n).fill(tail), 1));
  return out;
}

/** A primitive placed so its +Y axis runs from `from` along `dir`. */
function placed(g: THREE.BufferGeometry, at: THREE.Vector3, dir: THREE.Vector3, squash?: THREE.Vector3): THREE.BufferGeometry {
  if (squash) g.scale(squash.x, squash.y, squash.z);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
  g.translate(at.x, at.y, at.z);
  return g;
}

/** Two gold horns curving up and out of the hair, eye catchlights and a pointed goatee (rig space). */
export function headAccessoryGeometry(): THREE.BufferGeometry {
  const gold = PALETTE.ASU_GOLD, dark = new THREE.Color(EXTENDED.SPARKY_DARK).multiplyScalar(0.55);
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    // base sunk into the swept hair (top 2.31, sides +-0.49), sweeping out, then hooking up and slightly back
    const curve = new THREE.CatmullRomCurve3([
      M(sx * 0.3, 2.0, 0.12), M(sx * 0.46, 2.2, 0.14), M(sx * 0.6, 2.42, 0.1), M(sx * 0.63, 2.64, 0.0), M(sx * 0.56, 2.8, -0.1),
    ]);
    parts.push(paint(taperedTube(curve, 14, 10, (s) => 0.075 * Math.pow(1 - s, 0.8) + 0.003), gold));
    // catchlights on the eyes (centres +-0.203, 1.606, front z 0.445), same side on both
    parts.push(paint(placed(new THREE.SphereGeometry(0.022, 8, 6), M(sx * 0.203 - 0.025, 1.63, 0.44), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0.5, 1)), EXTENDED.EYE_WHITE));
  }
  // Pointed goatee under the smirk
  parts.push(paint(placed(new THREE.ConeGeometry(0.06, 0.2, 7), M(0, 1.27, 0.38), new THREE.Vector3(0, -1, 0.45), new THREE.Vector3(1, 1, 0.6)), dark));
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('sparky: horns');
  return g;
}

/** Grip point in the right fist (T-pose rest; rig space). */
const TRIDENT_GRIP = M(-0.86, 1.06, 0);
/** The staff leans out from the body (rad) so it never crosses the face from behind or the front. */
export const TRIDENT_LEAN = 0.16;

/** Gold trident held through the right fist, tines spread sideways, leaning out (rig space). */
export function tridentGeometry(): THREE.BufferGeometry {
  const c = TRIDENT_GRIP;
  const gold = PALETTE.ASU_GOLD;
  const parts: THREE.BufferGeometry[] = [];
  const bottom = c.y - 0.78, top = c.y + 0.85;
  parts.push(paint(new THREE.CylinderGeometry(0.02, 0.024, top - bottom, 8).translate(c.x, (top + bottom) / 2, c.z), gold));
  parts.push(paint(new THREE.SphereGeometry(0.034, 8, 6).translate(c.x, bottom, c.z), gold)); // butt cap
  parts.push(paint(new THREE.CylinderGeometry(0.034, 0.026, 0.06, 8).translate(c.x, top - 0.02, c.z), gold)); // collar
  // crossbar curving up at the ends, then three tines with barbed tips
  const bar = new THREE.CatmullRomCurve3([
    new THREE.Vector3(c.x - 0.15, top + 0.1, c.z), new THREE.Vector3(c.x - 0.1, top + 0.02, c.z),
    new THREE.Vector3(c.x, top, c.z), new THREE.Vector3(c.x + 0.1, top + 0.02, c.z), new THREE.Vector3(c.x + 0.15, top + 0.1, c.z),
  ]);
  parts.push(paint(taperedTube(bar, 10, 6, () => 0.018), gold));
  for (const sx of [-1, 0, 1]) {
    const base = new THREE.Vector3(c.x + sx * 0.15, top + (sx ? 0.1 : 0), c.z);
    const len = sx ? 0.2 : 0.3;
    parts.push(paint(new THREE.CylinderGeometry(0.014, 0.017, len, 6).translate(base.x, base.y + len / 2, base.z), gold));
    parts.push(paint(placed(new THREE.ConeGeometry(0.04, 0.11, 4), new THREE.Vector3(base.x, base.y + len + 0.045, base.z), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 1, 0.45)), gold));
  }
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('sparky: trident');
  // lean the top outward (toward -X, Sparky's right) about the grip
  g.translate(-c.x, -c.y, -c.z).rotateZ(TRIDENT_LEAN).translate(c.x, c.y, c.z);
  return g;
}

/** Pointed devil tail from the small of the back: droops, then curls up to a gold spade (rig space). */
export function tailGeometry(): THREE.BufferGeometry {
  const pts = [M(0, 0.55, -0.26), M(0, 0.45, -0.5), M(0.03, 0.4, -0.78), M(0.06, 0.52, -1.0), M(0.05, 0.76, -1.1), M(0.03, 0.94, -1.06)];
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = paint(taperedTube(curve, 24, 8, (s) => 0.04 * (1 - s * 0.55)), EXTENDED.SPARKY_SKIN);
  const end = curve.getPointAt(1), dir = curve.getTangentAt(1);
  // spade: a flattened 4-sided cone pointing along the tail, plus a short back-cone
  const tip = paint(placed(new THREE.ConeGeometry(0.09, 0.2, 4).translate(0, 0.08, 0), end, dir, new THREE.Vector3(1, 1, 0.3)), PALETTE.ASU_GOLD);
  const back = paint(placed(new THREE.ConeGeometry(0.09, 0.07, 4).rotateX(Math.PI).translate(0, -0.035, 0), end, dir, new THREE.Vector3(1, 1, 0.3)), PALETTE.ASU_GOLD);
  const g = mergeGeometries([tube, tip, back], false);
  if (!g) throw new Error('sparky: tail');
  return g;
}
