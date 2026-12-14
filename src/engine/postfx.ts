import * as THREE from 'three';
import { detailUniform } from './materials';
import type { PostChain } from './postChain';

/**
 * The post chain (pmndrs/postprocessing + N8AO, ~150 KB gzipped) lives in its own chunk, src/engine/postChain.ts.
 * Phones run the 'low' tier, which never uses it, so they never download it. Desktops start fetching it
 * as soon as main.ts calls warmPostChain(), in parallel with the campus data, and main.ts awaits
 * PostFX.ready before compiling shaders, so the first frame is already the final look (no recompile hitch).
 */
let chainModule: Promise<typeof import('./postChain')> | null = null;
export function warmPostChain(): Promise<typeof import('./postChain')> {
  chainModule ??= import('./postChain');
  return chainModule;
}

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
export interface QualityConfig { shadow: number; dpr: number; maxPixels: number; ao: boolean; aoHalf: boolean; bloom: boolean; post: boolean; smaa: 'high' | 'medium' | 'low'; detail: number }
export const QUALITY: Record<Quality, QualityConfig> = {
  high: { shadow: 4096, dpr: 1.5, maxPixels: 3.7e6, ao: true, aoHalf: false, bloom: true, post: true, smaa: 'high', detail: 1 },
  medium: { shadow: 2048, dpr: 1.25, maxPixels: 2.4e6, ao: true, aoHalf: true, bloom: true, post: true, smaa: 'medium', detail: 1 },
  // phones and slow GPUs: no composer at all, the renderer tone-maps and (on phones) uses cheap tile MSAA
  low: { shadow: 1024, dpr: 1.0, maxPixels: 1.4e6, ao: false, aoHalf: true, bloom: false, post: false, smaa: 'low', detail: 0.6 },
};

/**
 * Post-processing chain (pmndrs/postprocessing, effects merged into as few fullscreen passes as possible;
 * built in src/engine/postChain.ts):
 *   RenderPass (HDR, half-float) -> N8AO ambient occlusion -> one EffectPass with
 *   bloom (threshold above 1 so only lit windows, lamps and the Gold "A" glow),
 *   a light grade, vignette, tone mapping (Khronos PBR Neutral), then SMAA last.
 * The renderer itself runs with antialias off and NoToneMapping, as the library recommends.
 * Until the chain's chunk has loaded (or on the 'low' tier) the renderer draws directly and tone-maps itself.
 */
export class PostFX {
  private chain: PostChain | null = null;
  private loading: Promise<void> | null = null;
  quality: Quality = 'high';
  /** Resolves once the tier in use can render its final look (immediately for tiers without post). */
  ready: Promise<void> = Promise.resolve();

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, quality: Quality) {
    this.setQuality(quality);
  }

  /** The composer, once the chain has loaded (null before that and on phones). */
  get composer() { return this.chain?.composer ?? null; }

  private ensureChain(): Promise<void> {
    this.loading ??= warmPostChain().then((m) => {
      this.chain = m.createPostChain(this.renderer, this.scene, this.camera);
      this.setQuality(this.quality);
    }).catch((e) => { console.warn('[postfx] post chain failed to load; rendering without it', e); });
    return this.loading;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const cfg = QUALITY[q];
    if (cfg.post && !this.chain) this.ready = this.ensureChain();
    this.chain?.setQuality(cfg);
    detailUniform.value = cfg.detail;
    // without the composer the renderer tone-maps itself (programs recompile once on switch)
    this.renderer.toneMapping = cfg.post && this.chain ? THREE.NoToneMapping : THREE.NeutralToneMapping;
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    const cfg = QUALITY[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, cfg.dpr, Math.sqrt(cfg.maxPixels / (w * h))));
    this.renderer.setSize(w, h);
    this.chain?.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(dt: number): void {
    if (QUALITY[this.quality].post && this.chain) this.chain.composer.render(dt);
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
  /** `ceiling` is the best tier it may raise to: phones pass 'low' so they never pull in the post chain or a 2048 shadow map. */
  constructor(private fx: PostFX, private budgetMs: number, private locked: boolean, private ceiling: Quality = 'high') {}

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
    } else if (!this.raised && median < this.budgetMs * 0.55 && i > 0 && i - 1 >= QUALITY_ORDER.indexOf(this.ceiling)) {
      this.fx.setQuality(QUALITY_ORDER[i - 1]);
      this.raised = true;
      this.cooldown = 4;
    }
  }
}
