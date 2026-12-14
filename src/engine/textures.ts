import * as THREE from 'three';
import { EXTENDED } from '../config/styleGuide';
import { patch } from './materials';

/**
 * PBR texture sets baked by scripts/fetch-assets.mjs into public/assets/textures/<key>/{color,normal,arm}.webp
 * (arm = ambient occlusion R, roughness G, metalness B, as three.js expects; normals are OpenGL convention).
 *
 * API CONTRACT (other modules rely on it; keep these signatures):
 *  - PbrKey: the texture set names below.
 *  - pbrMaterial(key, opts): a MeshStandardMaterial that maps the set in WORLD SPACE (box mapping by the
 *    surface normal, so geometry needs no UVs), with the shared fog/detail patch applied. It is returned
 *    immediately; the maps stream in after the first frame (call startTextureStreaming()).
 *    opts.scale = metres covered by one texture repeat (default per key), opts.tint multiplies the colour map,
 *    opts.vertexColors multiplies vertex colours, opts.normalScale, opts.roughness / metalness overrides.
 *  - startTextureStreaming(): begin loading every requested set (call once after the first frame).
 *
 * How it works:
 *  - Every set lives in ONE layer of three shared texture arrays (colour sRGB, normal linear, arm linear).
 *    Every PBR surface in the sim binds the same 3 samplers, each image is on the GPU once, and a merged
 *    mesh can mix sets per vertex (pbrAtlasMaterial + an `aPbr` attribute) in a single draw call.
 *  - Until a set has loaded, its layer renders flat at the set's average colour/roughness, then fades in
 *    over ~0.7 s. Missing files (404, or Vite's HTML fallback) leave the layer flat and log at debug level.
 *  - Box mapping picks the dominant world-normal axis; the tangent frame per axis is boxFrame() below
 *    (mirrored in GLSL). Tiling is hidden by two decorrelated lookups per map blended by a value-noise
 *    field (offset per noise cell, plus a random rotation for non-directional sets) and a large-scale tint.
 */
export type PbrKey = 'brick' | 'brick2' | 'stucco' | 'concrete' | 'aggregate' | 'pavers' | 'brickPavers' | 'asphalt' | 'granite' | 'rocky' | 'roofGravel' | 'metal' | 'grass';

export interface PbrOptions {
  scale?: number;
  tint?: THREE.ColorRepresentation;
  vertexColors?: boolean;
  normalScale?: number;
  roughness?: number;
  metalness?: number;
  key?: string;
}

export interface PbrAtlasOptions extends Omit<PbrOptions, 'scale' | 'vertexColors'> {
  /** Merged glass: vertices whose aPbr.x is PBR_GLASS_LAYER render as night-lit window glass (needs aFacade). */
  glass?: boolean;
  /** 0..1: how much each set is re-centred on the vertex colour (1 = vertex colour is the average albedo). */
  normalize?: number;
  /** Noise jitter of the box-mapping axis choice; hides the axis seam on smooth terrain. */
  axisJitter?: number;
  /** Multiplies every set's default scale. */
  scaleMul?: number;
}

/** Metres covered by one texture repeat. */
export const PBR_DEFAULT_SCALE: Record<PbrKey, number> = {
  brick: 1.2, brick2: 1.2, stucco: 2.5, concrete: 3, aggregate: 2.5, pavers: 2, brickPavers: 2,
  asphalt: 4, granite: 3, rocky: 4, roofGravel: 3, metal: 2, grass: 3,
};

/**
 * Average sRGB colour of each set (what renders before the set loads). Re-measured from the pixels on load
 * and cached in localStorage, so a second visit starts at the exact average.
 */
export const PBR_AVG: Record<PbrKey, string> = {
  brick: '#8a5040', brick2: '#94654f', stucco: '#c4b9a6', concrete: '#9b978f', aggregate: '#a0978a',
  pavers: '#a29a8f', brickPavers: '#965a47', asphalt: '#4b4a48', granite: '#a78d70', rocky: '#7b6b5c',
  roofGravel: '#8c8882', metal: '#8b8d8f', grass: '#4e6932',
};

/** [roughness, metalness, may rotate (non-directional pattern)] used while flat. */
const PBR_FLAT: Record<PbrKey, [number, number, number]> = {
  brick: [0.88, 0, 0], brick2: [0.88, 0, 0], stucco: [0.92, 0, 1], concrete: [0.85, 0, 1], aggregate: [0.9, 0, 1],
  pavers: [0.86, 0, 0], brickPavers: [0.88, 0, 0], asphalt: [0.9, 0, 1], granite: [0.95, 0, 1], rocky: [0.92, 0, 1],
  roofGravel: [0.95, 0, 1], metal: [0.45, 0.9, 0], grass: [0.95, 0, 1],
};

export const PBR_KEYS = Object.keys(PBR_DEFAULT_SCALE) as PbrKey[];
/** Layer index (aPbr.x) that marks a merged vertex as window glass in a pbrAtlasMaterial({ glass: true }). */
export const PBR_GLASS_LAYER = 255;
const MAX_LAYERS = 16;

// ---------------------------------------------------------------------------------------------
// Box mapping frame (mirrored in GLSL below; unit-tested)
// ---------------------------------------------------------------------------------------------

export type BoxAxis = 'x' | 'y' | 'z';
export interface BoxFrame { axis: BoxAxis; t: THREE.Vector3; b: THREE.Vector3; n: THREE.Vector3 }

/**
 * Tangent frame for world-space box mapping by the dominant normal axis. t (texture u), b (texture v) and
 * n (the signed axis) are orthonormal and right-handed (t x b = n), so an OpenGL-convention normal map
 * (green = +v) lights correctly on every face. Walls keep v = world up; the ground keeps u = east, v = north.
 */
export function boxFrame(normal: THREE.Vector3Like): BoxFrame {
  const ax = Math.abs(normal.x), ay = Math.abs(normal.y), az = Math.abs(normal.z);
  const sgn = (v: number) => (v >= 0 ? 1 : -1);
  if (ay >= ax && ay >= az) {
    const s = sgn(normal.y);
    return { axis: 'y', t: new THREE.Vector3(s, 0, 0), b: new THREE.Vector3(0, 0, -1), n: new THREE.Vector3(0, s, 0) };
  }
  if (ax >= az) {
    const s = sgn(normal.x);
    return { axis: 'x', t: new THREE.Vector3(0, 0, -s), b: new THREE.Vector3(0, 1, 0), n: new THREE.Vector3(s, 0, 0) };
  }
  const s = sgn(normal.z);
  return { axis: 'z', t: new THREE.Vector3(s, 0, 0), b: new THREE.Vector3(0, 1, 0), n: new THREE.Vector3(0, 0, s) };
}

/** Texture coordinates (in repeats) of a world point on a surface with this normal. */
export function boxUv(p: THREE.Vector3Like, normal: THREE.Vector3Like, scale: number): [number, number] {
  const f = boxFrame(normal);
  return [(p.x * f.t.x + p.y * f.t.y + p.z * f.t.z) / scale, (p.x * f.b.x + p.y * f.b.y + p.z * f.b.z) / scale];
}

// ---------------------------------------------------------------------------------------------
// Shared uniforms and layer registry
// ---------------------------------------------------------------------------------------------

function placeholderArray(): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint8Array([128, 128, 255, 255]), 1, 1, 1);
  t.needsUpdate = true;
  return t;
}

const U = {
  uPbrColor: { value: placeholderArray() },
  uPbrNormal: { value: placeholderArray() },
  uPbrArm: { value: placeholderArray() },
  /** per layer: average linear albedo rgb, metres per repeat */
  uPbrA: { value: new Float32Array(MAX_LAYERS * 4).fill(0.5) },
  /** per layer: ready 0..1, flat roughness, flat metalness, may-rotate flag */
  uPbrB: { value: new Float32Array(MAX_LAYERS * 4) },
  /** layer index of the 'metal' set (-1 until registered): its albedo is desaturated in the shader */
  uPbrMetalL: { value: -1 },
};

const layerOf = new Map<PbrKey, number>();
const layerKeys: PbrKey[] = [];
const AVG_CACHE_KEY = 'asu-pbr-avg-v1';

function cachedAverages(): Partial<Record<PbrKey, [number, number, number]>> {
  try {
    if (typeof localStorage === 'undefined') return {};
    return JSON.parse(localStorage.getItem(AVG_CACHE_KEY) ?? '{}') as Partial<Record<PbrKey, [number, number, number]>>;
  } catch { return {}; }
}

const tmpC = new THREE.Color();
function setAvg(layer: number, lin: [number, number, number]): void {
  if (layerKeys[layer] === 'metal') {
    // clean painted / galvanised steel: keep the brightness, drop any rust hue from the measured average
    const l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    lin = [l * 0.97, l, l * 1.04];
  }
  U.uPbrA.value.set(lin, layer * 4);
}
const ready = (layer: number) => U.uPbrB.value[layer * 4];
const setReady = (layer: number, v: number) => { U.uPbrB.value[layer * 4] = v; };

/** Register a set (if new) and return its texture-array layer. Use it to fill an `aPbr` attribute. */
export function pbrLayer(key: PbrKey): number {
  const have = layerOf.get(key);
  if (have !== undefined) return have;
  const idx = layerKeys.length;
  if (idx >= MAX_LAYERS) throw new Error(`pbrLayer: more than ${MAX_LAYERS} texture sets`);
  layerOf.set(key, idx);
  layerKeys.push(key);
  if (key === 'metal') U.uPbrMetalL.value = idx;
  const cached = cachedAverages()[key];
  if (cached) setAvg(idx, cached);
  else { tmpC.set(PBR_AVG[key]); setAvg(idx, [tmpC.r, tmpC.g, tmpC.b]); }
  U.uPbrA.value[idx * 4 + 3] = PBR_DEFAULT_SCALE[key];
  U.uPbrB.value.set(PBR_FLAT[key], idx * 4 + 1);
  return idx;
}

/** Linear-space average colour a set renders with right now (table or measured). */
export function pbrAverage(key: PbrKey, target = new THREE.Color()): THREE.Color {
  const l = pbrLayer(key);
  const a = U.uPbrA.value;
  return target.setRGB(a[l * 4], a[l * 4 + 1], a[l * 4 + 2]);
}

// ---------------------------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------------------------

const PBR_VERT_DECL = /* glsl */ `
varying vec3 vWNrm;
#ifdef ASU_PBR_ATTR
attribute vec4 aPbr;
flat varying vec2 vPbrL;
varying float vPbrMix;
#endif
#ifdef ASU_PBR_GLASS
attribute vec2 aFacade;
varying vec2 vFacade;
flat varying float vLitSeed;
#endif
`;

const PBR_VERT_MAIN = /* glsl */ `
{
  vec3 asuON = objectNormal;
  #ifdef USE_INSTANCING
    asuON = mat3(instanceMatrix) * asuON;
  #endif
  vWNrm = normalize(mat3(modelMatrix) * asuON);
  #ifdef ASU_PBR_ATTR
    vPbrL = aPbr.xy;
    vPbrMix = aPbr.z / 255.0;
  #endif
  #ifdef ASU_PBR_GLASS
    vFacade = aFacade;
    vLitSeed = aPbr.w / 255.0;
  #endif
}
`;

const PBR_FRAG_DECL = /* glsl */ `
#define ASU_PBR_MAX ${MAX_LAYERS}
uniform highp sampler2DArray uPbrColor;
uniform highp sampler2DArray uPbrNormal;
uniform highp sampler2DArray uPbrArm;
uniform vec4 uPbrA[ASU_PBR_MAX]; // average albedo rgb, metres per repeat
uniform vec4 uPbrB[ASU_PBR_MAX]; // ready, flat roughness, flat metalness, may rotate
uniform float uPbrScaleMul;
uniform float uPbrNormalScale;
uniform float uPbrJitter;
uniform float uPbrNorm;
uniform float uPbrRoughOv;
uniform float uPbrMetalOv;
uniform float uPbrLayerU;
uniform float uPbrMetalL;
varying vec3 vWNrm;
#ifdef ASU_PBR_ATTR
flat varying vec2 vPbrL;
varying float vPbrMix;
#endif
#ifdef ASU_PBR_GLASS
uniform vec3 uGlow;
varying vec2 vFacade;
flat varying float vLitSeed;
float asuGlass = 0.0;
float asuPane = 0.0;
float asuMull = 0.0;
#endif
vec3 asuArm = vec3(1.0, 1.0, 0.0);
vec3 asuNt = vec3(0.0, 0.0, 1.0);
vec3 asuTw = vec3(1.0, 0.0, 0.0);
vec3 asuNw = vec3(0.0, 1.0, 0.0);
int asuLA = 0;

mat2 asuRot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

// One decorrelated lookup of all three maps: random offset per noise cell i, random rotation if allowed.
void asuPbrTap(float fl, vec2 uv, vec2 gx, vec2 gy, float i, bool rot, out vec3 c, out vec3 n, out vec3 a) {
  vec2 h = fract(sin(vec2(i * 12.9898 + fl * 4.13, i * 78.233 + fl * 1.71)) * 43758.5453);
  mat2 R = asuRot(rot ? h.x * 6.2831853 : 0.0);
  vec2 q = R * uv + h * 7.0;
  vec2 qx = R * gx, qy = R * gy;
  c = textureGrad(uPbrColor, vec3(q, fl), qx, qy).rgb;
  n = textureGrad(uPbrNormal, vec3(q, fl), qx, qy).xyz * 2.0 - 1.0;
  n.xy = n.xy * R; // back from the rotated frame (row-vector product = transpose)
  a = textureGrad(uPbrArm, vec3(q, fl), qx, qy).rgb;
}

void asuPbrLayer(int L, vec2 uvm, vec2 gxm, vec2 gym, out vec3 c, out vec3 n, out vec3 a) {
  float s = 1.0 / (uPbrA[L].w * uPbrScaleMul);
  vec2 uv = uvm * s, gx = gxm * s, gy = gym * s;
  float ready = uPbrB[L].x;
  vec3 fl3 = uPbrB[L].yzw;
  c = uPbrA[L].rgb; n = vec3(0.0, 0.0, 1.0); a = vec3(1.0, fl3.x, fl3.y);
  if (ready > 0.0) {
    float fl = float(L);
    bool rot = fl3.z > 0.5;
    float t = asuNoise(uv * 0.55 + fl * 7.31) * 7.0;
    float i = floor(t), f = fract(t);
    vec3 cA, nA, aA;
    asuPbrTap(fl, uv, gx, gy, i, rot, cA, nA, aA);
    if (uDetail > 0.5) {
      vec3 cB, nB, aB;
      asuPbrTap(fl, uv, gx, gy, i + 1.0, rot, cB, nB, aB);
      float w = smoothstep(0.2, 0.8, f - 0.1 * dot(cA - cB, vec3(1.0)));
      cA = mix(cA, cB, w); nA = mix(nA, nB, w); aA = mix(aA, aB, w);
    }
    c = mix(c, cA, ready);
    n = normalize(mix(n, nA, ready));
    a = mix(a, aA, ready);
  }
  if (float(L) == uPbrMetalL) {
    // the source photo carries rust and grime: keep half its brightness variation, none of its hue
    float lc = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float la = dot(uPbrA[L].rgb, vec3(0.2126, 0.7152, 0.0722));
    c = vec3(max(la + (lc - la) * 0.5, 0.0)) * vec3(0.97, 1.0, 1.04);
  }
  // re-centre on the vertex/material colour: the set contributes its relative variation
  c = mix(c, c / max(uPbrA[L].rgb, vec3(0.02)), uPbrNorm);
}
`;

const PBR_DIFFUSE = /* glsl */ `
{
  asuNw = normalize(vWNrm);
  vec3 an = abs(asuNw);
  float jit = uPbrJitter > 0.0 ? (asuNoise(vWPos.xz * 0.31) - 0.5) * uPbrJitter : 0.0;
  vec3 B;
  if (an.y + jit >= max(an.x, an.z)) { asuTw = vec3(asuNw.y >= 0.0 ? 1.0 : -1.0, 0.0, 0.0); B = vec3(0.0, 0.0, -1.0); }
  else if (an.x >= an.z) { asuTw = vec3(0.0, 0.0, asuNw.x >= 0.0 ? -1.0 : 1.0); B = vec3(0.0, 1.0, 0.0); }
  else { asuTw = vec3(asuNw.z >= 0.0 ? 1.0 : -1.0, 0.0, 0.0); B = vec3(0.0, 1.0, 0.0); }
  vec3 dpx = dFdx(vWPos), dpy = dFdy(vWPos);
  vec2 uvm = vec2(dot(vWPos, asuTw), dot(vWPos, B));
  vec2 gxm = vec2(dot(dpx, asuTw), dot(dpx, B)), gym = vec2(dot(dpy, asuTw), dot(dpy, B));
#ifdef ASU_PBR_ATTR
  asuLA = int(vPbrL.x + 0.5);
  int LB = int(vPbrL.y + 0.5);
  float m = vPbrMix;
#else
  asuLA = int(uPbrLayerU + 0.5);
  int LB = asuLA;
  float m = 0.0;
#endif
#ifdef ASU_PBR_GLASS
  if (asuLA >= 250) {
    asuGlass = 1.0;
    asuLA = 0;
    // panes cut by aFacade (metres scaled so one cell = 1.6 x 2.2); quantize the seed before hashing
    float seed = floor(vLitSeed * 255.0 + 0.5) / 255.0;
    if (vFacade.x < -9000.0) {
      asuPane = fract(seed * 13.17 + 0.31);
    } else {
      vec2 cell = vec2(vFacade.x / 1.6, vFacade.y / 2.2);
      vec2 f = fract(cell);
      vec2 fw = fwidth(cell) * 1.2;
      vec2 mm = smoothstep(vec2(0.06) - fw, vec2(0.06) + fw, f) * (1.0 - smoothstep(vec2(0.94) - fw, vec2(0.94) + fw, f));
      asuMull = 1.0 - mm.x * mm.y;
      asuPane = asuHash(floor(cell + 1e-3) + seed * 31.7);
    }
    diffuseColor.rgb *= 0.82 + asuPane * 0.36;
    // real campus glazing is neutral grey / faintly blue-grey, never green-teal: keep only 25% of the hue
    float gL = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    diffuseColor.rgb = mix(vec3(gL), diffuseColor.rgb, 0.25) * vec3(0.95, 0.99, 1.07);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.13, 0.14), asuMull);
  } else
#endif
  {
    vec3 c, n, a;
    asuPbrLayer(asuLA, uvm, gxm, gym, c, n, a);
    if (m > 0.002) {
      // ragged, noise-driven transition instead of a linear cross-fade
      float w = m >= 0.998 ? 1.0 : clamp((m - 0.5) * 3.0 + (asuFbm(vWPos.xz * 0.45) - 0.5) * 1.6 + 0.5, 0.0, 1.0);
      if (w > 0.0) {
        vec3 c2, n2, a2;
        asuPbrLayer(LB, uvm, gxm, gym, c2, n2, a2);
        c = mix(c, c2, w); n = normalize(mix(n, n2, w)); a = mix(a, a2, w);
        if (w > 0.5) asuLA = LB;
      }
    }
    asuNt = n; asuArm = a;
    // large-scale tint drift so a whole wall never reads as one stamped texture
    float drift = asuFbm(vWPos.xz * 0.021 + vWPos.y * 0.013) * 0.65 + asuFbm(vWPos.xz * 0.13 + vWPos.y * 0.09) * 0.35;
    c *= 1.0 + (drift - 0.5) * 0.2 * uDetail;
    diffuseColor.rgb *= c;
  }
}
`;

const PBR_ROUGH = /* glsl */ `
#ifdef ASU_PBR_GLASS
if (asuGlass > 0.5) roughnessFactor = mix(mix(0.05, 0.2, asuPane), 0.5, asuMull); else
#endif
roughnessFactor = max(0.08, uPbrRoughOv >= 0.0 ? uPbrRoughOv * asuArm.g / max(uPbrB[asuLA].y, 0.05) : roughnessFactor * asuArm.g);
`;

const PBR_METAL = /* glsl */ `
#ifdef ASU_PBR_GLASS
if (asuGlass > 0.5) metalnessFactor = mix(0.25, 0.6, asuMull); else
#endif
metalnessFactor = uPbrMetalOv >= 0.0 ? uPbrMetalOv : metalnessFactor * asuArm.b;
`;

const PBR_NORMAL = /* glsl */ `
{
  vec3 Tn = normalize(asuTw - asuNw * dot(asuNw, asuTw) + vec3(1e-5));
  vec3 Bn = cross(asuNw, Tn);
  vec3 nt = asuNt;
  nt.xy *= uPbrNormalScale;
  vec3 wn = normalize(Tn * nt.x + Bn * nt.y + asuNw * max(nt.z, 0.05));
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz) * faceDirection;
}
`;

const PBR_LIGHTS = /* glsl */ `
#if defined( RE_IndirectSpecular ) && defined( ASU_PBR_GLASS )
if (asuGlass > 0.5) radiance = mix(vec3(dot(radiance, vec3(0.2126, 0.7152, 0.0722))), radiance, 0.55) * 1.6;
#endif
`;

const PBR_AO = /* glsl */ `
{
  float asuAO = asuArm.r;
  reflectedLight.indirectDiffuse *= asuAO;
  reflectedLight.indirectSpecular *= mix(1.0, asuAO, 0.6);
}
`;

const PBR_EMISSIVE = /* glsl */ `
#ifdef ASU_PBR_GLASS
if (asuGlass > 0.5) {
  float seed = floor(vLitSeed * 255.0 + 0.5) / 255.0;
  float on = step(1.0 - uNight * 0.62, fract(asuPane * 7.31 + seed));
  if (vFacade.x > -9000.0) {
    vec2 fwp = fwidth(vec2(vFacade.x / 1.6, vFacade.y / 2.2));
    on = mix(on, uNight * 0.62 * 0.8, smoothstep(0.25, 0.6, max(fwp.x, fwp.y)));
  }
  float warm = 0.75 + 0.5 * fract(asuPane * 3.7);
  totalEmissiveRadiance += uGlow * on * uNight * 1.6 * warm * (1.0 - asuMull);
}
#endif
`;

type UniformSet = Record<string, { value: unknown }>;

function makeMaterial(opts: PbrOptions, per: UniformSet, defines: Record<string, string>, key: string): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.tint ?? 0xffffff,
    vertexColors: !!opts.vertexColors,
    roughness: 1,
    metalness: 1,
    envMapIntensity: 0.55,
  });
  mat.defines = { ...(mat.defines ?? {}), ...defines };
  patch(mat, {
    key,
    vertexDecl: PBR_VERT_DECL,
    vertexMain: PBR_VERT_MAIN,
    fragmentDecl: PBR_FRAG_DECL,
    diffuse: PBR_DIFFUSE,
    roughness: PBR_ROUGH,
    metalness: PBR_METAL,
    normal: PBR_NORMAL,
    lights: PBR_LIGHTS,
    ao: PBR_AO,
    emissive: PBR_EMISSIVE,
    uniforms: { ...U, ...per },
  });
  return mat;
}

function perMaterialUniforms(opts: PbrOptions, layer: number, scaleMul: number, norm: number, jitter: number): UniformSet {
  return {
    uPbrLayerU: { value: layer },
    uPbrScaleMul: { value: scaleMul },
    uPbrNormalScale: { value: opts.normalScale ?? 1 },
    uPbrJitter: { value: jitter },
    uPbrNorm: { value: norm },
    uPbrRoughOv: { value: opts.roughness ?? -1 },
    uPbrMetalOv: { value: opts.metalness ?? -1 },
    uGlow: { value: new THREE.Color(EXTENDED.WINDOW_GLOW) },
  };
}

export function pbrMaterial(key: PbrKey, opts: PbrOptions = {}): THREE.MeshStandardMaterial {
  const layer = pbrLayer(key);
  const scaleMul = (opts.scale ?? PBR_DEFAULT_SCALE[key]) / PBR_DEFAULT_SCALE[key];
  const mat = makeMaterial(opts, perMaterialUniforms(opts, layer, scaleMul, 0, 0), {}, `asu-pbr${opts.key ? `-${opts.key}` : ''}`);
  mat.name = `pbr:${key}`;
  return mat;
}

/**
 * A material whose texture set is chosen PER VERTEX by a 4-byte `aPbr` attribute
 * (x = layer A from pbrLayer(), y = layer B, z = 0..255 blend A->B, w = 0..255 glass light seed).
 * One draw call can then carry brick, stucco, concrete, metal, roof gravel and (with glass) window glass.
 * Vertex colours are on; with normalize 1 (default) they are the surface's average albedo.
 */
export function pbrAtlasMaterial(opts: PbrAtlasOptions = {}): THREE.MeshStandardMaterial {
  const defines: Record<string, string> = { ASU_PBR_ATTR: '' };
  if (opts.glass) defines.ASU_PBR_GLASS = '';
  const mat = makeMaterial({ ...opts, vertexColors: true }, perMaterialUniforms(opts, 0, opts.scaleMul ?? 1, opts.normalize ?? 1, opts.axisJitter ?? 0), defines,
    `asu-pbr-atlas${opts.glass ? '-glass' : ''}${opts.key ? `-${opts.key}` : ''}`);
  mat.name = 'pbr:atlas';
  return mat;
}

// ---------------------------------------------------------------------------------------------
// Streaming
// ---------------------------------------------------------------------------------------------

type MapKind = 'color' | 'normal' | 'arm';
const MAPS: MapKind[] = ['color', 'normal', 'arm'];

interface ArraySet { cap: number; size: Record<MapKind, number>; tex: Record<MapKind, THREE.DataArrayTexture>; filled: Set<number>; pending: Set<MapKind>; done: boolean }
let bound: ArraySet | null = null;
let streaming: Promise<void> | null = null;

function isCoarseDevice(): boolean {
  try { return typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches; } catch { return false; }
}

function makeArrays(cap: number): ArraySet {
  // colour carries most of the perceived detail; normals and arm read fine at half size
  const size: Record<MapKind, number> = { color: isCoarseDevice() ? 512 : 1024, normal: 512, arm: 512 };
  const tex = {} as Record<MapKind, THREE.DataArrayTexture>;
  for (const m of MAPS) {
    const s = size[m];
    const t = new THREE.DataArrayTexture(new Uint8Array(s * s * 4 * cap), s, s, cap);
    t.format = THREE.RGBAFormat;
    t.type = THREE.UnsignedByteType;
    t.colorSpace = m === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.name = `pbr-${m}`;
    tex[m] = t;
  }
  const set: ArraySet = { cap, size, tex, filled: new Set(), pending: new Set(), done: false };
  for (const m of MAPS) {
    tex[m].onUpdate = () => {
      set.pending.delete(m);
      if (set.done) releaseData(set, m);
    };
  }
  return set;
}

/**
 * Drop the CPU copy of an array once its last layer is on the GPU (up to ~110 MB on desktop).
 * Trade-off: after a WebGL context loss the sets would need streaming again.
 */
function releaseData(set: ArraySet, m: MapKind): void {
  if (set.pending.has(m)) return;
  const img = set.tex[m].image as { data: Uint8Array | null };
  img.data = null;
  set.tex[m].onUpdate = null;
}

const SRGB_LUT = (() => {
  const a = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; a[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  return a;
})();

/** Fetch one image and return its RGBA bytes at size x size, rows bottom-up (so +v = image up). */
async function loadPixels(url: string, size: number): Promise<Uint8ClampedArray | null> {
  try {
    const res = await fetch(url);
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || (type && !type.startsWith('image/'))) {
      console.debug(`[textures] ${url}: not available (${res.status}${type ? `, ${type}` : ''}); staying flat`);
      return null;
    }
    const blob = await res.blob();
    let bmp: ImageBitmap;
    try {
      bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
    } catch {
      bmp = await createImageBitmap(blob); // older Safari: no resize options; drawImage scales below
    }
    const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(size, size)
      : Object.assign(document.createElement('canvas'), { width: size, height: size });
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) { bmp.close(); return null; }
    ctx.translate(0, size);
    ctx.scale(1, -1);
    ctx.drawImage(bmp, 0, 0, size, size);
    bmp.close();
    return ctx.getImageData(0, 0, size, size).data;
  } catch (e) {
    console.debug(`[textures] ${url}: failed to load (${(e as Error)?.message ?? e}); staying flat`);
    return null;
  }
}

function measureAverage(px: Uint8ClampedArray): [number, number, number] {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < px.length; i += 4 * 37) { r += SRGB_LUT[px[i]]; g += SRGB_LUT[px[i + 1]]; b += SRGB_LUT[px[i + 2]]; n++; }
  return [r / n, g / n, b / n];
}

function fadeIn(layer: number): void {
  if (typeof requestAnimationFrame === 'undefined' || typeof performance === 'undefined') { setReady(layer, 1); return; }
  const t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / 700);
    setReady(layer, k * k * (3 - 2 * k));
    if (k < 1) requestAnimationFrame(step);
  };
  step();
}

const yieldTask = () => new Promise<void>((r) => setTimeout(r, 0));

async function loadLayer(set: ArraySet, layer: number, base: string): Promise<boolean> {
  const key = layerKeys[layer];
  const pix = await Promise.all(MAPS.map((m) => loadPixels(`${base}assets/textures/${key}/${m}.webp`, set.size[m])));
  if (!pix[0]) return false; // without a colour map the set stays flat
  const fallback: Record<MapKind, [number, number, number, number]> = {
    color: [0, 0, 0, 255], normal: [128, 128, 255, 255],
    arm: [255, Math.round(PBR_FLAT[key][0] * 255), Math.round(PBR_FLAT[key][1] * 255), 255],
  };
  MAPS.forEach((m, i) => {
    const s = set.size[m];
    const dst = set.tex[m].image.data as Uint8Array;
    const off = layer * s * s * 4;
    const src = pix[i];
    if (src) dst.set(src, off);
    else { const f = fallback[m]; for (let j = 0; j < s * s * 4; j += 4) dst.set(f, off + j); }
    set.tex[m].addLayerUpdate(layer);
    set.pending.add(m);
    set.tex[m].needsUpdate = true;
  });
  const avg = measureAverage(pix[0]);
  const prev = cachedAverages();
  prev[key] = avg;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(AVG_CACHE_KEY, JSON.stringify(prev)); } catch { /* private mode */ }
  console.debug(`[textures] ${key} loaded; average sRGB #${tmpC.setRGB(avg[0], avg[1], avg[2]).getHexString()}`);
  setAvg(layer, avg);
  set.filled.add(layer);
  return true;
}

function bind(set: ArraySet): void {
  const old = bound;
  U.uPbrColor.value = set.tex.color;
  U.uPbrNormal.value = set.tex.normal;
  U.uPbrArm.value = set.tex.arm;
  bound = set;
  if (old && old !== set) for (const m of MAPS) old.tex[m].dispose();
}

async function stream(base: string): Promise<void> {
  if (typeof createImageBitmap === 'undefined' || typeof fetch === 'undefined') return;
  const keys = layerKeys.length;
  if (!keys) return;
  const cur = bound;
  if (cur && cur.cap >= keys && layerKeys.every((_, i) => cur.filled.has(i))) return;
  // First run streams progressively into the arrays it binds; a later, larger run (sets requested after
  // streaming began) reloads everything from the HTTP cache into bigger arrays and swaps when complete.
  const progressive = !cur;
  let set: ArraySet | null = null;
  const loaded: number[] = [];
  for (let layer = 0; layer < keys; layer++) {
    if (!progressive && layer < cur!.cap && !cur!.filled.has(layer)) continue; // failed before; stays flat
    set ??= makeArrays(keys); // allocated on demand, so a missing asset folder costs no memory
    if (await loadLayer(set, layer, base)) {
      loaded.push(layer);
      if (progressive) { if (bound !== set) bind(set); fadeIn(layer); }
    }
    await yieldTask();
  }
  if (set) {
    set.done = true;
    for (const m of MAPS) releaseData(set, m);
  }
  if (!progressive && set) {
    const fresh = loaded.filter((l) => ready(l) === 0);
    for (let l = 0; l < keys; l++) if (!loaded.includes(l)) setReady(l, 0);
    bind(set);
    for (const l of fresh) fadeIn(l);
  }
}

/** Begin loading every requested texture set (idempotent; call after the first frame). Resolves when done. */
export function startTextureStreaming(base: string = import.meta.env?.BASE_URL ?? './'): Promise<void> {
  streaming ??= stream(base).catch((e) => { console.debug('[textures] streaming stopped:', e); }).finally(() => { streaming = null; });
  return streaming;
}

/** For tests and the perf overlay: which layers have finished loading (0..1). */
export function pbrStatus(): { key: PbrKey; layer: number; ready: number }[] {
  return layerKeys.map((key, layer) => ({ key, layer, ready: ready(layer) }));
}
