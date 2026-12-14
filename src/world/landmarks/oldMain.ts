import * as THREE from 'three';
import { LANDMARK_SHAPES, LM_COLORS as C } from '../../config/landmarks';
import { EXTENDED } from '../../config/styleGuide';
import { timeUniform } from '../../engine/materials';
import { circlePoly, rectPoly, type Poly } from '../geom';
import {
  archOutlineGeometry, gableRoofGeometry, ringGeometry, gableWallGeometry, groundRange, hipRoofGeometry, LandmarkKit, offsetPoly,
  type LandmarkBuild, type LandmarkContext,
} from './common';

/**
 * Old Main (1894-98, W. A. McGinnis), the oldest building on campus.
 * Sources: https://en.wikipedia.org/wiki/Old_Main_(Arizona_State_University) (brick on a granite base,
 * red sandstone stair, stone lintels and sill courses, hipped pressed-metal roof with castellated cresting
 * and ridge finials, two projecting gables on the north facade with the restored two-storey porch between
 * them, round-arched upper windows on the north and segmental on the south), https://sah-archipedia.org/node/7903.
 * Footprint: OpenStreetMap (LANDMARK_SHAPES.oldMain). The main facade faces north to University Drive and the
 * Old Main fountain, whose position is the centre of the four OSM lawn quadrants.
 */
export function buildOldMain({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.oldMain;
  const ox = lm.x, oz = lm.z;
  const kit = new LandmarkKit();
  const brick = kit.s('brick'), stone = kit.s('rocky'), trim = kit.s('concrete'), roof = kit.s('metal'), wood = kit.s('stucco'), paving = kit.s('brickPavers');
  const osm = offsetPoly(S.footprint, ox, oz);
  const g = groundRange(heightAt, osm);
  const base = g.min - 0.15;

  // Main block (local frame: x east, z south, origin = OSM reference point)
  const x0 = -20.6, x1 = 20.8, z0 = -20.5, z1 = 4.2;
  const W = x1 - x0, D = z1 - z0, xc = (x0 + x1) / 2, zc = (z0 + z1) / 2;
  const P = (x: number, z: number): [number, number] => [ox + x, oz + z];
  const yBase = 1.9, yF2 = 6.9, yEave = 11.7;
  const [cx, cz] = P(xc, zc);

  // Granite base (rough, slightly battered), brick body, rear annex + bridge
  stone.box(W + 0.5, yBase + (g.max - g.min) + 0.3, D + 0.5, cx, base - 0.2, cz, C.GRANITE);
  trim.box(W + 0.7, 0.28, D + 0.7, cx, base + yBase - 0.1, cz, C.RED_SANDSTONE); // water table
  brick.box(W, yEave - yBase, D, cx, base + yBase, cz, C.OLD_MAIN_BRICK);
  // East wing step (OSM: x 20.8..25.4, z -6.5..4.3)
  brick.box(4.6, yF2 + 2.4 - yBase, 10.8, ox + 23.1, base + yBase, oz - 1.1, C.OLD_MAIN_BRICK_DARK);
  stone.box(5, yBase + 0.3, 11.2, ox + 23.1, base - 0.2, oz - 1.1, C.GRANITE);
  roof.geometry(hipRoofGeometry(5.4, 11.4, 2.2), ox + 23.1, base + yF2 + 2.4, oz - 1.1, C.ROOF_METAL);
  // Rear service annex joined by a bridge (OSM: wide block z 9.9..15.5, narrow link z 4.3..9.9)
  brick.box(14.4, 6.2, 5.6, ox + 3.3, base, oz + 12.7, C.OLD_MAIN_BRICK_DARK);
  roof.geometry(hipRoofGeometry(15, 6.2, 1.8), ox + 3.3, base + 6.2, oz + 12.7, C.ROOF_METAL);
  brick.box(4.0, 3.2, 5.8, ox + 2.9, base + 3.0, oz + 7.1, C.OLD_MAIN_BRICK_DARK);
  kit.glass(4.1, 1.6, 5.0, ox + 2.9, base + 4.0, oz + 7.1, 0.3);

  // Sill courses and cornice in red sandstone
  for (const y of [yBase + 0.75, yF2 + 0.6]) trim.box(W + 0.24, 0.24, D + 0.24, cx, base + y, cz, C.RED_SANDSTONE);
  trim.box(W + 0.5, 0.22, D + 0.5, cx, base + yF2 - 0.1, cz, C.RED_SANDSTONE); // floor band
  trim.box(W + 1.1, 0.55, D + 1.1, cx, base + yEave - 0.15, cz, C.RED_SANDSTONE); // cornice
  roof.box(W + 1.6, 0.22, D + 1.6, cx, base + yEave + 0.38, cz, C.ROOF_METAL); // eave fascia

  // Hipped pressed-metal roof, ridge along x
  const roofH = 7.2;
  roof.geometry(hipRoofGeometry(W + 1.5, D + 1.5, roofH), cx, base + yEave + 0.55, cz, C.ROOF_METAL);
  const ridgeY = base + yEave + 0.55 + roofH, ridgeHalf = (W - D) / 2;
  // Castellated cresting along the ridge + finials at both ridge ends
  roof.box(ridgeHalf * 2, 0.12, 0.12, cx, ridgeY + 0.55, cz, C.ROOF_METAL);
  for (let i = 0, x = -ridgeHalf; x <= ridgeHalf + 0.01; i++, x += 0.55) roof.box(0.07, i % 2 ? 0.42 : 0.6, 0.07, cx + x, ridgeY, cz, C.ROOF_METAL);
  for (const s of [-1, 1]) {
    roof.cylinder(0.02, 0.12, 1.5, cx + s * ridgeHalf, ridgeY + 0.75, cz, C.ROOF_METAL, { segments: 6 });
    roof.geometry(new THREE.SphereGeometry(0.16, 8, 6), cx + s * ridgeHalf, ridgeY + 0.95, cz, C.ROOF_METAL);
  }

  // Chimneys (corbelled caps), rising through the roof slopes
  for (const [dx, dz] of [[-14.5, -4.5], [14.5, -4.5], [-8, 6], [8, 6]]) {
    const top = ridgeY + 1.6;
    brick.box(1.3, top - (base + yEave), 0.9, cx + dx, base + yEave, cz + dz, C.OLD_MAIN_BRICK_DARK);
    brick.box(1.6, 0.35, 1.2, cx + dx, top - 0.6, cz + dz, C.OLD_MAIN_BRICK_DARK);
    trim.box(1.7, 0.18, 1.3, cx + dx, top, cz + dz, C.RED_SANDSTONE);
  }

  // Dormers: three on the south slope, one on each end
  const dormer = (dx: number, dz: number, rotY: number) => {
    const yb = base + yEave + 1.2;
    const [px, pz] = [cx + dx, cz + dz];
    const s = Math.sin(rotY), c = Math.cos(rotY);
    roof.box(2.3, 3.3, 3.2, px, yb, pz, C.ROOF_METAL, { rotY });
    roof.geometry(gableRoofGeometry(2.8, 3.6, 1.3), px, yb + 3.3, pz, C.ROOF_METAL, { rotY });
    const fx = px + s * 1.62, fz = pz + c * 1.62;
    wood.box(1.5, 1.75, 0.08, fx, yb + 1.15, fz, C.PORCH_PAINT, { rotY });
    kit.glass(1.2, 1.45, 0.06, fx + s * 0.03, yb + 1.3, fz + c * 0.03, 0.42, { rotY });
  };
  for (const dx of [-11, 0, 11]) dormer(dx, D / 2 - 3.6, 0);
  dormer(-(W / 2) + 4, 0, -Math.PI / 2);
  dormer(W / 2 - 4, 0, Math.PI / 2);

  // --- Windows ---------------------------------------------------------------
  // Glass sits 0.04 m proud of the wall; a 0.24 m red-sandstone surround (sill, jambs, arched head)
  // stands 0.22 m proud, so the glass reads as recessed in the opening from any angle.
  let seed = 0;
  const win = (fx: number, fz: number, nx: number, nz: number, y: number, w: number, h: number, kind: 'round' | 'segment' | 'flat') => {
    const rotY = Math.atan2(nx, nz);
    trim.geometry(archOutlineGeometry(w + 0.5, h + 0.32, 0.22, kind, 0.25), fx + nx * 0.11, y - 0.16, fz + nz * 0.11, C.RED_SANDSTONE, { rotY });
    trim.box(w + 0.75, 0.16, 0.36, fx + nx * 0.16, y - 0.3, fz + nz * 0.16, C.RED_SANDSTONE, { rotY }); // projecting sill
    kit.glassGeom(archOutlineGeometry(w, h, 0.05, kind), fx + nx * 0.04, y, fz + nz * 0.04, (seed++ * 0.37) % 1, { rotY });
    wood.box(w, 0.09, 0.07, fx + nx * 0.08, y + h * 0.5, fz + nz * 0.08, C.PORCH_PAINT, { rotY }); // meeting rail (1-over-1 sash)
    wood.box(0.07, h * 0.92, 0.07, fx + nx * 0.08, y, fz + nz * 0.08, C.PORCH_PAINT, { rotY });
  };
  const yW1 = base + yBase + 1.05, yW2 = base + yF2 + 0.95, hW1 = 2.95, hW2 = 2.75, wW = 1.25;
  // Gable pavilions on the north face (local x centres), porch between them
  const gx = [xc - 11.6, xc + 11.6], gw = 8.2, gProj = 1.3;
  // North facade: pavilion windows (round heads upstairs, per Wikipedia), porch bay doors + windows
  for (const px of gx) {
    for (const dx of [-1.9, 1.9]) {
      win(ox + px + dx, oz + z0 - gProj, 0, -1, yW1, wW, hW1, 'segment');
      win(ox + px + dx, oz + z0 - gProj, 0, -1, yW2, wW, hW2, 'round');
    }
    // attic oculus in the gable
    trim.geometry(new THREE.TorusGeometry(0.62, 0.14, 6, 14), ox + px, base + yEave + 2.3, oz + z0 - gProj - 0.12, C.RED_SANDSTONE);
    kit.glassGeom(new THREE.CircleGeometry(0.55, 14), ox + px, base + yEave + 2.3, oz + z0 - gProj - 0.05, 0.6, { rotY: Math.PI });
    // basement windows in the granite
    for (const dx of [-1.9, 1.9]) kit.glass(1.0, 0.7, 0.06, ox + px + dx, base + 0.75, oz + z0 - gProj - 0.27, 0.15);
  }
  for (const dx of [-5.3, -3.2, 3.2, 5.3]) {
    win(ox + xc + dx, oz + z0, 0, -1, yW1, 1.1, hW1, 'segment');
    win(ox + xc + dx, oz + z0, 0, -1, yW2, 1.1, hW2, 'round');
  }
  // Entrance doors (both porch levels): panelled wood with transom
  for (const y of [base + yBase, base + yF2]) {
    trim.geometry(archOutlineGeometry(2.6, 3.7, 0.2, 'round', 0.22), ox + xc, y, oz + z0 - 0.1, C.RED_SANDSTONE, { rotY: Math.PI });
    wood.box(2.0, 2.7, 0.1, ox + xc, y, oz + z0 - 0.06, C.DOOR_WOOD);
    kit.glassGeom(archOutlineGeometry(2.0, 0.95, 0.05, 'round'), ox + xc, y + 2.72, oz + z0 - 0.04, 0.9, { rotY: Math.PI });
  }
  // South facade: segmental heads, 10 bays
  for (let i = 0; i < 10; i++) {
    const wx = ox + x0 + 2.3 + i * ((W - 4.6) / 9);
    if (Math.abs(wx - (ox + 3.0)) < 2.4) continue; // bridge to the annex
    win(wx, oz + z1, 0, 1, yW1, wW, hW1, 'segment');
    win(wx, oz + z1, 0, 1, yW2, wW, hW2, 'segment');
    kit.glass(1.0, 0.7, 0.06, wx, base + 0.75, oz + z1 + 0.27, 0.12);
  }
  // East and west ends: flattened heads, 5 bays
  for (const [fx, nx] of [[x0, -1], [x1, 1]] as const) {
    for (let i = 0; i < 5; i++) {
      const wz = oz + z0 + 2.8 + i * ((D - 5.6) / 4);
      if (nx > 0 && wz > oz - 6.8 && wz < oz + 4.5) continue; // east wing step
      win(ox + fx, wz, nx, 0, yW1, wW, hW1, 'flat');
      win(ox + fx, wz, nx, 0, yW2, wW, hW2, 'flat');
    }
  }

  // --- North gable pavilions --------------------------------------------------
  for (const px of gx) {
    const [gxw, gzw] = P(px, z0 - gProj / 2);
    stone.box(gw + 0.5, yBase + 0.3, gProj + 0.3, gxw, base - 0.2, gzw - 0.1, C.GRANITE);
    brick.box(gw, yEave - yBase, gProj, gxw, base + yBase, gzw, C.OLD_MAIN_BRICK);
    for (const y of [yBase + 0.75, yF2 + 0.6, yF2 - 0.1]) trim.box(gw + 0.24, 0.24, gProj + 0.24, gxw, base + y, gzw, C.RED_SANDSTONE);
    trim.box(gw + 0.5, 0.5, gProj + 0.5, gxw, base + yEave - 0.15, gzw, C.RED_SANDSTONE);
    // brick gable wall + sandstone coping, cross-gable roof running back into the hip
    const gh = 4.6;
    brick.geometry(gableWallGeometry(gw, gh, 0.7), gxw, base + yEave + 0.35, oz + z0 - gProj + 0.35, C.OLD_MAIN_BRICK);
    const slope = Math.atan2(gh, gw / 2), len = Math.hypot(gw / 2, gh) + 0.4;
    for (const s of [-1, 1]) {
      trim.box(len, 0.3, 0.95, gxw + s * (gw / 4), base + yEave + 0.35 + gh / 2 - 0.15, oz + z0 - gProj + 0.3, C.RED_SANDSTONE, { rotZ: -s * slope });
    }
    trim.box(0.5, 0.7, 0.5, gxw, base + yEave + gh + 0.2, oz + z0 - gProj + 0.3, C.RED_SANDSTONE); // apex block
    roof.geometry(gableRoofGeometry(gw + 0.8, 9, gh + 0.25), gxw, base + yEave + 0.4, oz + z0 - gProj + 4.6, C.ROOF_METAL);
    roof.cylinder(0.02, 0.1, 1.3, gxw, base + yEave + gh + 1.4, oz + z0 - gProj + 0.3, C.ROOF_METAL, { segments: 6 });
  }

  // --- Reconstructed two-storey wooden porch between the gables ----------------
  const pw = gx[1] - gx[0] - gw, pd = 3.8;
  const pzc = z0 - pd / 2;
  const [pcx, pcz] = P(xc, pzc);
  stone.box(pw, yBase - 0.05, pd, pcx, base, pcz, C.GRANITE);
  for (const [y, deck] of [[yBase, true], [yF2, true], [yEave - 0.25, false]] as const) {
    wood.box(pw + 0.3, deck ? 0.22 : 0.4, pd + 0.3, pcx, base + y - (deck ? 0.22 : 0), pcz, deck ? C.PORCH_FLOOR : C.PORCH_PAINT);
    wood.box(pw + 0.4, 0.3, 0.12, pcx, base + y - 0.5, oz + z0 - pd - 0.2, C.PORCH_PAINT); // fascia
  }
  // low-pitched porch roof
  roof.geometry(hipRoofGeometry(pw + 0.6, pd + 0.8, 0.9), pcx, base + yEave + 0.15, pcz - 0.2, C.ROOF_METAL);
  const posts = 6;
  for (let i = 0; i < posts; i++) {
    const px = ox + xc - pw / 2 + 0.25 + (i * (pw - 0.5)) / (posts - 1);
    const pz = oz + z0 - pd + 0.15;
    for (const [y0, y1] of [[yBase, yF2 - 0.22], [yF2, yEave - 0.25]]) {
      wood.box(0.26, y1 - y0, 0.26, px, base + y0, pz, C.PORCH_PAINT);
      wood.box(0.4, 0.2, 0.4, px, base + y0, pz, C.PORCH_PAINT); // plinth
      wood.box(0.42, 0.18, 0.42, px, base + y1 - 0.18, pz, C.PORCH_PAINT); // capital
      if (i < posts - 1) {
        const nx = ox + xc - pw / 2 + 0.25 + ((i + 1) * (pw - 0.5)) / (posts - 1);
        // brackets under the beam
        for (const s of [1, -1]) wood.box(0.55, 0.12, 0.1, (s > 0 ? px + 0.35 : nx - 0.35), base + y1 - 0.42, pz, C.PORCH_PAINT, { rotZ: s * 0.6 });
      }
    }
  }
  // balustrades on the upper deck (front + ends), and on the lower deck either side of the stair
  const rail = (xa: number, xb: number, z: number, y: number) => {
    const len = Math.abs(xb - xa), mx = (xa + xb) / 2;
    wood.box(len, 0.1, 0.16, mx, y + 0.92, z, C.PORCH_PAINT);
    wood.box(len, 0.08, 0.1, mx, y + 0.12, z, C.PORCH_PAINT);
    for (let x = Math.min(xa, xb) + 0.08; x < Math.max(xa, xb); x += 0.2) wood.box(0.05, 0.8, 0.05, x, y + 0.12, z, C.PORCH_PAINT);
  };
  const fz = oz + z0 - pd + 0.15;
  rail(ox + xc - pw / 2 + 0.4, ox + xc + pw / 2 - 0.4, fz, base + yF2);
  rail(ox + xc - pw / 2 + 0.4, ox + xc - 2.3, fz, base + yBase);
  rail(ox + xc + 2.3, ox + xc + pw / 2 - 0.4, fz, base + yBase);

  // Projecting red-sandstone stairway down to the lawn, with stair copings
  const steps = 9, run = 0.42;
  for (let s = 0; s < steps; s++) {
    const y = base + yBase - (s + 1) * (yBase / steps);
    trim.box(4.2, yBase / steps + 0.02, run * (steps - s), ox + xc, y, oz + z0 - pd - (run * (steps - s)) / 2, C.RED_SANDSTONE);
  }
  for (const sx of [-1, 1]) {
    trim.segment(new THREE.Vector3(ox + xc + sx * 2.35, base + yBase + 0.25, oz + z0 - pd), new THREE.Vector3(ox + xc + sx * 2.35, base + 0.4, oz + z0 - pd - steps * run), 0.5, 0.75, C.RED_SANDSTONE);
    trim.box(0.7, 1.4, 0.7, ox + xc + sx * 2.35, base, oz + z0 - pd - steps * run - 0.2, C.RED_SANDSTONE); // newel blocks
  }

  // --- Fountain and the brick-paver walk to it --------------------------------
  const [fx, fzW] = P(S.fountain[0], S.fountain[1]);
  const fy = heightAt(fx, fzW);
  const stairFoot = oz + z0 - pd - steps * run - 0.6;
  const walkLen = stairFoot - (fzW + 11);
  if (walkLen > 0.5) paving.box(4.4, 0.14, walkLen, ox + xc, fy + 0.02, fzW + 11 + walkLen / 2, C.BRICK_PAVER);
  paving.cylinder(11, 11, 0.14, fx, fy + 0.09, fzW, C.BRICK_PAVER, { segments: 40 }); // plaza ring
  trim.geometry(ringGeometry(7.55, 7.9, 0.62, 48), fx, fy + 0.12, fzW, C.CONCRETE_PAVING); // basin wall + coping
  trim.cylinder(1.2, 1.6, 1.8, fx, fy + 1.4, fzW, C.CONCRETE_PAVING, { segments: 16 }); // pedestal
  trim.cylinder(2.5, 1.8, 0.4, fx, fy + 2.35, fzW, C.CONCRETE_PAVING, { segments: 24 }); // upper bowl
  trim.geometry(ringGeometry(2.5, 2.8, 0.32, 28), fx, fy + 2.45, fzW, C.CONCRETE_PAVING);
  trim.cylinder(0.35, 0.5, 1.4, fx, fy + 3.25, fzW, C.CONCRETE_PAVING, { segments: 12 });
  trim.cylinder(0.9, 0.55, 0.3, fx, fy + 4.0, fzW, C.CONCRETE_PAVING, { segments: 16 }); // finial bowl

  const group = kit.build('oldMain');
  const water = fountainWater(7.5);
  water.position.set(fx, fy + 0.58, fzW);
  const upper = fountainWater(2.6);
  upper.position.set(fx, fy + 2.68, fzW);
  const spray = fountainSpray();
  spray.position.set(fx, fy + 4.2, fzW);
  group.add(water, upper, spray);

  const porch: Poly = rectPoly(ox + xc, oz + z0 - (pd + steps * run) / 2, pw + 0.6, pd + steps * run);
  return {
    id: lm.id,
    group,
    footprints: [osm, rectPoly(ox + gx[0], oz + z0 - gProj / 2, gw, gProj), rectPoly(ox + gx[1], oz + z0 - gProj / 2, gw, gProj), porch, circlePoly(fx, fzW, 7.9, 20)],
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
