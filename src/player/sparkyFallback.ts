import * as THREE from 'three';
import { EXTENDED, JERSEY_COLORS, PALETTE, type JerseyColor } from '../config/styleGuide';
import { withAsuFog } from '../engine/materials';
import { MeshBuilder } from '../engine/meshBuilder';
import type { AvatarMode } from './sparkyAnim';

/**
 * The original box-built Sparky, kept as the placeholder shown until the
 * rigged model (sparky.glb) streams in, and for good if it cannot load.
 *
 * Sparky the Sun Devil, as an original stylized low-poly mascot: maroon-red
 * devil with gold horns, a pointed tail, a goatee, an ASU jersey (color is
 * switchable) and a gold pitchfork, with a procedural walk / run / fly cycle.
 *
 * Origin is at the feet; the model faces +Z. ~1.9 m tall.
 */

function part(build: (b: MeshBuilder) => void, name: string): THREE.Group {
  const b = new MeshBuilder();
  build(b);
  const g = b.build(name);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
  return g;
}

export class ProceduralSparky {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private head = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private tail: THREE.Group[] = [];
  private jerseyMat = withAsuFog(new THREE.MeshLambertMaterial({ color: PALETTE.ASU_GOLD }), 'sparky-fallback-jersey');
  private jerseyTrimMat = withAsuFog(new THREE.MeshLambertMaterial({ color: PALETTE.ASU_MAROON }), 'sparky-fallback-trim');
  private phase = 0;
  private time = 0;

  constructor() {
    const skin = EXTENDED.SPARKY_SKIN, dark = EXTENDED.SPARKY_DARK, gold = PALETTE.ASU_GOLD;
    this.root.name = 'sparky:placeholder';
    this.root.add(this.body);
    this.body.position.y = 0.98; // hip height

    // ---- Torso: jersey (own material so the color can switch) ----
    const torsoGeo = new THREE.CylinderGeometry(0.36, 0.25, 0.62, 8).translate(0, 0.33, 0);
    const torso = new THREE.Mesh(torsoGeo, this.jerseyMat);
    torso.castShadow = true;
    torso.scale.set(1, 1, 0.68);
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.035, 5, 10).rotateX(Math.PI / 2).translate(0, 0.64, 0), this.jerseyTrimMat);
    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.245, 0.06, 8).translate(0, 0.04, 0), this.jerseyTrimMat);
    hem.scale.set(1, 1, 0.74);
    // Chest "A"-style stripe pair on the jersey (in jersey trim color)
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.02).translate(0, 0.46, 0.215), this.jerseyTrimMat);
    this.body.add(torso, collar, hem, stripe);

    // Shorts
    this.body.add(part((b) => b.cylinder(0.25, 0.27, 0.22, 0, -0.04, 0, dark, { segments: 8 }), 'sparky:shorts'));

    // ---- Head ----
    // Mascot proportions: an oversized head reads as Sparky, not a generic person
    this.head.position.set(0, 0.66, 0.02);
    this.head.scale.setScalar(1.5);
    this.head.add(part((b) => {
      b.cylinder(0.07, 0.08, 0.1, 0, 0.02, 0, skin, { segments: 6 }); // neck
      b.geometry(new THREE.IcosahedronGeometry(0.21, 1), 0, 0.27, 0, skin, { scale: [1, 1.08, 0.95] });
      b.geometry(new THREE.IcosahedronGeometry(0.11, 1), 0, 0.18, 0.14, skin, { scale: [1.2, 0.8, 0.9] }); // muzzle
      // Eyes + pupils
      for (const s of [-1, 1]) {
        b.geometry(new THREE.SphereGeometry(0.055, 8, 6), s * 0.075, 0.32, 0.165, EXTENDED.EYE_WHITE, { scale: [1, 1.25, 0.6] });
        b.geometry(new THREE.SphereGeometry(0.025, 6, 5), s * 0.07, 0.315, 0.2, dark);
        // Sly angled brows
        b.box(0.1, 0.025, 0.03, s * 0.08, 0.385, 0.18, dark, { rotZ: s * 0.35 });
        // Pointed ears
        b.geometry(new THREE.ConeGeometry(0.045, 0.14, 4), s * 0.21, 0.3, 0, skin, { rotZ: -s * 1.2 });
      }
      // Grin + nose
      b.box(0.13, 0.02, 0.02, 0, 0.13, 0.245, dark);
      b.geometry(new THREE.SphereGeometry(0.03, 6, 5), 0, 0.22, 0.25, skin);
      // Goatee
      b.geometry(new THREE.ConeGeometry(0.04, 0.13, 5), 0, 0.03, 0.19, dark, { rotX: Math.PI + 0.35 });
      // Gold horns, curving up and out (two cone segments each)
      for (const s of [-1, 1]) {
        b.geometry(new THREE.ConeGeometry(0.055, 0.14, 6), s * 0.12, 0.47, 0.02, gold, { rotZ: -s * 0.55 });
        b.geometry(new THREE.ConeGeometry(0.03, 0.12, 6), s * 0.17, 0.57, 0.02, gold, { rotZ: -s * 0.15 });
      }
    }, 'sparky:head'));
    this.body.add(this.head);

    // ---- Arms (pivot at shoulder) ----
    const arm = (g: THREE.Group, s: number) => {
      g.position.set(s * 0.38, 0.58, 0);
      g.scale.set(1.25, 1, 1.25); // chunkier, athletic arms
      g.add(part((b) => {
        b.cylinder(0.07, 0.065, 0.12, 0, -0.04, 0, skin, { segments: 6 }); // shoulder under sleeve
        b.cylinder(0.06, 0.055, 0.34, 0, -0.24, 0, skin, { segments: 6 });
        b.cylinder(0.055, 0.05, 0.3, 0, -0.5, 0.02, skin, { segments: 6 });
        b.geometry(new THREE.SphereGeometry(0.07, 6, 5), 0, -0.68, 0.03, skin); // hand
      }, 'sparky:arm'));
      // sleeve in jersey color
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.08, 0.16, 6).translate(0, -0.06, 0), this.jerseyMat);
      sleeve.castShadow = true;
      g.add(sleeve);
      this.body.add(g);
    };
    arm(this.armL, 1);
    arm(this.armR, -1);

    // Pitchfork in the right hand
    this.armR.add(part((b) => {
      b.cylinder(0.022, 0.022, 1.75, 0, -0.5, 0.05, gold, { segments: 6 }); // shaft, held upright
      b.box(0.32, 0.04, 0.045, 0, 0.36, 0.05, gold); // crossbar
      for (const tx of [-0.14, 0, 0.14]) {
        b.cylinder(0.016, 0.016, 0.16, tx, 0.47, 0.05, gold, { segments: 5 });
        b.geometry(new THREE.ConeGeometry(0.03, 0.12, 4), tx, 0.6, 0.05, gold);
      }
    }, 'sparky:pitchfork'));

    // ---- Legs (pivot at hip) ----
    const leg = (g: THREE.Group, s: number) => {
      g.position.set(s * 0.12, -0.04, 0);
      g.add(part((b) => {
        b.cylinder(0.085, 0.075, 0.46, 0, -0.25, 0, skin, { segments: 6 });
        b.cylinder(0.072, 0.06, 0.4, 0, -0.66, 0, skin, { segments: 6 });
        b.box(0.14, 0.09, 0.27, 0, -0.94, 0.05, dark); // boot
        b.box(0.15, 0.05, 0.08, 0, -0.9, -0.06, gold); // boot heel trim
      }, 'sparky:leg'));
      this.body.add(g);
    };
    leg(this.legL, 1);
    leg(this.legR, -1);

    // ---- Tail: chain of segments ending in a gold arrowhead ----
    let parent: THREE.Object3D = this.body;
    for (let i = 0; i < 6; i++) {
      const seg = new THREE.Group();
      seg.position.set(0, i === 0 ? 0.02 : 0, i === 0 ? -0.2 : -0.12);
      seg.add(part((b) => b.cylinder(0.026 - i * 0.002, 0.03 - i * 0.002, 0.13, 0, 0, -0.06, skin, { segments: 5, rotX: Math.PI / 2 }), 'sparky:tail'));
      if (i === 5) seg.add(part((b) => b.geometry(new THREE.ConeGeometry(0.07, 0.14, 3), 0, 0, -0.17, gold, { rotX: -Math.PI / 2, scale: [1, 1, 0.35] }), 'sparky:tailtip'));
      parent.add(seg);
      this.tail.push(seg);
      parent = seg;
    }
  }

  setJersey(c: JerseyColor): void {
    this.jerseyMat.color.set(JERSEY_COLORS[c]);
    this.jerseyTrimMat.color.set(c === 'Gold' ? PALETTE.ASU_MAROON : PALETTE.ASU_GOLD);
  }

  /**
   * @param speed horizontal speed in m/s
   * @param mode movement mode
   */
  update(dt: number, speed: number, mode: AvatarMode): void {
    this.time += dt;
    const running = mode === 'run';
    const stride = mode === 'fly' ? 0 : Math.min(1, speed / 4);
    // stride frequency tuned so a 5 m/s walk reads naturally; faster modes cap cadence
    const cadence = mode === 'fly' ? 0 : Math.min(2.6, 1.1 + speed * 0.09);
    this.phase += dt * cadence * Math.PI * 2;
    const s = Math.sin(this.phase);
    const swing = (running ? 0.95 : 0.6) * stride;

    if (mode === 'fly') {
      // Superhero glide: arms forward-out, legs trailing, gentle hover
      const hover = Math.sin(this.time * 2.2) * 0.06;
      this.body.position.y = 0.98 + hover;
      this.body.rotation.x = THREE.MathUtils.lerp(this.body.rotation.x, 0.9 * Math.min(1, speed / 20), 0.1);
      this.armL.rotation.set(-2.6, 0, 0.35);
      this.armR.rotation.set(-2.6, 0, -0.35);
      this.legL.rotation.set(0.25, 0, 0.05);
      this.legR.rotation.set(0.35, 0, -0.05);
    } else {
      const bob = Math.abs(s) * 0.07 * stride;
      const breathe = stride < 0.05 ? Math.sin(this.time * 2) * 0.01 : 0;
      this.body.position.y = 0.98 + bob + breathe;
      this.body.rotation.x = THREE.MathUtils.lerp(this.body.rotation.x, (running ? 0.22 : 0.06) * stride, 0.15);
      this.legL.rotation.set(s * swing, 0, 0);
      this.legR.rotation.set(-s * swing, 0, 0);
      this.armL.rotation.set(-s * swing * 0.8, 0, 0.08);
      // right arm holds the pitchfork: smaller swing, slightly raised
      this.armR.rotation.set(s * swing * 0.4 - 0.25, 0, -0.08);
      this.head.rotation.y = Math.sin(this.time * 0.7) * 0.12 * (1 - stride);
    }
    // Tail: travelling wave, livelier when moving
    const amp = 0.25 + stride * 0.25;
    this.tail.forEach((seg, i) => {
      seg.rotation.y = Math.sin(this.time * 3 - i * 0.8) * amp * 0.5;
      seg.rotation.x = (i === 0 ? 0.5 : 0) + Math.sin(this.time * 2 - i * 0.6) * 0.15 - (mode === 'fly' ? 0.1 : 0);
    });
  }

  /** Free the placeholder's own geometry and materials once the rigged model replaces it. */
  dispose(): void {
    this.root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    this.jerseyMat.dispose();
    this.jerseyTrimMat.dispose();
  }
}
