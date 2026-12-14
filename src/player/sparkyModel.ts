import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EXTENDED, JERSEY_COLORS, PALETTE, type JerseyColor } from '../config/styleGuide';
import { patch, withAsuFog } from '../engine/materials';
import { CLIP_FOR_STATE, FLY_FRAME_TIME, MODEL_SCALE } from './sparkyAnim';

/**
 * Turns three.js's RobotExpressive (CC0; "RobotExpressive by Tomas Laulhe
 * (Quaternius), modifications by Don McCurdy") into Sparky the Sun Devil.
 *
 * - The 19 rigid + skinned parts are rebaked into ONE SkinnedMesh with a group
 *   per material (6 draw calls instead of 19, and the same again saved in the
 *   shadow pass). Rigid parts become 100%-weighted to the bone they hung from.
 * - Maroon glossy skin, switchable jersey on the torso shell, gold head bands,
 *   dark gloves/boots, glossy black eyes.
 * - Gold curved horns, a smirk and a goatee on the Head bone, a gold trident in
 *   the right palm, a pointed tail on the Hips that sways in the vertex shader.
 *
 * Output space ("rig space"): metres, feet at y = 0, facing +Z, 1.85 m tall.
 */

/** Bone names in robot.glb that Sparky's attachments and procedural poses use. */
export const SPARKY_BONES = {
  root: 'Bone',
  body: 'Body',
  hips: 'Hips',
  head: 'Head',
  rightPalm: 'Palm2R',
  upperArmL: 'UpperArmL',
  upperArmR: 'UpperArmR',
} as const;
export const BODY_MESH_NAME = 'SparkyBody';
export const REQUIRED_CLIPS = [...new Set(Object.values(CLIP_FOR_STATE))];

/** Feet sit at -0.02 model units in the GLB. */
const FEET_OFFSET = 0.02 * MODEL_SCALE;
/** Pivot height (m) for the flying pitch, about the belly. */
export const POSE_PIVOT = 0.85;
/** Model units (GLB space, as loaded) to rig space. */
const M = (x: number, y: number, z: number) => new THREE.Vector3(x * MODEL_SCALE, y * MODEL_SCALE + FEET_OFFSET, z * MODEL_SCALE);

export type Slot = 'skin' | 'jersey' | 'trim' | 'gold' | 'dark' | 'face';
export const SLOT_ORDER: Slot[] = ['skin', 'jersey', 'trim', 'gold', 'dark', 'face'];

/** Which Sparky material each RobotExpressive part gets. */
export function slotFor(meshName: string, materialName: string): Slot {
  if (materialName === 'Black') return 'face';
  if (materialName === 'Main') return meshName === 'Torso_3' ? 'jersey' : 'skin';
  // 'Grey': head rivet bands -> gold, shoulder caps + waist ring -> jersey trim, hands + feet -> dark gloves/boots
  if (meshName === 'Head_2') return 'gold';
  if (meshName === 'Torso_2') return 'trim';
  return 'dark';
}

export interface SparkyMaterials {
  slots: Record<Slot, THREE.MeshStandardMaterial>;
  /** Horns, smirk, goatee, trident (vertex coloured, gold metal). */
  accent: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  /** uTailPhase (rad), uTailSway (m at the tip). */
  tailUniforms: { uTailPhase: { value: number }; uTailSway: { value: number } };
}

export function createSparkyMaterials(): SparkyMaterials {
  const skin = new THREE.MeshPhysicalMaterial({
    color: EXTENDED.SPARKY_SKIN, roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.28,
    sheen: 0.25, sheenColor: new THREE.Color(PALETTE.ASU_MAROON), sheenRoughness: 0.6, envMapIntensity: 0.9,
  });
  const jersey = new THREE.MeshStandardMaterial({ color: PALETTE.ASU_GOLD, roughness: 0.72, metalness: 0, envMapIntensity: 0.6 });
  const trim = new THREE.MeshStandardMaterial({ color: PALETTE.ASU_MAROON, roughness: 0.5, metalness: 0.1, envMapIntensity: 0.7 });
  const gold = new THREE.MeshStandardMaterial({ color: PALETTE.ASU_GOLD, roughness: 0.3, metalness: 0.75, envMapIntensity: 1.1 });
  const dark = new THREE.MeshStandardMaterial({ color: EXTENDED.SPARKY_DARK, roughness: 0.45, metalness: 0.15, envMapIntensity: 0.8 });
  const face = new THREE.MeshStandardMaterial({ color: new THREE.Color(EXTENDED.SPARKY_DARK).multiplyScalar(0.3), roughness: 0.12, metalness: 0, envMapIntensity: 1.3 });
  const slots: Record<Slot, THREE.MeshStandardMaterial> = { skin, jersey, trim, gold, dark, face };
  for (const s of SLOT_ORDER) withAsuFog(slots[s], `sparky-${s}`);

  const accent = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.55, envMapIntensity: 1.1 });
  // near-white vertices (the eye catchlights) glow a little so the eyes always read alive
  patch(accent, { key: 'asu-sparky-accent', emissive: 'totalEmissiveRadiance += vColor.rgb * smoothstep(0.6, 0.8, min(vColor.r, min(vColor.g, vColor.b))) * 0.5;' });

  const tailUniforms = { uTailPhase: { value: 0 }, uTailSway: { value: 0.08 } };
  const tail = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.28, envMapIntensity: 0.9 });
  patch(tail, {
    key: 'asu-sparky-tail',
    uniforms: tailUniforms,
    vertexDecl: 'attribute float aTail;\nuniform float uTailPhase;\nuniform float uTailSway;',
    // travelling wave down the tail: the root stays put, the tip whips
    vertexPre: /* glsl */ `
      float tw = pow(aTail, 1.4);
      transformed.x += sin(uTailPhase - aTail * 2.6) * uTailSway * tw;
      transformed.y += cos(uTailPhase * 0.5 - aTail * 2.0) * uTailSway * 0.35 * tw;`,
  });
  return { slots, accent, tail, tailUniforms };
}

/** Trim colour that reads against the chosen jersey. */
export function trimColorFor(j: JerseyColor): string { return j === 'Gold' ? PALETTE.ASU_MAROON : PALETTE.ASU_GOLD; }

export function applyJersey(mats: SparkyMaterials, j: JerseyColor): void {
  mats.slots.jersey.color.set(JERSEY_COLORS[j]);
  mats.slots.trim.color.set(trimColorFor(j));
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
  /** Morph index of the robot's Angry face (sly brows), or -1. */
  angryMorph: number;
  attachments: { head: THREE.Mesh; trident: THREE.Mesh; tail: THREE.Mesh };
  /** Trident grip point and the palm bone's rest matrix, both in rig space (for keeping the staff upright). */
  tridentGrip: THREE.Vector3;
  palmRest: THREE.Matrix4;
}

interface GltfLike { scene: THREE.Object3D; animations: THREE.AnimationClip[] }

export function buildSparkyRig(gltf: GltfLike, mats: SparkyMaterials): SparkyRig {
  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const flyLift = measureFlyLift(model, gltf.animations);

  const sources: THREE.Mesh[] = [];
  let skeletonBones: THREE.Bone[] | null = null;
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    sources.push(m);
    const sk = (o as THREE.SkinnedMesh).skeleton;
    if (sk && !skeletonBones) skeletonBones = sk.bones.slice();
  });
  if (!skeletonBones) {
    const bones: THREE.Bone[] = [];
    model.traverse((o) => { if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone); });
    skeletonBones = bones;
  }
  const bones: THREE.Bone[] = skeletonBones;
  const boneIndex = new Map<THREE.Object3D, number>(bones.map((b, i) => [b, i]));

  // Morph targets live on the three head parts (Angry, Surprised, Sad)
  let morphNames: string[] = [];
  for (const m of sources) {
    if (m.morphTargetDictionary && Object.keys(m.morphTargetDictionary).length > morphNames.length) {
      const dict = m.morphTargetDictionary;
      morphNames = Object.keys(dict).sort((a, b) => dict[a] - dict[b]);
    }
  }

  const perSlot = new Map<Slot, THREE.BufferGeometry[]>();
  for (const m of sources) {
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
    const slot = slotFor(m.name, mat.name);
    const g = bakeToRest(m, boneIndex, morphNames.length);
    if (!perSlot.has(slot)) perSlot.set(slot, []);
    perSlot.get(slot)!.push(g);
  }
  const slotGeos: THREE.BufferGeometry[] = [];
  const slotMats: THREE.Material[] = [];
  for (const s of SLOT_ORDER) {
    const list = perSlot.get(s);
    if (!list) continue;
    const merged = mergeGeometries(list, false);
    if (!merged) throw new Error(`sparky: could not merge ${s}`);
    slotGeos.push(merged);
    slotMats.push(mats.slots[s]);
  }
  const geo = mergeGeometries(slotGeos, true);
  if (!geo) throw new Error('sparky: could not merge body');
  morphNames.forEach((n, i) => { const a = geo.morphAttributes.position?.[i]; if (a) a.name = n; });

  // Drop the source parts (and the now empty hand groups)
  for (const m of sources) m.removeFromParent();
  for (const n of ['HandR', 'HandL']) {
    const grp = model.getObjectByName(n);
    if (grp && !(grp as THREE.Bone).isBone && grp.children.length === 0) grp.removeFromParent();
  }

  const body = new THREE.SkinnedMesh(geo, slotMats);
  body.name = BODY_MESH_NAME;
  body.castShadow = true;
  body.frustumCulled = false; // always near the camera; bind-pose bounds go stale once animated
  model.add(body);
  model.updateMatrixWorld(true);
  body.bind(new THREE.Skeleton(bones), body.matrixWorld);
  body.updateMorphTargets();
  const angryMorph = body.morphTargetDictionary?.Angry ?? -1;

  // Clips: the three head parts each had a morph track; one now drives the merged body
  const clips = new Map<string, THREE.AnimationClip>();
  for (const c of gltf.animations) {
    const clip = c.clone();
    let kept = false;
    clip.tracks = clip.tracks.filter((t) => {
      if (!t.name.endsWith('.morphTargetInfluences')) return true;
      if (kept) return false;
      kept = true;
      t.name = `${BODY_MESH_NAME}.morphTargetInfluences`;
      return true;
    });
    clips.set(clip.name, clip);
  }

  // Rig space: root -> pose (pivot) -> model (scaled GLB)
  const root = new THREE.Group();
  root.name = 'sparky:rig';
  const pose = new THREE.Group();
  pose.position.y = POSE_PIVOT;
  root.add(pose);
  model.scale.setScalar(MODEL_SCALE);
  const modelY = FEET_OFFSET - POSE_PIVOT;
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
  return { root, pose, model, body, clips, bones: boneMap, modelY, flyLift, angryMorph, attachments: { head, trident, tail }, tridentGrip: TRIDENT_GRIP.clone(), palmRest };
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

/**
 * Copy a part into model space at the current (rest) pose, with skin indices
 * into `bones`: rigid parts are 100% weighted to the nearest ancestor bone.
 */
function bakeToRest(m: THREE.Mesh, boneIndex: Map<THREE.Object3D, number>, morphCount: number): THREE.BufferGeometry {
  const src = m.geometry;
  const pos = src.attributes.position;
  const nrm = src.attributes.normal;
  const n = pos.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3);
  const SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4);
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  const skinned = (m as THREE.SkinnedMesh).isSkinnedMesh;
  const morphs: Float32Array[] = Array.from({ length: morphCount }, () => new Float32Array(n * 3));
  if (skinned) {
    const sm = m as THREE.SkinnedMesh;
    const si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
    const blend = new THREE.Matrix4(), tmp = new THREE.Matrix4(), nm = new THREE.Matrix3();
    const pre = new THREE.Matrix4().multiplyMatrices(sm.matrixWorld, sm.bindMatrixInverse);
    for (let i = 0; i < n; i++) {
      blend.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
      for (let k = 0; k < 4; k++) {
        const weight = sw.getComponent(i, k);
        const local = si.getComponent(i, k);
        SI[i * 4 + k] = boneIndex.get(sm.skeleton.bones[local]) ?? 0;
        SW[i * 4 + k] = weight;
        if (weight === 0) continue;
        tmp.multiplyMatrices(sm.skeleton.bones[local].matrixWorld, sm.skeleton.boneInverses[local]).multiply(sm.bindMatrix);
        for (let e = 0; e < 16; e++) blend.elements[e] += tmp.elements[e] * weight;
      }
      blend.premultiply(pre);
      v.fromBufferAttribute(pos, i).applyMatrix4(blend);
      P.set([v.x, v.y, v.z], i * 3);
      nm.getNormalMatrix(blend);
      w.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      N.set([w.x, w.y, w.z], i * 3);
    }
  } else {
    let b: THREE.Object3D | null = m.parent;
    while (b && !boneIndex.has(b)) b = b.parent;
    const bi = b ? boneIndex.get(b)! : 0;
    const nm = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
    const lin = new THREE.Matrix3().setFromMatrix4(m.matrixWorld);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      P.set([v.x, v.y, v.z], i * 3);
      w.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      N.set([w.x, w.y, w.z], i * 3);
      SI[i * 4] = bi;
      SW[i * 4] = 1;
    }
    const mp = src.morphAttributes.position ?? [];
    for (let t = 0; t < Math.min(morphCount, mp.length); t++) {
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(mp[t], i);
        if (!src.morphTargetsRelative) v.sub(w.fromBufferAttribute(pos, i));
        v.applyMatrix3(lin);
        morphs[t].set([v.x, v.y, v.z], i * 3);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(SI, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
  if (morphCount) {
    g.morphAttributes.position = morphs.map((a) => new THREE.BufferAttribute(a, 3));
    g.morphTargetsRelative = true;
  }
  if (src.index) g.setIndex(Array.from(src.index.array as ArrayLike<number>));
  else g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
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

/** Two gold horns curving up and out of the dome, a smirk and a goatee (rig space). */
export function headAccessoryGeometry(): THREE.BufferGeometry {
  const gold = PALETTE.ASU_GOLD, dark = new THREE.Color(EXTENDED.SPARKY_DARK).multiplyScalar(0.35);
  const parts: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1]) {
    // base sunk into the dome (surface at x 0.62: y 4.31), sweeping out, then hooking up and slightly in
    const curve = new THREE.CatmullRomCurve3([
      M(sx * 0.55, 4.18, 0.12), M(sx * 0.8, 4.45, 0.16), M(sx * 0.95, 4.78, 0.12), M(sx * 0.92, 5.08, 0.03), M(sx * 0.82, 5.26, -0.04),
    ]);
    parts.push(paint(taperedTube(curve, 14, 10, (s) => 0.066 * Math.pow(1 - s, 0.85) + 0.002), gold));
    // catchlights on the big black eyes (eye centres +-0.575, 3.6, bulging to z 1.385), same side on both
    parts.push(paint(placed(new THREE.SphereGeometry(0.075, 10, 8), M(sx * 0.575 - 0.12, 3.73, 1.345), new THREE.Vector3(-0.1, 0.2, 1), new THREE.Vector3(1, 0.35, 1)), EXTENDED.EYE_WHITE));
    parts.push(paint(placed(new THREE.SphereGeometry(0.035, 8, 6), M(sx * 0.575 + 0.1, 3.5, 1.36), new THREE.Vector3(0.1, -0.15, 1), new THREE.Vector3(1, 0.35, 1)), EXTENDED.EYE_WHITE));
  }
  // Smirk between the eyes and the lower head band; right corner higher (face front z ~1.10)
  const smile: THREE.Vector3[] = [];
  for (let i = 0; i <= 8; i++) {
    const u = i / 8 * 2 - 1;
    const x = u * 0.42;
    const y = 3.27 + 0.1 * u * u + 0.05 * Math.max(0, -u);
    const z = Math.sqrt(Math.max(0, 1.145 * 1.145 - x * x));
    smile.push(M(x, y, z));
  }
  parts.push(paint(taperedTube(new THREE.CatmullRomCurve3(smile), 16, 6, (s) => 0.016 * (0.55 + 0.45 * Math.sin(Math.PI * s))), dark));
  // Goatee hanging from the chin band
  parts.push(paint(placed(new THREE.ConeGeometry(0.06, 0.2, 7), M(0, 2.66, 1.02), new THREE.Vector3(0, -1, 0.35), new THREE.Vector3(1, 1, 0.6)), dark));
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('sparky: horns');
  return g;
}

/** Grip point in the right fist: between the palm and the finger bones (rig space). */
const TRIDENT_GRIP = M(-1.22, 0.62, 1.03);
/** The staff leans out from the body (rad) so it never crosses the face from behind or the front. */
export const TRIDENT_LEAN = 0.16;

/** Gold trident held through the right fist, tines spread sideways, leaning out (rig space). */
export function tridentGeometry(): THREE.BufferGeometry {
  const c = TRIDENT_GRIP;
  const gold = PALETTE.ASU_GOLD;
  const parts: THREE.BufferGeometry[] = [];
  const bottom = 0.06, top = 1.62;
  parts.push(paint(new THREE.CylinderGeometry(0.017, 0.02, top - bottom, 8).translate(c.x, (top + bottom) / 2, c.z), gold));
  parts.push(paint(new THREE.SphereGeometry(0.03, 8, 6).translate(c.x, bottom, c.z), gold)); // butt cap
  parts.push(paint(new THREE.CylinderGeometry(0.03, 0.022, 0.06, 8).translate(c.x, top - 0.02, c.z), gold)); // collar
  // crossbar curving up at the ends, then three tines with barbed tips
  const bar = new THREE.CatmullRomCurve3([
    new THREE.Vector3(c.x - 0.15, top + 0.1, c.z), new THREE.Vector3(c.x - 0.1, top + 0.02, c.z),
    new THREE.Vector3(c.x, top, c.z), new THREE.Vector3(c.x + 0.1, top + 0.02, c.z), new THREE.Vector3(c.x + 0.15, top + 0.1, c.z),
  ]);
  parts.push(paint(taperedTube(bar, 10, 6, () => 0.016), gold));
  for (const sx of [-1, 0, 1]) {
    const base = new THREE.Vector3(c.x + sx * 0.15, top + (sx ? 0.1 : 0), c.z);
    const len = sx ? 0.2 : 0.3;
    parts.push(paint(new THREE.CylinderGeometry(0.012, 0.015, len, 6).translate(base.x, base.y + len / 2, base.z), gold));
    parts.push(paint(placed(new THREE.ConeGeometry(0.035, 0.1, 4), new THREE.Vector3(base.x, base.y + len + 0.04, base.z), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 1, 0.45)), gold));
  }
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('sparky: trident');
  // lean the top outward (toward -X, Sparky's right) about the grip
  g.translate(-c.x, -c.y, -c.z).rotateZ(TRIDENT_LEAN).translate(c.x, c.y, c.z);
  return g;
}

/** Pointed devil tail from the small of the back: droops, then curls up to a gold spade (rig space). */
export function tailGeometry(): THREE.BufferGeometry {
  const pts = [M(0, 1.5, -0.6), M(0, 1.3, -1.05), M(0.05, 1.18, -1.55), M(0.1, 1.38, -2.0), M(0.08, 1.82, -2.22), M(0.04, 2.15, -2.18)];
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = paint(taperedTube(curve, 24, 8, (s) => 0.034 * (1 - s * 0.55)), EXTENDED.SPARKY_SKIN);
  const end = curve.getPointAt(1), dir = curve.getTangentAt(1);
  // spade: a flattened 4-sided cone pointing along the tail, plus a short back-cone
  const tip = paint(placed(new THREE.ConeGeometry(0.085, 0.2, 4).translate(0, 0.08, 0), end, dir, new THREE.Vector3(1, 1, 0.3)), PALETTE.ASU_GOLD);
  const back = paint(placed(new THREE.ConeGeometry(0.085, 0.07, 4).rotateX(Math.PI).translate(0, -0.035, 0), end, dir, new THREE.Vector3(1, 1, 0.3)), PALETTE.ASU_GOLD);
  const g = mergeGeometries([tube, tip, back], false);
  if (!g) throw new Error('sparky: tail');
  return g;
}
