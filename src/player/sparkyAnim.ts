/**
 * Sparky's animation logic, kept free of three.js so it can be unit tested:
 * which clip plays at which ground speed, how fast it plays so the feet stay
 * planted, and the crossfade state machine (idle / walk / run / jump / fly).
 */
export type AvatarMode = 'idle' | 'walk' | 'run' | 'fly';
export type LocoState = 'idle' | 'walk' | 'run' | 'jump' | 'walkJump' | 'fly';

/** Clip in sparky.glb (KayKit Adventurers rig, CC0) used for each state. */
export const CLIP_FOR_STATE: Record<LocoState, string> = {
  idle: 'Idle',
  walk: 'Walking_A',
  run: 'Running_A',
  jump: 'Jump_Full_Short',
  walkJump: 'Jump_Full_Short',
  fly: 'Jump_Idle', // the airborne loop, held on one frame (see FLY_FRAME_TIME)
};

/** Mascot height in metres (feet to the top of the head, horns excluded). */
export const SPARKY_HEIGHT = 1.85;
/** The Knight's height in its own units (feet at 0, top of the hair at 2.315). */
export const MODEL_HEIGHT_UNITS = 2.315;
export const MODEL_SCALE = SPARKY_HEIGHT / MODEL_HEIGHT_UNITS;

/**
 * Ground speed (m/s at mascot scale) at which each cycle's planted foot moves
 * backwards, measured from the GLB's foot bones during stance (see
 * tests/unit/sparkyAnim.test.ts, which re-measures it). Playing the clip at
 * speed / CLIP_SPEED keeps the feet from sliding.
 */
export const WALK_CLIP_SPEED = 0.51;
export const RUN_CLIP_SPEED = 2.55;
/** Jump frame held for the flying pose: rising, arms out, legs hanging straight. */
export const FLY_FRAME_TIME = 0.24;

/** Below this smoothed speed Sparky stands still. */
export const IDLE_BELOW = 0.3;
/** Walk/run switch with hysteresis so wall-sliding near the threshold can't flicker. */
export const WALK_TO_RUN = 2.4;
export const RUN_TO_WALK = 2.0;
/**
 * Cadence cap. Foot-locking needs speed / RUN_CLIP_SPEED, which is 2x at the
 * 5 m/s base speed and 4.8x at 12 m/s (exact), but 10x at 25 m/s would strobe
 * at 60 fps (6 frames a stride), so the 5x mode tops out here and reads as a
 * leaning dash instead.
 */
export const MAX_RUN_TIME_SCALE = 5;
export const MIN_TIME_SCALE = 0.5;

/** Clip choice + playback rate for a ground speed. Pure, no smoothing. */
export function locomotionFor(speed: number, mode: AvatarMode, prev: LocoState = 'idle'): { state: LocoState; timeScale: number } {
  if (mode === 'fly') return { state: 'fly', timeScale: 0 };
  if (mode === 'idle' || speed < IDLE_BELOW) return { state: 'idle', timeScale: 1 };
  const threshold = prev === 'run' ? RUN_TO_WALK : WALK_TO_RUN;
  if (speed < threshold) {
    return { state: 'walk', timeScale: clamp(speed / WALK_CLIP_SPEED, MIN_TIME_SCALE, WALK_TO_RUN / WALK_CLIP_SPEED) };
  }
  return { state: 'run', timeScale: clamp(speed / RUN_CLIP_SPEED, MIN_TIME_SCALE, MAX_RUN_TIME_SCALE) };
}

/** Crossfade duration (s) between two states. */
export function fadeTime(from: LocoState, to: LocoState): number {
  if (from === to) return 0;
  if (to === 'fly') return 0.45;
  if (from === 'fly') return 0.35;
  if (to === 'jump' || to === 'walkJump') return 0.1;
  if (from === 'jump' || from === 'walkJump') return 0.22;
  if ((from === 'walk' && to === 'run') || (from === 'run' && to === 'walk')) return 0.25;
  return 0.3; // idle <-> moving
}

/** Clip lengths (s) the machine needs for one-shot jumps. */
export interface ClipDurations { jump: number; walkJump: number }
export const DEFAULT_DURATIONS: ClipDurations = { jump: 1.167, walkJump: 1.167 };

export interface LocoStep {
  state: LocoState;
  /** True on the frame the target state changed: crossfade over `fade` seconds. */
  changed: boolean;
  fade: number;
  timeScale: number;
  /** Smoothed horizontal speed (m/s) the choice was made on. */
  speed: number;
}

/**
 * Target-state machine for the AnimationMixer. The avatar calls update() every
 * frame and crossfades whenever `changed` is set; jump() starts a one-shot that
 * returns to locomotion just before its clip ends.
 */
export class LocomotionMachine {
  state: LocoState = 'idle';
  private smoothed = 0;
  private oneShotLeft = 0;
  private pending: LocoState | null = null;
  private readonly step: LocoStep = { state: 'idle', changed: false, fade: 0, timeScale: 1, speed: 0 };

  constructor(private durations: ClipDurations = DEFAULT_DURATIONS) {}

  setDurations(d: ClipDurations): void { this.durations = d; }

  /** Start a jump (standing) or a running jump. Ignored while flying or already jumping. */
  jump(): boolean {
    if (this.state === 'fly' || this.oneShotLeft > 0) return false;
    const moving = this.state === 'walk' || this.state === 'run';
    const next: LocoState = moving ? 'walkJump' : 'jump';
    this.pending = next;
    return true;
  }
  update(dt: number, speed: number, mode: AvatarMode): LocoStep {
    // ~0.1 s time constant: rides out single-frame speed spikes from collision slides
    this.smoothed += (speed - this.smoothed) * Math.min(1, dt * 10);
    const s = this.step;
    s.changed = false;
    s.speed = this.smoothed;
    let target: LocoState;
    let timeScale = 1;
    if (mode === 'fly') {
      this.oneShotLeft = 0;
      this.pending = null;
      target = 'fly';
      timeScale = 0;
    } else if (this.pending) {
      target = this.pending;
      this.pending = null;
      this.oneShotLeft = (target === 'jump' ? this.durations.jump : this.durations.walkJump) - fadeTime(target, 'idle');
    } else if (this.oneShotLeft > 0) {
      this.oneShotLeft -= dt;
      target = this.state;
      if (this.oneShotLeft <= 0) {
        this.oneShotLeft = 0;
        const loco = locomotionFor(this.smoothed, mode, 'idle');
        target = loco.state;
        timeScale = loco.timeScale;
      }
    } else {
      const loco = locomotionFor(this.smoothed, mode, this.state);
      target = loco.state;
      timeScale = loco.timeScale;
    }
    if (target !== this.state) {
      s.changed = true;
      s.fade = fadeTime(this.state, target);
      this.state = target;
    }
    s.state = this.state;
    s.timeScale = timeScale;
    return s;
  }
}

function clamp(v: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, v)); }
