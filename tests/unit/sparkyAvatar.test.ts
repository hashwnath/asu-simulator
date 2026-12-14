import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { JERSEY_COLORS } from '../../src/config/styleGuide';
import { SparkyAvatar } from '../../src/player/avatar';
import { sparkyLoader } from '../../src/player/sparkyLoader';
import { SPEEDS } from '../../src/player/controller';
import {
  CLIP_FOR_STATE, LocomotionMachine, MAX_RUN_TIME_SCALE, MODEL_SCALE, RUN_CLIP_SPEED, SPARKY_HEIGHT, WALK_CLIP_SPEED,
  fadeTime, locomotionFor, type LocoState,
} from '../../src/player/sparkyAnim';
import { BODY_MESH_NAME, REQUIRED_CLIPS, SPARKY_BONES, buildSparkyRig, createSparkyMaterials, trimColorFor } from '../../src/player/sparkyModel';

const GLB = path.resolve(__dirname, '../../public/assets/models/sparky.glb');

interface Gltf { scene: THREE.Object3D; animations: THREE.AnimationClip[] }
async function parseGlb(): Promise<Gltf> {
  const buf = fs.readFileSync(GLB);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return (await sparkyLoader().parseAsync(ab, '')) as unknown as Gltf;
}

describe('clip selection by speed', () => {
  it('stands, walks and runs by ground speed', () => {
    expect(locomotionFor(0, 'idle').state).toBe('idle');
    expect(locomotionFor(0.1, 'walk').state).toBe('idle');
    expect(locomotionFor(1.4, 'walk').state).toBe('walk');
    expect(locomotionFor(SPEEDS['1x'], 'walk').state).toBe('run');
    expect(locomotionFor(SPEEDS['2x'], 'run').state).toBe('run');
    expect(locomotionFor(SPEEDS['5x'], 'run').state).toBe('run');
    expect(locomotionFor(30, 'fly')).toEqual({ state: 'fly', timeScale: 0 });
  });

  it('plays the cycle at the rate that keeps the planted foot still', () => {
    expect(locomotionFor(1.4, 'walk').timeScale).toBeCloseTo(1.4 / WALK_CLIP_SPEED, 5);
    // 5 and 12 m/s are matched exactly
    expect(locomotionFor(SPEEDS['1x'], 'walk').timeScale).toBeCloseTo(SPEEDS['1x'] / RUN_CLIP_SPEED, 5);
    expect(locomotionFor(SPEEDS['2x'], 'run').timeScale).toBeCloseTo(SPEEDS['2x'] / RUN_CLIP_SPEED, 5);
    // 25 m/s would strobe: capped
    expect(locomotionFor(SPEEDS['5x'], 'run').timeScale).toBe(MAX_RUN_TIME_SCALE);
  });

  it('has hysteresis between walk and run', () => {
    expect(locomotionFor(2.2, 'walk', 'walk').state).toBe('walk');
    expect(locomotionFor(2.2, 'walk', 'run').state).toBe('run');
    expect(locomotionFor(1.9, 'walk', 'run').state).toBe('walk');
  });
});

describe('crossfade state machine', () => {
  const run = (m: LocomotionMachine, seconds: number, speed: number, mode: 'idle' | 'walk' | 'run' | 'fly') => {
    const changes: { state: LocoState; fade: number }[] = [];
    for (let t = 0; t < seconds; t += 1 / 60) {
      const s = m.update(1 / 60, speed, mode);
      if (s.changed) changes.push({ state: s.state, fade: s.fade });
    }
    return changes;
  };

  it('accelerating from rest goes idle -> walk -> run, each with a crossfade', () => {
    const m = new LocomotionMachine();
    const changes = run(m, 1, SPEEDS['1x'], 'walk');
    expect(changes.map((c) => c.state)).toEqual(['walk', 'run']);
    expect(changes[0].fade).toBe(fadeTime('idle', 'walk'));
    expect(changes[1].fade).toBe(fadeTime('walk', 'run'));
    expect(changes.every((c) => c.fade > 0)).toBe(true);
    expect(run(m, 1, 0, 'idle').map((c) => c.state)).toEqual(['idle']);
  });

  it('does not flicker when the speed hovers at the walk/run threshold', () => {
    const m = new LocomotionMachine();
    run(m, 1, 3, 'walk');
    expect(m.state).toBe('run');
    let changes = 0;
    for (let i = 0; i < 240; i++) if (m.update(1 / 60, 2.2 + 0.25 * Math.sin(i), 'walk').changed) changes++;
    expect(changes).toBe(0);
  });

  it('jump is a one-shot that returns to locomotion; running jumps use WalkJump', () => {
    const m = new LocomotionMachine({ jump: 0.7, walkJump: 0.8 });
    run(m, 0.2, 0, 'idle');
    expect(m.jump()).toBe(true);
    let s = m.update(1 / 60, 0, 'idle');
    expect([s.state, s.changed, s.fade]).toEqual(['jump', true, fadeTime('idle', 'jump')]);
    expect(m.jump()).toBe(false); // no double jump
    const back = run(m, 1, 0, 'idle');
    expect(back.map((c) => c.state)).toEqual(['idle']);

    run(m, 1, SPEEDS['1x'], 'walk');
    m.jump();
    s = m.update(1 / 60, SPEEDS['1x'], 'walk');
    expect(s.state).toBe('walkJump');
    expect(run(m, 1, SPEEDS['1x'], 'walk').at(-1)?.state).toBe('run');
  });

  it('fly overrides everything and fades in and out', () => {
    const m = new LocomotionMachine();
    run(m, 0.5, SPEEDS['1x'], 'walk');
    const up = run(m, 0.5, 30, 'fly');
    expect(up).toEqual([{ state: 'fly', fade: fadeTime('run', 'fly') }]);
    expect(m.jump()).toBe(false);
    const down = run(m, 0.5, 0, 'idle');
    expect(down[0]).toEqual({ state: 'idle', fade: fadeTime('fly', 'idle') });
  });
});

describe('sparky.glb rig', () => {
  let gltf: Gltf;
  beforeAll(async () => { gltf = await parseGlb(); });

  it('has every bone the attachments and poses use, and every clip the states use', () => {
    for (const name of Object.values(SPARKY_BONES)) {
      const b = gltf.scene.getObjectByName(name);
      expect(b, name).toBeTruthy();
      expect((b as THREE.Bone).isBone, name).toBe(true);
    }
    const clips = gltf.animations.map((c) => c.name);
    for (const c of REQUIRED_CLIPS) expect(clips).toContain(c);
    for (const s of Object.keys(CLIP_FOR_STATE) as LocoState[]) expect(clips).toContain(CLIP_FOR_STATE[s]);
  });

  it('clip ground speeds match the stance speed of the foot bones (no foot sliding)', async () => {
    const g = await parseGlb();
    const measure = (clipName: string) => {
      const clip = g.animations.find((c) => c.name === clipName)!;
      const mixer = new THREE.AnimationMixer(g.scene);
      mixer.clipAction(clip).play();
      const feet = ['footl', 'footr'].map((n) => g.scene.getObjectByName(n)!);
      const N = 240, dt = clip.duration / N;
      const samples: THREE.Vector3[][] = [];
      for (let i = 0; i <= N; i++) {
        mixer.setTime(i * dt);
        g.scene.updateMatrixWorld(true);
        samples.push(feet.map((f) => f.getWorldPosition(new THREE.Vector3())));
      }
      const minY = Math.min(...samples.flat().map((p) => p.y));
      const v: number[] = [];
      for (let i = 1; i <= N; i++) for (let k = 0; k < 2; k++) {
        if (samples[i][k].y < minY + 0.05 && samples[i - 1][k].y < minY + 0.05) v.push(-(samples[i][k].z - samples[i - 1][k].z) / dt);
      }
      v.sort((a, b) => a - b);
      mixer.stopAllAction();
      return v[v.length >> 1] * MODEL_SCALE;
    };
    const walk = measure(CLIP_FOR_STATE.walk), runSpeed = measure(CLIP_FOR_STATE.run);
    expect(walk).toBeGreaterThan(WALK_CLIP_SPEED * 0.9);
    expect(walk).toBeLessThan(WALK_CLIP_SPEED * 1.1);
    expect(runSpeed).toBeGreaterThan(RUN_CLIP_SPEED * 0.85);
    expect(runSpeed).toBeLessThan(RUN_CLIP_SPEED * 1.15);
  });

  it('merges the parts into one skinned mesh that moves exactly like the original parts', async () => {
    // reference: the untouched GLB posed on a Running frame
    const ref = await parseGlb();
    const refMixer = new THREE.AnimationMixer(ref.scene);
    refMixer.clipAction(ref.animations.find((c) => c.name === CLIP_FOR_STATE.run)!).play();
    refMixer.setTime(0.37);
    ref.scene.updateMatrixWorld(true);
    const refBox = new THREE.Box3();
    const v = new THREE.Vector3();
    ref.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (let i = 0; i < m.geometry.attributes.position.count; i++) refBox.expandByPoint(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld));
    });

    const g = await parseGlb();
    const mats = createSparkyMaterials();
    const rig = buildSparkyRig(g, mats);
    expect(rig.body.name).toBe(BODY_MESH_NAME);
    expect(rig.body.isSkinnedMesh).toBe(true);
    expect(rig.body.material).toBe(mats.body); // one draw call
    let meshes = 0;
    rig.model.traverse((o) => { if ((o as THREE.Mesh).isMesh && o !== rig.body && !o.name.startsWith('sparky:')) meshes++; });
    expect(meshes).toBe(0);

    const mixer = new THREE.AnimationMixer(rig.model);
    mixer.clipAction(rig.clips.get(CLIP_FOR_STATE.run)!).play();
    mixer.setTime(0.37);
    // compare in GLB units: undo the rig's scale/offset
    rig.root.updateMatrixWorld(true);
    const toModel = rig.model.matrixWorld.clone().invert();
    const box = new THREE.Box3();
    for (let i = 0; i < rig.body.geometry.attributes.position.count; i++) {
      box.expandByPoint(rig.body.getVertexPosition(i, v).applyMatrix4(rig.body.matrixWorld).applyMatrix4(toModel));
    }
    expect(box.min.distanceTo(refBox.min)).toBeLessThan(1e-3);
    expect(box.max.distanceTo(refBox.max)).toBeLessThan(1e-3);
  });

  it('stands 1.85 m tall with feet on the ground, attachments on the right bones', async () => {
    const rig = buildSparkyRig(await parseGlb(), createSparkyMaterials());
    const mixer = new THREE.AnimationMixer(rig.model);
    mixer.clipAction(rig.clips.get('Idle')!).play();
    mixer.setTime(0);
    rig.root.updateMatrixWorld(true);
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (let i = 0; i < rig.body.geometry.attributes.position.count; i++) box.expandByPoint(rig.body.getVertexPosition(i, v).applyMatrix4(rig.body.matrixWorld));
    expect(box.min.y).toBeGreaterThan(-0.03);
    expect(box.min.y).toBeLessThan(0.03);
    expect(box.max.y).toBeGreaterThan(SPARKY_HEIGHT - 0.05);
    expect(box.max.y).toBeLessThan(SPARKY_HEIGHT + 0.05);

    expect(rig.attachments.head.parent?.name).toBe(SPARKY_BONES.head);
    expect(rig.attachments.trident.parent?.name).toBe(SPARKY_BONES.rightPalm);
    expect(rig.attachments.tail.parent?.name).toBe(SPARKY_BONES.hips);
    // horns rise above the head; the trident is in the right (-X) hand and nearly as long as Sparky is tall
    // (it hangs with the fist here; the avatar keeps it upright while playing)
    const hb = new THREE.Box3().setFromObject(rig.attachments.head, true);
    expect(hb.max.y).toBeGreaterThan(SPARKY_HEIGHT + 0.2);
    const tb = new THREE.Box3().setFromObject(rig.attachments.trident, true);
    expect(tb.getCenter(v).x).toBeLessThan(-0.3);
    expect(tb.getSize(v).length()).toBeGreaterThan(1.5);
    const tl = new THREE.Box3().setFromObject(rig.attachments.tail, true);
    expect(tl.min.z).toBeLessThan(-0.6); // behind him
  });

  it('avatar keeps the placeholder when the GLB is missing, then animates the rig once installed', async () => {
    const av = new SparkyAvatar('file:///definitely/missing/sparky.glb');
    expect(await av.ready).toBe(false);
    expect(av.rigged).toBe(false);
    av.update(1 / 60, 5, 'walk'); // placeholder still animates

    const mats = createSparkyMaterials();
    av.install(buildSparkyRig(await parseGlb(), mats), mats);
    expect(av.rigged).toBe(true);
    for (let i = 0; i < 90; i++) av.update(1 / 60, SPEEDS['1x'], 'walk');
    expect(av.animState).toBe('run');
    for (let i = 0; i < 90; i++) av.update(1 / 60, 40, 'fly');
    expect(av.animState).toBe('fly');
    av.setJersey('Maroon');
    // jersey cell (3,0) now carries the maroon, the trims the contrasting gold
    const px = mats.atlas.image.data as Uint8Array;
    const at = (col: number, row: number) => { const i = ((row * 64 + 40) * 256 + col * 32 + 16) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    const hue = (hex: string) => new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }).h;
    const pxHue = (c: number[]) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace).getHSL({ h: 0, s: 0, l: 0 }).h;
    expect(Math.abs(pxHue(at(3, 0)) - hue(JERSEY_COLORS.Maroon))).toBeLessThan(0.02);
    expect(Math.abs(pxHue(at(7, 0)) - hue(trimColorFor('Maroon')))).toBeLessThan(0.02);
    expect(mats.tailUniforms.uTailPhase.value).toBeGreaterThan(0);
  });
});
