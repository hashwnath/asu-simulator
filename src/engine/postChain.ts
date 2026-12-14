import * as THREE from 'three';
import {
  BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset,
  ToneMappingEffect, ToneMappingMode, VignetteEffect, BrightnessContrastEffect, HueSaturationEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import type { QualityConfig } from './postfx';

/** Loaded on demand by PostFX (src/engine/postfx.ts) so phones never download it. */
export interface PostChain {
  composer: EffectComposer;
  setQuality(cfg: QualityConfig): void;
}

const SMAA: Record<QualityConfig['smaa'], SMAAPreset> = { high: SMAAPreset.HIGH, medium: SMAAPreset.MEDIUM, low: SMAAPreset.LOW };

export function createPostChain(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): PostChain {
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
  composer.addPass(new RenderPass(scene, camera));
  const size = renderer.getSize(new THREE.Vector2());
  const ao = new N8AOPostPass(scene, camera, size.x, size.y);
  Object.assign(ao.configuration, { aoRadius: 3.2, distanceFalloff: 1.2, intensity: 2.4, gammaCorrection: false, color: new THREE.Color(0x231a14) });
  composer.addPass(ao);
  const bloom = new BloomEffect({ luminanceThreshold: 1.0, luminanceSmoothing: 0.25, intensity: 0.9, mipmapBlur: true, radius: 0.7 });
  const smaa = new SMAAEffect({ preset: SMAAPreset.HIGH });
  const grade = new HueSaturationEffect({ saturation: 0.08 });
  const contrast = new BrightnessContrastEffect({ contrast: 0.05 });
  const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.42 });
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
  composer.addPass(new EffectPass(camera, bloom, grade, contrast, vignette, tone, smaa));
  return {
    composer,
    setQuality(cfg) {
      ao.enabled = cfg.ao;
      if (cfg.ao) {
        ao.setQualityMode(cfg.aoHalf ? 'Medium' : 'High');
        ao.configuration.halfRes = cfg.aoHalf;
      }
      bloom.blendMode.opacity.value = cfg.bloom ? 1 : 0;
      smaa.applyPreset(SMAA[cfg.smaa]);
    },
  };
}
