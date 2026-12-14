import * as THREE from 'three';
import type { CollisionWorld } from './collision';
import type { AvatarMode, SparkyAvatar } from './avatar';

export type SpeedMode = '1x' | '2x' | '5x';
export const SPEEDS: Record<SpeedMode, number> = { '1x': 5, '2x': 12, '5x': 25 };
export const FLY_SPEED = 40;
export const PLAYER_RADIUS = 0.45;

export interface ControllerOptions {
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  avatar: SparkyAvatar;
  heightAt: (x: number, z: number) => number;
  collisions: CollisionWorld;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Optional walking-pace multiplier for a move of (dx, dz) from (x, z); 0 blocks it (e.g. a cliff). */
  paceAt?: (x: number, z: number, dx: number, dz: number) => number;
}

/**
 * Third-person / first-person / fly controller with building collision and
 * terrain following. Keyboard + mouse on desktop, virtual stick + drag-look on touch.
 */
export class PlayerController {
  readonly position = new THREE.Vector3();
  heading = Math.PI; // avatar yaw (0 faces +Z)
  camYaw = 0; // camera orbit yaw around the player (camera sits at +sin/+cos of this)
  camPitch = 0.2;
  camDist = 10.5;
  speedMode: SpeedMode = '1x';
  /** optional ground-speed multiplier at a point (A Mountain trail grade and steps); not applied when flying */
  speedFactor: ((x: number, z: number) => number) | null = null;
  flying = false;
  firstPerson = false;
  enabled = false;
  horizontalSpeed = 0;
  private keys = new Set<string>();
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private stick = { x: 0, y: 0 };
  private flyAxis = 0;
  private camPos = new THREE.Vector3();
  private camInit = false;
  private listeners: (() => void)[] = [];
  readonly isTouch: boolean;

  constructor(private o: ControllerOptions) {
    this.isTouch = typeof window !== 'undefined' && ('ontouchstart' in window || window.matchMedia?.('(pointer: coarse)').matches);
    this.bindInput();
    if (this.isTouch) this.buildTouchControls();
  }

  onChange(fn: () => void): void { this.listeners.push(fn); }
  private emit(): void { for (const f of this.listeners) f(); }

  setSpeedMode(m: SpeedMode): void { this.speedMode = m; if (this.flying) this.flying = false; this.emit(); }
  setFlying(f: boolean): void {
    this.flying = f;
    if (!f) {
      // land: drop to ground and step out of any building we were hovering over
      const res = this.o.collisions.move(this.position.x, this.position.z, 0, 0, PLAYER_RADIUS);
      this.position.x = res.x; this.position.z = res.z;
    } else {
      this.position.y = Math.max(this.position.y, this.o.heightAt(this.position.x, this.position.z) + 6);
    }
    this.emit();
  }
  toggleFirstPerson(): void { this.firstPerson = !this.firstPerson; this.o.avatar.root.visible = !this.firstPerson; this.o.avatar.shadow.visible = !this.firstPerson; this.emit(); }
  cycleSpeed(): void { const order: SpeedMode[] = ['1x', '2x', '5x']; this.setSpeedMode(order[(order.indexOf(this.speedMode) + 1) % order.length]); }

  teleport(x: number, z: number, facing?: number): void {
    const ground = this.o.heightAt(x, z);
    const res = this.o.collisions.move(x, z, 0, 0, PLAYER_RADIUS);
    this.position.set(res.x, ground, res.z);
    if (this.flying) this.position.y = ground + 20;
    if (facing !== undefined) { this.heading = facing; this.camYaw = facing + Math.PI; }
    this.camInit = false;
    this.emit();
  }

  private bindInput(): void {
    const dom = this.o.dom;
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT' || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.code);
      if (!this.enabled) return;
      switch (e.code) {
        case 'KeyF': this.setFlying(!this.flying); break;
        case 'KeyV': this.toggleFirstPerson(); break;
        case 'KeyR': this.cycleSpeed(); break;
        case 'KeyL':
          if (document.pointerLockElement) document.exitPointerLock();
          else dom.requestPointerLock?.();
          break;
        case 'Space': e.preventDefault(); break;
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    dom.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return; // touch handled by the touch overlay
      this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY;
      dom.setPointerCapture?.(e.pointerId);
    });
    dom.addEventListener('pointermove', (e) => {
      if (document.pointerLockElement === dom) { this.look(e.movementX, e.movementY); return; }
      if (!this.dragging) return;
      this.look(e.clientX - this.lastX, e.clientY - this.lastY);
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    const end = () => { this.dragging = false; };
    dom.addEventListener('pointerup', end);
    dom.addEventListener('pointercancel', end);
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camDist = THREE.MathUtils.clamp(this.camDist * (1 + Math.sign(e.deltaY) * 0.1), 3, 80);
    }, { passive: false });
  }

  private look(dx: number, dy: number): void {
    this.camYaw -= dx * 0.005;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * 0.004, -0.6, 1.35);
  }

  private buildTouchControls(): void {
    const wrap = document.createElement('div');
    wrap.className = 'touch-controls';
    wrap.innerHTML = `<div class="stick-zone"><div class="stick-base"><div class="stick-knob"></div></div></div>
      <div class="look-zone"></div>
      <div class="fly-buttons"><button data-fly="1">&#9650;</button><button data-fly="-1">&#9660;</button></div>`;
    document.body.appendChild(wrap);
    const zone = wrap.querySelector('.stick-zone') as HTMLElement;
    const base = wrap.querySelector('.stick-base') as HTMLElement;
    const knob = wrap.querySelector('.stick-knob') as HTMLElement;
    let sid = -1, cx = 0, cy = 0;
    zone.addEventListener('pointerdown', (e) => {
      sid = e.pointerId; zone.setPointerCapture(e.pointerId);
      const r = base.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2;
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== sid) return;
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const l = Math.hypot(dx, dy), max = 46;
      if (l > max) { dx = (dx / l) * max; dy = (dy / l) * max; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.stick.x = dx / max; this.stick.y = dy / max;
    });
    const release = () => { sid = -1; this.stick.x = 0; this.stick.y = 0; knob.style.transform = ''; };
    zone.addEventListener('pointerup', release);
    zone.addEventListener('pointercancel', release);

    const look = wrap.querySelector('.look-zone') as HTMLElement;
    let lid = -1, lx = 0, ly = 0;
    look.addEventListener('pointerdown', (e) => { lid = e.pointerId; lx = e.clientX; ly = e.clientY; look.setPointerCapture(e.pointerId); });
    look.addEventListener('pointermove', (e) => {
      if (e.pointerId !== lid) return;
      this.look((e.clientX - lx) * 1.4, (e.clientY - ly) * 1.4); lx = e.clientX; ly = e.clientY;
    });
    look.addEventListener('pointerup', () => { lid = -1; });
    for (const btn of wrap.querySelectorAll<HTMLButtonElement>('[data-fly]')) {
      btn.addEventListener('pointerdown', () => { this.flyAxis = Number(btn.dataset.fly); });
      btn.addEventListener('pointerup', () => { this.flyAxis = 0; });
      btn.addEventListener('pointerleave', () => { this.flyAxis = 0; });
    }
    this.onChange(() => wrap.classList.toggle('flying', this.flying));
  }

  update(dt: number): void {
    const { avatar, heightAt, collisions, bounds } = this.o;
    let fwd = 0, side = 0, up = 0;
    if (this.enabled) {
      const k = this.keys;
      if (k.has('KeyW') || k.has('ArrowUp')) fwd += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) fwd -= 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) side -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) side += 1;
      if (k.has('Space')) up += 1;
      if (k.has('ShiftLeft') || k.has('ShiftRight')) up -= 1;
      fwd -= this.stick.y; side += this.stick.x;
      up += this.flyAxis;
    }
    const len = Math.hypot(fwd, side);
    if (len > 1) { fwd /= len; side /= len; }
    const speed = this.flying ? FLY_SPEED : SPEEDS[this.speedMode] * (this.speedFactor ? this.speedFactor(this.position.x, this.position.z) : 1);
    // Camera looks along -(sin yaw, cos yaw) from behind; forward = direction from camera to player
    const fx = -Math.sin(this.camYaw), fz = -Math.cos(this.camYaw);
    const rx = -fz, rz = fx;
    let mx = (fx * fwd + rx * side) * speed * dt;
    let mz = (fz * fwd + rz * side) * speed * dt;
    if (!this.flying && (mx || mz) && this.o.paceAt) {
      const k = this.o.paceAt(this.position.x, this.position.z, mx, mz);
      mx *= k; mz *= k;
    }

    if (this.flying) {
      this.position.x += mx; this.position.z += mz;
      this.position.y += up * speed * 0.6 * dt;
      const ground = heightAt(this.position.x, this.position.z);
      this.position.y = THREE.MathUtils.clamp(this.position.y, ground + 1.5, ground + 600);
    } else if (mx || mz) {
      const res = collisions.move(this.position.x, this.position.z, mx, mz, PLAYER_RADIUS);
      this.position.x = res.x; this.position.z = res.z;
    }
    this.position.x = THREE.MathUtils.clamp(this.position.x, bounds.minX + 5, bounds.maxX - 5);
    this.position.z = THREE.MathUtils.clamp(this.position.z, bounds.minZ + 5, bounds.maxZ - 5);
    if (!this.flying) {
      const g = heightAt(this.position.x, this.position.z);
      this.position.y = THREE.MathUtils.lerp(this.position.y, g, Math.min(1, dt * 18));
      if (Math.abs(this.position.y - g) > 3) this.position.y = g;
    }
    this.horizontalSpeed = Math.hypot(mx, mz) / Math.max(dt, 1e-4);

    // Avatar orientation + animation
    if (this.firstPerson) this.heading = this.camYaw + Math.PI;
    else if (mx || mz) {
      const target = Math.atan2(mx, mz);
      let d = target - this.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading += d * Math.min(1, dt * 10);
    }
    avatar.root.position.copy(this.position);
    avatar.root.rotation.y = this.heading;
    const mode: AvatarMode = this.flying ? 'fly' : this.horizontalSpeed < 0.2 ? 'idle' : this.speedMode === '1x' ? 'walk' : 'run';
    avatar.update(dt, this.horizontalSpeed, mode);
    avatar.shadow.position.set(this.position.x, heightAt(this.position.x, this.position.z) + 0.06, this.position.z);
    const air = this.position.y - heightAt(this.position.x, this.position.z);
    avatar.shadow.scale.setScalar(THREE.MathUtils.clamp(1 - air / 40, 0.3, 1));

    this.updateCamera(dt);
  }

  private updateCamera(dt: number): void {
    const cam = this.o.camera;
    if (this.firstPerson) {
      const eye = new THREE.Vector3(this.position.x, this.position.y + 1.72, this.position.z);
      cam.position.copy(eye);
      const dir = new THREE.Vector3(-Math.sin(this.camYaw) * Math.cos(this.camPitch), -Math.sin(this.camPitch), -Math.cos(this.camYaw) * Math.cos(this.camPitch));
      cam.lookAt(eye.add(dir));
      this.camInit = false;
      return;
    }
    const target = new THREE.Vector3(this.position.x, this.position.y + 1.5, this.position.z);
    const dist = this.flying ? Math.max(this.camDist, 14) : this.camDist;
    const desired = new THREE.Vector3(
      target.x + Math.sin(this.camYaw) * Math.cos(this.camPitch) * dist,
      target.y + Math.sin(this.camPitch) * dist,
      target.z + Math.cos(this.camYaw) * Math.cos(this.camPitch) * dist,
    );
    const floor = this.o.heightAt(desired.x, desired.z) + 0.6;
    if (desired.y < floor) desired.y = floor;
    if (!this.camInit) { this.camPos.copy(desired); this.camInit = true; }
    else this.camPos.lerp(desired, 1 - Math.exp(-dt * 12));
    cam.position.copy(this.camPos);
    // Aim a little above Sparky's head so he sits in the lower third and the
    // campus skyline fills the frame.
    cam.lookAt(target.x, target.y + 1.6 + dist * 0.06, target.z);
  }
}
