import * as THREE from 'three';
import { EXTENDED, MATERIAL } from '../config/styleGuide';

/**
 * Shared materials. Everything that glows at night reads the same `night`
 * uniform, so one lighting-preset change updates the whole campus.
 */
export const nightUniform = { value: 0 };
export const timeUniform = { value: 0 };

function lambert(params: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial(params);
}

/** Matte vertex-colored material used by every merged mesh. */
export const solidMaterial = lambert({ vertexColors: true });

/** Vertex-colored, and additionally self-lit by its own color as night rises (Gold "A", Hayden pavilion, lamp heads). */
export const glowMaterial = lambert({ vertexColors: true });
glowMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uNight = nightUniform;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uNight;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vColor.rgb * uNight * 1.1;');
};
glowMaterial.customProgramCacheKey = () => 'asu-glow';

/** Building windows: dark glass by day, a scattered warm glow from dusk. Needs a per-vertex `aLit` (0..1). */
export const windowMaterial = lambert({ color: new THREE.Color(EXTENDED.GLASS_DARK) });
const windowGlow = new THREE.Color(EXTENDED.WINDOW_GLOW);
windowMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uNight = nightUniform;
  shader.uniforms.uGlow = { value: windowGlow };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aLit;\nvarying float vLit;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = aLit;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform float uNight;\nuniform vec3 uGlow;\nvarying float vLit;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += uGlow * smoothstep(1.0 - uNight * 0.8, 1.0 - uNight * 0.8 + 0.04, vLit) * uNight * 1.2;');
};
windowMaterial.customProgramCacheKey = () => 'asu-window';

/** Flat ground overlays (paths, lawns): pushed toward the camera in depth to avoid z-fighting with terrain. */
export const overlayMaterial = lambert({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });

export const ROUGHNESS = MATERIAL.roughness;
