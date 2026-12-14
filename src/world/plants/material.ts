import * as THREE from 'three';
import { patch, timeUniform } from '../../engine/materials';
import { foliageAtlas } from './atlas';

/**
 * One material for every plant (near batch and far impostors), plus the shadow
 * depth material that applies the same wind and alpha cut-out.
 *
 *  - Alpha-tested atlas with alphaToCoverage (soft edges under MSAA, a plain
 *    alpha test otherwise), double-sided.
 *  - Bent normals are kept on back faces: three normally flips the normal of a
 *    back face, which would light the inside of a crown as if it faced away.
 *  - Translucency: leaves seen against a low sun glow faintly (uSunDir).
 *  - Wind (vertexPre): the whole plant bends with height^2 in one world-space
 *    wind direction with slow gusts, so neighbouring trees sway together;
 *    fronds and leaf clusters add a faster flutter weighted by aWind.
 *  - LOD cross-fade: per-instance alpha from the batch colour drives a screen
 *    dither; impostors use the complementary dither so the two never double up.
 *  - Bark, palm boots, agave and gravel get procedural patterns from aBark.
 */

export const windBendUniform = { value: 0.0016 };
export const ALPHA_TEST = 0.42;

const WIND_DECL = /* glsl */ `
attribute float aWind;
uniform float uWindBend;
`;

/** Needs transformed, position, aWind, uTime, uWindBend, modelMatrix and the batching/instancing matrix. */
const WIND_VERT = /* glsl */ `
{
  mat4 asuInst = mat4(1.0);
  #ifdef USE_BATCHING
    asuInst = batchingMatrix;
  #endif
  #ifdef USE_INSTANCING
    asuInst = instanceMatrix;
  #endif
  vec3 asuBase = (modelMatrix * vec4(asuInst[3].xyz, 1.0)).xyz;
  float asuPh = dot(asuBase.xz, vec2(0.071, 0.053));
  float asuGust = 0.55 + 0.45 * sin(uTime * 0.31 + asuBase.x * 0.011) * sin(uTime * 0.17 + asuBase.z * 0.009 + 1.3);
  float asuSway = (sin(uTime * 1.05 + asuPh) * 0.65 + sin(uTime * 1.83 + asuPh * 1.7) * 0.35 + 0.35) * asuGust;
  // world wind direction -> local space (undo the instance rotation and uniform scale)
  mat3 asuM3 = mat3(asuInst);
  float asuS2 = max(dot(asuM3[0], asuM3[0]), 1e-4);
  vec3 asuWL = transpose(asuM3) * vec3(0.8, 0.0, 0.6) / asuS2;
  float asuH = max(transformed.y, 0.0);
  transformed += asuWL * (uWindBend * asuH * asuH * asuSway);
  float asuFl = aWind * (sin(uTime * 4.7 + asuPh * 3.1 + dot(position, vec3(1.7, 0.9, 1.3))) * 0.6
              + sin(uTime * 7.3 + asuPh + position.y * 2.1) * 0.4) * (0.45 + 0.55 * asuGust);
  transformed += asuWL * asuFl * 0.09;
  transformed.y += asuFl * 0.05 / sqrt(asuS2);
}
`;

const BARK_GLSL = /* glsl */ `
{
  // LOD cross-fade (instance alpha), complementary for impostors
  float asuFade = vColor.a;
  if (asuFade < 0.999) {
    float asuH = asuHash(floor(gl_FragCoord.xy) * 0.37 + 0.5);
    if (vBark < -0.5) asuH = 1.0 - asuH;
    if (asuH > asuFade) discard;
    diffuseColor.a /= max(asuFade, 1e-3);
  }
  float id = floor(vBark + 0.5);
  if (id > 0.5) {
    float ang = atan(vLocal.z, vLocal.x);
    float y = vLocal.y;
    float m = 1.0;
    if (id == 1.0) {
      // date palm: spiral diamond leaf-base scars
      float a = ang / 6.2831853 * 7.0;
      float r = y / 0.26;
      float d1 = fract(a + r * 0.5), d2 = fract(a - r * 0.5);
      float e = min(min(d1, 1.0 - d1), min(d2, 1.0 - d2));
      float lip = smoothstep(0.0, 0.13, e) * (0.7 + 0.3 * fract(d1 + d2));
      m = (0.52 + 0.55 * lip) * (0.88 + 0.24 * asuNoise(vec2(a * 3.0, y * 5.0)));
      float aa = clamp(max(fwidth(a), fwidth(r)) * 1.6, 0.0, 1.0);
      m = mix(m, 0.86, aa);
    } else if (id == 2.0) {
      // fan palm: horizontal leaf-scar rings over fibrous grey bark
      float ring = fract(y / 0.1);
      m = (0.8 + 0.2 * smoothstep(0.0, 0.25, ring) * smoothstep(1.0, 0.55, ring)) * (0.86 + 0.28 * asuNoise(vec2(ang * 9.0, y * 1.5)));
      m = mix(m, 0.9, clamp(fwidth(y / 0.1) * 1.5, 0.0, 1.0));
    } else if (id == 3.0) {
      // palo verde: smooth green bark, faint lenticels
      m = 0.9 + 0.16 * asuNoise(vec2(ang * 3.0, y * 4.0)) - 0.12 * step(0.93, asuHash(floor(vec2(ang * 12.0, y * 18.0))));
    } else if (id == 4.0) {
      // mesquite / olive: deep vertical furrows
      float f = asuNoise(vec2(ang * 5.0, y * 1.1)) * 0.65 + asuNoise(vec2(ang * 13.0, y * 2.7)) * 0.35;
      m = 0.55 + 0.55 * smoothstep(0.28, 0.62, f);
    } else if (id == 5.0) {
      m = 0.93 + 0.12 * asuNoise(vLocal.xz * 9.0 + y * 4.0);
    } else if (id == 6.0) {
      // decomposed granite: pebble speckle, faded out before it can shimmer
      vec2 g = vWPos.xz * 22.0;
      float sp = asuHash(floor(g));
      float aa = clamp(max(fwidth(g.x), fwidth(g.y)) - 0.4, 0.0, 1.0);
      m = mix(0.8 + 0.34 * sp, 0.97, aa) * (0.9 + 0.2 * asuFbm(vWPos.xz * 0.7));
    } else if (id == 7.0) {
      m = 0.8 + 0.4 * asuHash(floor(vLocal.xz * 40.0 + y * 31.0));
    } else if (id == 8.0) {
      float rib = abs(fract(ang / 6.2831853 * 20.0) - 0.5) * 2.0;
      m = 0.78 + 0.28 * smoothstep(0.2, 0.8, rib);
    }
    diffuseColor.rgb *= m;
  } else {
    // foliage: broad, slow colour variation across a crown
    diffuseColor.rgb *= 0.92 + 0.16 * asuNoise(vWPos.xz * 0.35 + vWPos.y * 0.2);
  }
}
`;

const TRANSLUCENCY = /* glsl */ `
if (vBark < 0.5) {
  vec3 asuV = normalize(vWPos - cameraPosition);
  float asuBack = pow(max(dot(asuV, uSunDir), 0.0), 4.0);
  float asuLow = 1.0 - smoothstep(0.08, 0.7, uSunDir.y);
  float asuDay = (1.0 - uNight) * smoothstep(-0.05, 0.05, uSunDir.y);
  totalEmissiveRadiance += diffuseColor.rgb * uSunColor * asuBack * (0.25 + 0.75 * asuLow) * 0.9 * asuDay;
}
`;

let cache: { material: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } | null = null;

export function plantMaterials(): { material: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial } {
  if (cache) return cache;
  const map = foliageAtlas(ALPHA_TEST);
  const material = new THREE.MeshStandardMaterial({
    map, vertexColors: true, alphaTest: ALPHA_TEST, alphaToCoverage: true, side: THREE.DoubleSide,
    roughness: 0.8, metalness: 0, envMapIntensity: 0.45,
  });
  material.shadowSide = THREE.DoubleSide;
  material.name = 'plants';
  patch(material, {
    key: 'asu-plants',
    uniforms: { uWindBend: windBendUniform },
    vertexDecl: `uniform float uTime;\n${WIND_DECL}attribute float aBark;\nvarying float vBark;\nvarying vec3 vLocal;`,
    vertexPre: WIND_VERT,
    // the shared world-position helper only knows instancing: redo it for batching
    vertexMain: `vBark = aBark; vLocal = position;
#ifdef USE_BATCHING
  vWPos = (modelMatrix * batchingMatrix * vec4(transformed, 1.0)).xyz;
#endif`,
    fragmentDecl: 'varying float vBark;\nvarying vec3 vLocal;',
    diffuse: BARK_GLSL,
    // leaves go matte after dark: moon and sky glints on thousands of leaf cards read as cyan glitter
    roughness: 'roughnessFactor = vBark > 0.5 ? 0.92 : mix(0.66, 1.0, uNight);',
    emissive: TRANSLUCENCY,
  });
  const patched = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    patched.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
  normal = normalize(vNormal);
  nonPerturbedNormal = normal;
#endif`);
  };

  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5, side: THREE.DoubleSide });
  depth.name = 'plants-depth';
  depth.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uTime: timeUniform, uWindBend: windBendUniform });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\n${WIND_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WIND_VERT}`);
  };
  depth.customProgramCacheKey = () => 'asu-plants-depth';
  cache = { material, depth };
  return cache;
}
