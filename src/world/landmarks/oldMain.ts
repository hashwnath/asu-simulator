import * as THREE from 'three';
import { EXTENDED, PALETTE } from '../../config/styleGuide';
import { MeshBuilder } from '../../engine/meshBuilder';
import { timeUniform } from '../../engine/materials';
import { circlePoly, rectPoly } from '../geom';
import { groundUnder, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Old Main (1898): three-storey red-brick Victorian with white trim, a hipped
 * roof, a central gabled bay with a white two-level portico, and the Old Main
 * Fountain on the lawn to the south.
 */
export function buildOldMain({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const b = new MeshBuilder();
  const { x, z } = lm;
  const W = 52, D = 22, H = 15;
  const base = groundUnder(heightAt, x, z, W, D) - 0.3;
  const brick = PALETTE.TERRACOTTA_BRICK, trim = EXTENDED.WHITE_TRIM, roof = PALETTE.ARCADE_SHADOW;

  // Foundation + main body
  b.box(W + 1, 1.4, D + 1, x, base, z, PALETTE.SANDSTONE_BASE);
  b.box(W, H, D, x, base + 1.2, z, brick);
  // Floor bands and cornice
  for (const y of [5.4, 10.0]) b.box(W + 0.4, 0.45, D + 0.4, x, base + y, z, trim);
  b.box(W + 1.4, 0.8, D + 1.4, x, base + H + 1.0, z, trim);
  // Tall arched-look windows: white frame + glass, 3 floors
  for (let f = 0; f < 3; f++) {
    const y = base + 2.4 + f * 4.4;
    for (let i = 0; i < 11; i++) {
      const wx = x - W / 2 + 3 + i * ((W - 6) / 10);
      if (Math.abs(wx - x) < 6) continue; // central bay handled below
      for (const side of [1, -1]) {
        const fz = z + side * (D / 2 + 0.05);
        b.box(1.9, 2.9, 0.2, wx, y - 0.2, fz, trim);
        b.box(1.4, 2.4, 0.26, wx, y, fz, EXTENDED.GLASS, { channel: 'window', lit: ((i * 7 + f * 3) % 10) / 10 });
      }
    }
  }
  // Hipped roof: stacked shrinking slabs
  for (let k = 0; k < 6; k++) {
    const s = 1 - k * 0.14;
    b.box((W + 1) * s, 1.1, (D + 1) * (s - 0.04), x, base + H + 1.8 + k * 1.05, z, roof);
  }
  // Corner chimneys
  for (const [cx, cz] of [[-W / 2 + 4, -D / 2 + 3], [W / 2 - 4, -D / 2 + 3], [-W / 2 + 4, D / 2 - 3], [W / 2 - 4, D / 2 - 3]]) {
    b.box(1.4, 6, 1.4, x + cx, base + H + 2, z + cz, brick);
  }
  // Central projecting bay with gable, facing south (+Z)
  const bayZ = z + D / 2 + 3;
  b.box(14, H + 3, 6, x, base + 1.2, bayZ - 1, brick);
  const gable = new THREE.CylinderGeometry(0.01, 8.6, 6, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.45);
  b.geometry(gable, x, base + H + 7.2, bayZ - 1, roof);
  gable.dispose();
  // White two-level portico with columns + balcony
  b.box(16, 0.8, 8, x, base, bayZ + 4, trim);
  for (let i = 0; i < 6; i++) {
    const cx = x - 7 + i * 2.8;
    b.cylinder(0.32, 0.36, 9.4, cx, base + 0.8 + 4.7, bayZ + 7.4, trim, { segments: 8 });
  }
  b.box(16.6, 0.7, 8.6, x, base + 5.2, bayZ + 4, trim); // balcony deck
  b.box(16.6, 1.0, 0.25, x, base + 5.9, bayZ + 8.2, trim); // balustrade
  b.box(17.2, 1.0, 9.0, x, base + 10.2, bayZ + 4, trim); // portico roof
  b.box(3.4, 4.0, 0.3, x, base + 0.8, bayZ + 2, PALETTE.ARCADE_SHADOW); // doors
  b.box(3.0, 3.4, 0.3, x, base + 6.1, bayZ + 2, EXTENDED.GLASS, { channel: 'window', lit: 0.2 });
  // Steps
  for (let s = 0; s < 4; s++) b.box(10 - s * 0.6, 0.25, 2.4 - s * 0.4, x, base + s * 0.22, bayZ + 9.2 - s * 0.4, PALETTE.CONCRETE_WALK);

  // Lawn + fountain to the south
  const fz = z + 44, fx = x;
  const fy = heightAt(fx, fz);
  b.box(64, 0.12, 40, fx, fy + 0.05, fz, PALETTE.CAMPUS_LAWN);
  b.box(4, 0.14, 32, fx, fy + 0.1, z + 28, PALETTE.CONCRETE_WALK); // walk from portico to fountain
  b.cylinder(11, 11, 0.16, fx, fy + 0.14, fz, PALETTE.CONCRETE_WALK, { segments: 32 }); // plaza ring
  b.cylinder(7.2, 7.4, 0.9, fx, fy + 0.6, fz, PALETTE.ADOBE_STUCCO, { segments: 32 }); // basin wall
  b.cylinder(1.6, 2.0, 1.6, fx, fy + 1.4, fz, PALETTE.ADOBE_STUCCO, { segments: 16 }); // pedestal
  b.cylinder(3.0, 2.2, 0.4, fx, fy + 2.3, fz, PALETTE.ADOBE_STUCCO, { segments: 20 }); // upper bowl
  b.cylinder(0.4, 0.5, 1.6, fx, fy + 3.2, fz, PALETTE.ADOBE_STUCCO, { segments: 10 });
  // flower beds with maroon/gold accents
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.cylinder(1.1, 1.1, 0.35, fx + Math.cos(a) * 9.2, fy + 0.3, fz + Math.sin(a) * 9.2, i % 2 ? PALETTE.ASU_MAROON : PALETTE.ASU_GOLD, { segments: 10 });
  }

  const group = b.build('oldMain');

  // Water: ripple shader (1 draw call) + spray particles (1 draw call)
  const water = fountainWater(6.9);
  water.position.set(fx, fy + 0.95, fz);
  const upper = fountainWater(2.8);
  upper.position.set(fx, fy + 2.55, fz);
  const spray = fountainSpray();
  spray.position.set(fx, fy + 4.0, fz);
  group.add(water, upper, spray);

  return {
    id: lm.id,
    group,
    footprints: [rectPoly(x, z, W, D), rectPoly(x, bayZ + 3, 17, 10), circlePoly(fx, fz, 7.4, 20)],
    update: (_dt, t) => {
      const pos = spray.geometry.attributes.position as THREE.BufferAttribute;
      const seeds = spray.geometry.attributes.seed as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const s = seeds.getX(i);
        const life = (t * 0.9 + s) % 1;
        const a = s * 97.0;
        const r = life * 2.4;
        pos.setXYZ(i, Math.cos(a) * r, 3.2 * life - 4.2 * life * life, Math.sin(a) * r);
      }
      pos.needsUpdate = true;
    },
  };
}

/** Animated ripple water disc. Exported for the lab. */
export function fountainWater(radius: number): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeUniform, uDeep: { value: new THREE.Color(EXTENDED.WATER) }, uFoam: { value: new THREE.Color(EXTENDED.WATER_FOAM) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uDeep; uniform vec3 uFoam; varying vec2 vUv;
      void main() {
        vec2 p = vUv - 0.5; float r = length(p) * 2.0;
        float ring = sin(r * 26.0 - uTime * 3.2) * 0.5 + 0.5;
        float cross = sin((p.x + p.y) * 40.0 + uTime * 1.3) * 0.5 + 0.5;
        float foam = smoothstep(0.82, 1.0, ring) * (1.0 - r) + smoothstep(0.92, 1.0, cross) * 0.15;
        vec3 col = mix(uDeep, uFoam, clamp(foam + (1.0 - r) * 0.12, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const geo = new THREE.CircleGeometry(radius, 32).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.name = 'fountain:water';
  return m;
}

/** Fountain spray as a small Points cloud. Exported for the lab. */
export function fountainSpray(count = 220): THREE.Points {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) seeds[i] = (i * 0.618034) % 1;
  geo.setAttribute('seed', new THREE.BufferAttribute(seeds, 1));
  const mat = new THREE.PointsMaterial({ color: EXTENDED.WATER_FOAM, size: 0.22, transparent: true, opacity: 0.85, depthWrite: false });
  const p = new THREE.Points(geo, mat);
  p.name = 'fountain:spray';
  p.frustumCulled = false;
  return p;
}
