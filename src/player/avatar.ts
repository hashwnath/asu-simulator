import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { EXTENDED, type JerseyColor } from '../config/styleGuide';
import { CLIP_FOR_STATE, FLY_FRAME_TIME, LocomotionMachine, type AvatarMode, type LocoState } from './sparkyAnim';
import { ProceduralSparky } from './sparkyFallback';
import { applyJersey, buildSparkyRig, createSparkyMaterials, type SparkyMaterials, type SparkyRig } from './sparkyModel';

export type { AvatarMode } from './sparkyAnim';

/** CC0 three.js RobotExpressive, re-dressed as Sparky at runtime (see sparkyModel.ts). */
export function sparkyModelUrl(): string {
  return `${import.meta.env?.BASE_URL ?? '/'}assets/models/robot.glb`;
}

const STATES: LocoState[] = ['idle', 'walk', 'run', 'jump', 'walkJump', 'fly'];
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qp = new THREE.Quaternion();
const _qr = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _g = new THREE.Vector3();
/** How much the trident resists the hand's rotation (0 = rigid in the fist, 1 = always upright). */
const TRIDENT_STEADY = 0.8;

/**
 * Sparky the Sun Devil: a rigged, animated mascot built from the CC0 three.js
 * RobotExpressive model (maroon glossy skin, switchable jersey, gold horns,
 * trident and tail), driven by an AnimationMixer with crossfades. The GLB
 * streams in after the first frame; until then (or for good, if it can't
 * load) the original box-built Sparky stands in.
 *
 * Origin is at the feet; the model faces +Z. 1.85 m tall plus horns.
 */
export class SparkyAvatar {
  readonly root = new THREE.Group();
  readonly shadow: THREE.Mesh;
  jersey: JerseyColor = 'Gold';
  /** Resolves true once the rigged model is showing, false if it could not load (placeholder stays). */
  readonly ready: Promise<boolean>;
  /**
   * Optional: compile the rig's shaders before it is swapped in so the swap
   * doesn't hitch, e.g. `avatar.precompile = (o) => renderer.compileAsync(o, camera, scene)`.
   */
  precompile: ((obj: THREE.Object3D) => Promise<unknown>) | null = null;

  private placeholder: ProceduralSparky | null = new ProceduralSparky();
  private mats: SparkyMaterials | null = null;
  private rig: SparkyRig | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  /** Indexed like STATES (arrays, not maps: no iterator garbage per frame). */
  private readonly actions: (THREE.AnimationAction | null)[] = STATES.map(() => null);
  private readonly weights = new Float32Array(STATES.length);
  private readonly machine = new LocomotionMachine();
  private fade = 0.3;
  private time = 0;
  private tailPhase = 0;
  private pitch = 0;
  private disposed = false;
  /** Bones the procedural layer rotates, and their clip pose before it did (see update). */
  private posed: THREE.Object3D[] = [];
  private readonly clipPose: THREE.Quaternion[] = [];

  constructor(url: string = sparkyModelUrl()) {
    this.root.name = 'sparky';
    this.root.add(this.placeholder!.root);

    // Soft shadow blob (always under the feet, follows terrain)
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: EXTENDED.SHADOW_BLOB, transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }),
    );
    this.shadow.name = 'sparky:shadow';
    this.shadow.renderOrder = 1;

    this.ready = this.load(url);
  }

  private async load(url: string): Promise<boolean> {
    try {
      const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
      if (this.disposed) return false;
      const mats = createSparkyMaterials();
      applyJersey(mats, this.jersey);
      const rig = buildSparkyRig(gltf, mats);
      if (this.precompile) await this.precompile(rig.root).catch(() => undefined);
      if (this.disposed) return false;
      this.install(rig, mats);
      return true;
    } catch {
      // Missing or broken GLB: keep the box-built Sparky, quietly.
      return false;
    }
  }

  /** Swap the rig in (public for tests that parse the GLB themselves). */
  install(rig: SparkyRig, mats: SparkyMaterials): void {
    this.mats = mats;
    this.rig = rig;
    applyJersey(mats, this.jersey);
    const mixer = new THREE.AnimationMixer(rig.model);
    this.mixer = mixer;
    for (const s of STATES) {
      let clip = rig.clips.get(CLIP_FOR_STATE[s]);
      if (!clip) continue;
      if (s === 'fly') { clip = clip.clone(); clip.name = 'Fly'; } // its own action, held on one frame
      const a = mixer.clipAction(clip);
      if (s === 'jump' || s === 'walkJump') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      this.actions[STATES.indexOf(s)] = a;
    }
    const jump = rig.clips.get(CLIP_FOR_STATE.jump), walkJump = rig.clips.get(CLIP_FOR_STATE.walkJump);
    if (jump && walkJump) this.machine.setDurations({ jump: jump.duration, walkJump: walkJump.duration });
    // start fully in whatever state the machine is already in (the placeholder may have been walking)
    const start = this.action(this.machine.state) ? this.machine.state : 'idle';
    this.weights.fill(0);
    this.weights[STATES.indexOf(start)] = 1;
    this.startAction(start);

    if (this.placeholder) {
      this.root.remove(this.placeholder.root);
      this.placeholder.dispose();
      this.placeholder = null;
    }
    this.root.add(rig.root);
    this.posed = [rig.bones.upperArmL, rig.bones.upperArmR, rig.bones.head];
    for (const b of this.posed) this.clipPose.push(b.quaternion.clone());
  }

  /** Whether the rigged model has replaced the placeholder. */
  get rigged(): boolean { return this.rig !== null; }

  /** Current animation state (for HUD / tests). */
  get animState(): LocoState { return this.machine.state; }

  setJersey(c: JerseyColor): void {
    this.jersey = c;
    this.placeholder?.setJersey(c);
    if (this.mats) applyJersey(this.mats, c);
  }

  /** Play a jump (standing, or a running jump when moving). Ignored while flying. */
  jump(): void { this.machine.jump(); }

  private action(s: LocoState): THREE.AnimationAction | null { return this.actions[STATES.indexOf(s)]; }

  private startAction(s: LocoState): void {
    const a = this.action(s);
    if (!a) return;
    a.reset();
    if (s === 'fly') { a.time = FLY_FRAME_TIME; a.timeScale = 0; }
    a.play();
  }

  /**
   * @param speed horizontal speed in m/s
   * @param mode movement mode
   */
  update(dt: number, speed: number, mode: AvatarMode): void {
    this.time += dt;
    const step = this.machine.update(dt, speed, mode);
    if (this.placeholder) { this.placeholder.update(dt, speed, mode); return; }
    const rig = this.rig!;

    if (step.changed) {
      this.fade = Math.max(step.fade, 1e-3);
      const a = this.action(step.state);
      const prevW = this.weights[STATES.indexOf(step.state)];
      if (a) {
        const walkRun = step.state === 'walk' || step.state === 'run';
        const other = this.action(step.state === 'walk' ? 'run' : 'walk');
        if (prevW === 0 || !walkRun) {
          const phase = walkRun && other && other.isRunning() ? other.time / other.getClip().duration : 0;
          this.startAction(step.state);
          // keep the foot phase across walk <-> run (both cycles start on the same foot)
          if (walkRun && phase) a.time = phase * a.getClip().duration;
        }
      }
    }
    // Crossfade: every action's weight slides toward 1 (target) or 0, normalised to sum to 1
    const rate = dt / this.fade;
    const W = this.weights;
    let sum = 0;
    for (let i = 0; i < STATES.length; i++) {
      const target = STATES[i] === step.state && this.actions[i] ? 1 : 0;
      W[i] = target > W[i] ? Math.min(1, W[i] + rate) : Math.max(0, W[i] - rate);
      sum += W[i];
    }
    for (let i = 0; i < STATES.length; i++) {
      const a = this.actions[i];
      if (!a) continue;
      const w = W[i] / Math.max(sum, 1e-6);
      if (w > 0) {
        if (!a.isRunning() && !a.isScheduled()) a.play();
        a.setEffectiveWeight(w);
      } else if (a.isRunning() || a.isScheduled()) a.stop();
    }
    const cur = this.action(step.state);
    if (cur && (step.state === 'walk' || step.state === 'run')) cur.setEffectiveTimeScale(step.timeScale);
    // The mixer only writes a property when its blended value changed, so a held
    // frame (fly) would let last frame's procedural offsets pile up: undo them first.
    for (let i = 0; i < this.posed.length; i++) this.posed[i].quaternion.copy(this.clipPose[i]);
    this.mixer!.update(dt);
    for (let i = 0; i < this.posed.length; i++) this.clipPose[i].copy(this.posed[i].quaternion);

    // ---- procedural layer on top of the clips ----
    const flyW = W[STATES.indexOf('fly')] / Math.max(sum, 1e-6);
    // flying: superhero pitch that grows with speed and a gentle hover; the held jump frame lifts the hips, so drop them back
    const fast = Math.min(1, speed / 20);
    const dash = step.state === 'run' ? THREE.MathUtils.clamp((step.speed - 6) / 25, 0, 0.16) : 0;
    const targetPitch = flyW * (0.12 + 0.5 * fast) + (1 - flyW) * dash;
    this.pitch += (targetPitch - this.pitch) * Math.min(1, dt * 6);
    rig.pose.rotation.x = this.pitch;
    rig.model.position.y = rig.modelY - rig.flyLift * flyW + flyW * Math.sin(this.time * 2.2) * 0.06;
    if (flyW > 0.01) {
      // the rising jump frame has the arms half out; spread them wider for a gliding silhouette
      this.rotateInRig(rig.bones.upperArmL, 0, 0, 1, 0.3 * flyW);
      this.rotateInRig(rig.bones.upperArmR, 0, 0, 1, -0.3 * flyW);
      // lift the chin so he looks where he's flying, not at the ground
      this.rotateInRig(rig.bones.head, 1, 0, 0, -0.6 * this.pitch * flyW);
    }
    this.steadyTrident(rig);
    // sly brows: lean on the robot's Angry morph (the clips' own face animation plays on top)
    const inf = rig.body.morphTargetInfluences;
    if (inf && rig.angryMorph >= 0) inf[rig.angryMorph] = Math.max(inf[rig.angryMorph], 0.38);

    // tail: travelling wave, livelier with speed, fluttering in flight
    const moving = THREE.MathUtils.clamp(step.speed / 6, 0, 1);
    this.tailPhase += dt * (2.4 + moving * 3 + flyW * 6);
    const tu = this.mats!.tailUniforms;
    tu.uTailPhase.value = this.tailPhase;
    tu.uTailSway.value = 0.05 + moving * 0.05 + flyW * 0.07;
  }

  /** Rotate `bone` about an axis given in body (pose) space (after the mixer has posed it). */
  private rotateInRig(bone: THREE.Object3D, ax: number, ay: number, az: number, angle: number): void {
    const parent = bone.parent;
    if (!parent || !this.rig) return;
    parent.updateWorldMatrix(true, false);
    this.rig.pose.getWorldQuaternion(_qr);
    parent.getWorldQuaternion(_qp);
    _qp.premultiply(_qr.invert()); // parent orientation in body (pose) space
    _axis.set(ax, ay, az).applyQuaternion(_qp.invert()).normalize();
    bone.quaternion.premultiply(_q.setFromAxisAngle(_axis, angle));
  }

  /**
   * A staff carried while running stays roughly upright instead of whipping
   * round with the fist: follow the grip point, but blend the palm's rotation
   * back toward the body's up axis.
   */
  private steadyTrident(rig: SparkyRig): void {
    const palm = rig.bones.rightPalm;
    palm.updateWorldMatrix(true, false);
    rig.root.updateWorldMatrix(false, false);
    // palm now, in rig space
    _m.copy(rig.root.matrixWorld).invert().multiply(palm.matrixWorld);
    // rest -> now motion of the palm, in rig space
    _m2.copy(rig.palmRest).invert().premultiply(_m);
    _m2.decompose(_v, _q, _s);
    _g.copy(rig.tridentGrip).applyMatrix4(_m2);
    _q.slerp(rig.pose.quaternion, TRIDENT_STEADY);
    // trident in rig space: rotate about the rest grip, then move the grip to where the fist is now
    _m2.makeRotationFromQuaternion(_q);
    _v.copy(rig.tridentGrip).applyMatrix4(_m2);
    _m2.setPosition(_g.x - _v.x, _g.y - _v.y, _g.z - _v.z);
    // express it under the palm bone
    rig.attachments.trident.matrix.copy(_m.invert()).multiply(_m2);
    rig.attachments.trident.matrixWorldNeedsUpdate = true;
  }

  /** Stop loading / animating and free the placeholder (lab teardown). */
  dispose(): void {
    this.disposed = true;
    this.mixer?.stopAllAction();
    this.placeholder?.dispose();
  }
}
