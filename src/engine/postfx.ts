import * as THREE from 'three';
import {
  BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset,
  ToneMappingEffect, ToneMappingMode, VignetteEffect, BrightnessContrastEffect, HueSaturationEffect,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { detailUniform } from './materials';

/**
 * Quality tiers. Chosen from the device at start, overridable with ?quality=high|medium|low,
 * and stepped down automatically when frames run slow (see AdaptiveQuality).
 *
 *            AO (N8AO)        bloom   SMAA     shadow map   DPR cap
 *  high      full res, High   yes     high     4096         1.5  (and at most 3.7 MP drawn)
 *  medium    half res, Medium yes     medium   2048         1.25 (2.4 MP)
 *  low       no post chain at all     -        1024         1.0  (1.4 MP)
 * The pixel cap matters on 4K/5K screens, where a DPR cap alone still draws 10+ MP.
 */
export type Quality = 'high' | 'medium' | 'low';
export const QUALITY_ORDER: Quality[] = ['high', 'medium', 'low'];
export const QUALITY: Record<Quality, { shadow: number; dpr: number; maxPixels: number; ao: boolean; aoHalf: boolean; bloom: boolean; post: boolean; smaa: SMAAPreset; detail: number }> = {
  high: { shadow: 4096, dpr: 1.5, maxPixels: 3.7e6, ao: true, aoHalf: false, bloom: true, post: true, smaa: SMAAPreset.HIGH, detail: 1 },
  medium: { shadow: 2048, dpr: 1.25, maxPixels: 2.4e6, ao: true, aoHalf: true, bloom: true, post: true, smaa: SMAAPreset.MEDIUM, detail: 1 },
  // phones and slow GPUs: no composer at all, the renderer tone-maps and (on phones) uses cheap tile MSAA
  low: { shadow: 1024, dpr: 1.0, maxPixels: 1.4e6, ao: false, aoHalf: true, bloom: false, post: false, smaa: SMAAPreset.LOW, detail: 0.6 },
};

/**
 * Post-processing chain (pmndrs/postprocessing, effects merged into as few
 * fullscreen passes as possible):
 *   RenderPass (HDR, half-float) -> N8AO ambient occlusion -> one EffectPass with
 *   bloom (threshold above 1 so only lit windows, lamps and the Gold "A" glow),
 *   a light grade, vignette, tone mapping (Khronos PBR Neutral), then SMAA last.
 * The renderer itself runs with antialias off and NoToneMapping, as the library recommends.
 */
export class PostFX {
  readonly composer: EffectComposer;
  private ao: N8AOPostPass;
  private bloom: BloomEffect;
  private smaa: SMAAEffect;
  private effects: EffectPass;
  quality: Quality = 'high';

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, quality: Quality) {
    renderer.toneMapping = THREE.NoToneMapping;
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    const size = renderer.getSize(new THREE.Vector2());
    this.ao = new N8AOPostPass(scene, camera, size.x, size.y);
    Object.assign(this.ao.configuration, { aoRadius: 3.2, distanceFalloff: 1.2, intensity: 2.4, gammaCorrection: false, color: new THREE.Color(0x231a14) });
    this.composer.addPass(this.ao);
    this.bloom = new BloomEffect({ luminanceThreshold: 1.0, luminanceSmoothing: 0.25, intensity: 0.9, mipmapBlur: true, radius: 0.7 });
    this.smaa = new SMAAEffect({ preset: SMAAPreset.HIGH });
    const grade = new HueSaturationEffect({ saturation: 0.08 });
    const contrast = new BrightnessContrastEffect({ contrast: 0.05 });
    const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.42 });
    const tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL });
    this.effects = new EffectPass(camera, this.bloom, grade, contrast, vignette, tone, this.smaa);
    this.composer.addPass(this.effects);
    this.setQuality(quality);
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const cfg = QUALITY[q];
    this.ao.enabled = cfg.ao;
    if (cfg.ao) {
      this.ao.setQualityMode(cfg.aoHalf ? 'Medium' : 'High');
      this.ao.configuration.halfRes = cfg.aoHalf;
    }
    this.bloom.blendMode.opacity.value = cfg.bloom ? 1 : 0;
    this.smaa.applyPreset(cfg.smaa);
    detailUniform.value = cfg.detail;
    // without the composer the renderer tone-maps itself (programs recompile once on switch)
    this.renderer.toneMapping = cfg.post ? THREE.NoToneMapping : THREE.NeutralToneMapping;
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    const cfg = QUALITY[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cfg.dpr, Math.sqrt(cfg.maxPixels / (w * h))));
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(dt: number): void {
    if (QUALITY[this.quality].post) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }
}

/**
 * Steps quality down when the median frame time stays above budget, and back up
 * (once) when there is a lot of headroom. Uses a rolling window so one hitch
 * never changes quality.
 */
export class AdaptiveQuality {
  private samples: number[] = [];
  private cooldown = 3;
  private raised = false;
  constructor(private fx: PostFX, private budgetMs: number, private locked: boolean) {}

  sample(dtSeconds: number): void {
    if (this.locked) return;
    this.cooldown -= dtSeconds;
    this.samples.push(dtSeconds * 1000);
    if (this.samples.length < 90) return;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    this.samples = [];
    if (this.cooldown > 0) return;
    const i = QUALITY_ORDER.indexOf(this.fx.quality);
    if (median > this.budgetMs * 1.2 && i < QUALITY_ORDER.length - 1) {
      this.fx.setQuality(QUALITY_ORDER[i + 1]);
      this.cooldown = 4;
    } else if (!this.raised && median < this.budgetMs * 0.55 && i > 0) {
      this.fx.setQuality(QUALITY_ORDER[i - 1]);
      this.raised = true;
      this.cooldown = 4;
    }
  }
}
