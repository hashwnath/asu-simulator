import * as THREE from 'three';
import { EXTENDED, MATERIAL } from '../config/styleGuide';

/**
 * Shared materials. Everything reads a handful of global uniforms, so one
 * lighting-preset change updates the whole campus without recompiling.
 *
 * What each patch buys (all in-shader: no textures to download, no extra draw calls):
 *  - PBR (MeshStandardMaterial) lit by the sun, hemisphere fill and a PMREM
 *    environment baked from the sky, so glass picks up the sky colour.
 *  - World-space value noise breaks up flat vertex colours (stucco, grass,
 *    concrete) at two scales, so large surfaces never read as plastic.
 *  - Facades get floor-slab banding and weathering streaks; roofs get gravel.
 *  - Windows are cut into individual panes with mullions and per-pane night
 *    lighting, instead of one ribbon per floor.
 *  - Fog is height fog with sun in-scattering (warm haze toward the sun at
 *    golden hour) that matches the sky dome.
 */
export const nightUniform = { value: 0 };
export const timeUniform = { value: 0 };
export const sunDirUniform = { value: new THREE.Vector3(0, 1, 0) };
export const sunColorUniform = { value: new THREE.Color(1, 1, 1) };
/** Detail noise strength (0 = off); lowered on the Low quality tier. */
export const detailUniform = { value: 1 };
/**
 * Stadium floodlight pool, a cheap stand-in for real lights (no shadow maps, no light loop): every patched
 * material inside the pool adds its own albedo times the flood colour as emission, so the pitch and stands
 * read as lit by the LED banks while the rest of the campus is untouched.
 *  floodUniform: strength (0 = off; ~1 reads like daylight on the pitch).
 *  floodFrameUniform: pool centre x, z and its local x axis (unit, in xz).
 *  floodSizeUniform: half extents along local x and z, field level y, and how far above it the light reaches.
 */
export const floodUniform = { value: 0 };
export const floodFrameUniform = { value: new THREE.Vector4(0, 0, 1, 0) };
export const floodSizeUniform = { value: new THREE.Vector4(1, 1, 0, 40) };
export const floodColorUniform = { value: new THREE.Color(1, 0.97, 0.93) };

const NOISE_GLSL = /* glsl */ `
varying vec3 vWPos;
uniform float uNight;
uniform float uTime;
uniform float uDetail;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uFlood;
uniform vec4 uFloodFrame;
uniform vec4 uFloodSize;
uniform vec3 uFloodColor;
float asuHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float asuNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(asuHash(i), asuHash(i + vec2(1, 0)), u.x), mix(asuHash(i + vec2(0, 1)), asuHash(i + vec2(1, 1)), u.x), u.y);
}
float asuFbm(vec2 p) { return asuNoise(p) * 0.55 + asuNoise(p * 2.7 + 7.1) * 0.3 + asuNoise(p * 7.3 + 3.7) * 0.15; }
`;

const WPOS_VERT = /* glsl */ `
vec4 asuW = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  asuW = instanceMatrix * asuW;
#endif
asuW = modelMatrix * asuW;
vWPos = asuW.xyz;
`;

/** Height fog with sun in-scattering. Replaces three's fog_fragment. */
const FOG_GLSL = /* glsl */ `
#ifdef USE_FOG
{
  vec3 toFrag = vWPos - cameraPosition;
  float dist = length(toFrag);
  float fogF = smoothstep(fogNear, fogFar, dist);
  // thinner fog with altitude: rooftops and A Mountain read through the haze
  fogF *= mix(0.55, 1.0, exp(-max(vWPos.y, 0.0) / 140.0));
  vec3 vdir = toFrag / max(dist, 1e-3);
  float sunAmt = pow(max(dot(vdir, uSunDir), 0.0), 5.0) * (1.0 - uNight * 0.85);
  vec3 fc = mix(fogColor, uSunColor * 1.1, sunAmt * 0.5);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fc, fogF);
}
#endif
`;

/**
 * Floodlit pool (see floodUniform): a rounded rectangle in the stadium frame with a soft edge, fading out
 * above the stands; surfaces facing up or toward the light banks get the most. Runs after the material's own
 * emissive code, where diffuseColor and the view-space normal are final.
 */
const FLOOD_GLSL = /* glsl */ `
if (uFlood > 0.0) {
  vec2 asuFd = vWPos.xz - uFloodFrame.xy;
  vec2 asuFl = vec2(dot(asuFd, uFloodFrame.zw), dot(asuFd, vec2(-uFloodFrame.w, uFloodFrame.z))) / uFloodSize.xy;
  vec2 asuFq = asuFl * asuFl; asuFq *= asuFq;
  float asuFe = sqrt(sqrt(asuFq.x + asuFq.y));
  float asuFm = 1.0 - smoothstep(0.82, 1.3, asuFe);
  asuFm *= 1.0 - smoothstep(uFloodSize.z + uFloodSize.w * 0.6, uFloodSize.z + uFloodSize.w, vWPos.y);
  if (asuFm > 0.0) {
    vec3 asuFn = inverseTransformDirection(normal, viewMatrix);
    // banks stand high on both sides: tops and field-facing walls are lit, backs only a little
    vec2 asuTo = -normalize(asuFd + 1e-3);
    float asuFace = max(asuFn.y, 0.0) * 0.75 + max(dot(asuFn.xz, asuTo), 0.0) * 0.45 + 0.12;
    totalEmissiveRadiance += diffuseColor.rgb * uFloodColor * (uFlood * asuFm * min(asuFace, 1.0));
  }
}
`;

interface PatchOpts {
  key: string;
  /** GLSL that modifies `diffuseColor.rgb` (after vertex colours are applied). */
  diffuse?: string;
  /** GLSL that adds to `totalEmissiveRadiance`. */
  emissive?: string;
  /** GLSL that modifies `roughnessFactor` (Standard only). */
  roughness?: string;
  /** GLSL that modifies `metalnessFactor` (Standard only). */
  metalness?: string;
  /** GLSL run after normal mapping: may overwrite the view-space `normal` (use `faceDirection` for double-sided). */
  normal?: string;
  /** GLSL run after the indirect light is gathered (`radiance`, `iblIrradiance`): scale per-surface reflections here. */
  lights?: string;
  /** GLSL run after three's AO step: may scale `reflectedLight.indirectDiffuse` / `.indirectSpecular`. */
  ao?: string;
  vertexDecl?: string;
  /** GLSL run right after begin_vertex, before the world position is taken: animate `transformed` here. */
  vertexPre?: string;
  vertexMain?: string;
  fragmentDecl?: string;
  uniforms?: Record<string, { value: unknown }>;
}

export type { PatchOpts };
/** Inject the shared fog, detail noise and uniforms (uNight, uTime, uSunDir...) into any built-in material. */
export function patch(mat: THREE.Material, o: PatchOpts): void {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uNight: nightUniform, uTime: timeUniform, uDetail: detailUniform, uSunDir: sunDirUniform, uSunColor: sunColorUniform,
      uFlood: floodUniform, uFloodFrame: floodFrameUniform, uFloodSize: floodSizeUniform, uFloodColor: floodColorUniform,
      ...(o.uniforms ?? {}),
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\n${o.vertexDecl ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertexPre ?? ''}\n${WPOS_VERT}\n${o.vertexMain ?? ''}`);
    let fs = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE_GLSL}\n${o.fragmentDecl ?? ''}`)
      .replace('#include <fog_fragment>', FOG_GLSL);
    if (o.diffuse) fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${o.diffuse}`);
    if (o.roughness) fs = fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.roughness}`);
    if (o.metalness) fs = fs.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${o.metalness}`);
    if (o.normal) fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.normal}`);
    // every lit material picks up the stadium flood pool after its own emissive term
    fs = fs.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissive ?? ''}\n${FLOOD_GLSL}`);
    if (o.lights) fs = fs.replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${o.lights}`);
    if (o.ao) fs = fs.replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${o.ao}`);
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => o.key;
}

function standard(params: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ roughness: MATERIAL.roughness, metalness: MATERIAL.metalness, envMapIntensity: 0.55, ...params });
}

/** Large-scale mottling + fine grain, in world space. Strength scales with uDetail. */
const DETAIL = /* glsl */ `
{
  float n = asuFbm(vWPos.xz * 0.11) * 0.6 + asuFbm(vWPos.xz * 0.9 + vWPos.y * 0.7) * 0.4;
  diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.16 * uDetail;
}
`;

/** Matte vertex-coloured material used by most merged meshes (terrain, landmarks, plants). */
export const solidMaterial = standard({ vertexColors: true });
patch(solidMaterial, { diffuse: DETAIL, key: 'asu-solid' });

/** Generic campus building walls and roofs: detail + floor-slab banding + streaks + roof gravel. */
export const facadeMaterial = standard({ vertexColors: true });
patch(facadeMaterial, {
  key: 'asu-facade',
  diffuse: /* glsl */ `
  {
    vec3 wn = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
    float roof = step(0.6, abs(wn.y));
    float slab = smoothstep(0.09, 0.0, abs(fract((vWPos.y + 1.0) / 3.8) - 0.05));
    vec2 tang = normalize(vec2(-wn.z, wn.x) + 1e-4);
    float along = dot(vWPos.xz, tang);
    float streak = asuNoise(vec2(along * 1.7, vWPos.y * 0.08));
    float facadeMod = (1.0 - slab * 0.11) * (1.0 + (streak - 0.5) * 0.1 * uDetail);
    float gravel = asuFbm(vWPos.xz * 1.9);
    float roofMod = 0.92 + (gravel - 0.5) * 0.22 * uDetail;
    diffuseColor.rgb *= mix(facadeMod, roofMod, roof);
    float n = asuFbm(vWPos.xz * 0.13 + vWPos.y * 0.05);
    diffuseColor.rgb *= 1.0 + (n - 0.5) * 0.12 * uDetail;
  }`,
});

/** Vertex-coloured, and self-lit by its own colour as night rises (Gold "A", Hayden pavilion, lamp heads). */
export const glowMaterial = standard({ vertexColors: true });
patch(glowMaterial, {
  key: 'asu-glow',
  // above 1.0 so the bloom threshold only catches real light sources
  emissive: 'totalEmissiveRadiance += vColor.rgb * uNight * 1.35 * (0.6 + 0.4 * abs(normal.z));',
});

/**
 * Building glass. Needs per-vertex `aLit` (0..1 seed) and `aFacade` (metres along the wall, metres up).
 * Cut into 1.6 x 2.2 m panes with dark mullions (no discard, so glass boxes stay solid); each pane lights independently at night.
 */
export const windowMaterial = standard({ color: new THREE.Color(EXTENDED.GLASS_DARK), roughness: 0.12, metalness: 0.35, envMapIntensity: 1.25 });
patch(windowMaterial, {
  key: 'asu-window',
  uniforms: { uGlow: { value: new THREE.Color(EXTENDED.WINDOW_GLOW) } },
  vertexDecl: 'attribute float aLit;\nattribute vec2 aFacade;\nvarying float vLit;\nvarying vec2 vFacade;',
  vertexMain: 'vLit = aLit; vFacade = aFacade;',
  fragmentDecl: 'uniform vec3 uGlow;\nvarying float vLit;\nvarying vec2 vFacade;\nfloat vPane = 0.0;\nfloat vMullion = 0.0;',
  diffuse: /* glsl */ `
  {
    // a varying that is constant per quad still drifts by ~1e-6 across it; quantize before hashing
    float seed = floor(vLit * 1024.0 + 0.5) / 1024.0;
    if (vFacade.x < -9000.0) {
      vPane = fract(seed * 13.17 + 0.31); // a single window: no pane cutting
    } else {
      vec2 cell = vec2(vFacade.x / 1.6, vFacade.y / 2.2);
      vec2 f = fract(cell);
      vec2 fw = fwidth(cell) * 1.2;
      vec2 m = smoothstep(vec2(0.07) - fw, vec2(0.07) + fw, f) * (1.0 - smoothstep(vec2(0.93) - fw, vec2(0.93) + fw, f));
      vMullion = 1.0 - m.x * m.y;
      vPane = asuHash(floor(cell + 1e-3) + seed * 31.7);
    }
    diffuseColor.rgb *= 0.85 + vPane * 0.3;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.16, 0.17), vMullion);
  }`,
  roughness: 'roughnessFactor = mix(mix(0.06, 0.22, vPane), 0.55, vMullion);',
  emissive: /* glsl */ `
  {
    float on = step(1.0 - uNight * 0.62, fract(vPane * 7.31 + floor(vLit * 1024.0 + 0.5) / 1024.0));
    // panes smaller than a couple of pixels glitter; fade them to their average brightness
    if (vFacade.x > -9000.0) {
      vec2 fwp = fwidth(vec2(vFacade.x / 1.6, vFacade.y / 2.2));
      on = mix(on, uNight * 0.62 * 0.8, smoothstep(0.25, 0.6, max(fwp.x, fwp.y)));
    }
    float warm = 0.75 + 0.5 * fract(vPane * 3.7);
    totalEmissiveRadiance += uGlow * on * uNight * 1.6 * warm * (1.0 - vMullion);
  }`,
});

/** Flat ground overlays (paths, lawns): pushed toward the camera in depth to avoid z-fighting with terrain. */
export const overlayMaterial = standard({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
patch(overlayMaterial, {
  key: 'asu-overlay',
  fragmentDecl: 'float asuWater = 0.0;',
  roughness: 'roughnessFactor = mix(roughnessFactor, 0.04, asuWater);',
  diffuse: /* glsl */ `
  {
    asuWater = clamp((diffuseColor.b - max(diffuseColor.r, diffuseColor.g)) * 4.0, 0.0, 1.0);
    // water: darker body, slow ripples (the sky reflection comes from the environment map)
    float rip = asuNoise(vWPos.xz * 0.8 + uTime * 0.25) * 0.5 + asuNoise(vWPos.xz * 2.1 - uTime * 0.4) * 0.5;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * (0.45 + rip * 0.25), asuWater);
    // grass gets stronger, larger mottling; paving gets a faint joint grid
    float green = clamp((diffuseColor.g - max(diffuseColor.r, diffuseColor.b)) * 6.0, 0.0, 1.0);
    float n = asuFbm(vWPos.xz * 0.35) * 0.6 + asuNoise(vWPos.xz * 5.0) * 0.4;
    diffuseColor.rgb *= 1.0 + (n - 0.5) * mix(0.12, 0.34, green) * uDetail;
    vec2 j = abs(fract(vWPos.xz / 0.9) - 0.5);
    float joint = smoothstep(0.46, 0.5, max(j.x, j.y)) * (1.0 - green) * (1.0 - asuWater);
    diffuseColor.rgb *= 1.0 - joint * 0.07 * uDetail;
  }`,
});

/** Materials created elsewhere (avatar, lab props) get the same fog so nothing pops out of the haze. */
export function withAsuFog<T extends THREE.Material>(mat: T, key: string): T {
  patch(mat, { key: `asu-fog-${key}` });
  return mat;
}

export const ROUGHNESS = MATERIAL.roughness;
