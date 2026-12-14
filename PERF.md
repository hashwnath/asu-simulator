# Load time, frame rate and free hosting

How ASU Simulator stays fast to open and smooth to walk, how that is measured, and how it is deployed for free on GitHub Pages.

## Targets

| Gate | Target | Why |
|---|---|---|
| Critical path (bytes before the first playable frame) | under 700 KB gzipped desktop, 450 KB phone | Lighthouse's mobile network ("Slow 4G": 150 ms RTT, 1.6 Mbps) moves about 200 KB/s, so 700 KB is about 3.5 s of transfer on a phone and under 1 s on desktop 4G. |
| First playable frame, desktop on 4G, real GPU | 2.5 s | web.dev's "good" Largest Contentful Paint line. There is no standard "first playable frame" metric, so LCP is the closest yardstick. |
| First playable frame, phone on Slow 4G (4x CPU), real GPU | 6 s | Lighthouse mobile throttling; network alone is about 3 s of it. |
| Total download | under 6.5 MB gzipped (spec limit 8 MB) | Leaves headroom for art without crossing the spec limit. |
| Frame rate | 60 fps desktop, 30 fps phone | Spec. Enforced at runtime by `AdaptiveQuality` (src/engine/postfx.ts). |

"First playable frame" is the moment `window.__asu` is published in `src/main.ts`: campus data parsed, campus built, every shader compiled, first frame drawn, input live.

## What makes the first frame fast

- **Nothing heavy is on the critical path.** The first frame needs only the HTML, the entry JS and CSS, one Latin Inter Light font file and the five campus data files (about 590 KB gzipped in total). Every PBR texture streams in after the first frame and fades in (`src/engine/textures.ts`); the Sparky model streams in behind a box-built stand-in (`src/player/avatar.ts`).
- **Campus data downloads alongside the JS.** `index.html` preloads the five data files, so they start on the first round trip instead of after the JS has downloaded and run. On Slow 4G that removes one serial wait of several hundred ms.
- **Phones on low quality never download post-processing.** The effect chain (SSAO, bloom, SMAA, grading; `postprocessing` and `n8ao`, about 180 KB gzipped) lives in its own chunk (`src/engine/postChain.ts`) that `postfx.ts` loads only when the quality tier uses it. On desktop it is fetched in parallel with the campus data and is ready before shaders compile, so the first frame is drawn with the final tone mapping. That makes the phone critical path 415 KB against 590 KB on desktop.
- **City life, the "A" Mountain hike and the Sparky model loader are their own chunks**, loaded with `import()` after the first frame (`src/main.ts`, `src/player/sparkyLoader.ts`). Only three's core sits in the shared `three` chunk, so GLTFLoader and the meshopt decoder ride with the lazy loader. `scripts/report-size.mjs` counts JS and CSS by walking the static import graph from `index.html`, so chunks reached only by `import()` are not counted; the post chain still counts for desktop, which preloads it. Phone critical path: 432 KB (was 513 KB). Not yet counted by the script: `life.json` and `butte.json`, which `loadCampusData` still awaits before the first frame (about 225 KB gzipped together).
- **Shaders compile behind the loading screen** with `renderer.compileAsync` (uses `KHR_parallel_shader_compile` where available), and one warm-up render with frustum culling off uploads every buffer, so turning around in the first seconds doesn't hitch.
- **Assets are no bigger than the runtime uses** (`scripts/optimize-assets.mjs`, checked in CI with `--check`):
  - Normal and ARM maps ship at 512 px, the size `textures.ts` decodes them at. They used to ship at 1024 px and were downsized by the browser after download: about 3 MB of wasted transfer.
  - glTF models use meshopt compression (`EXT_meshopt_compression`, quantized attributes): `robot.glb` 453 KB → 215 KB, about 104 KB over the wire with Pages' gzip. Meshopt decodes much faster than Draco and its decoder is about 8 KB gzipped, versus 63 KB for Draco's.
- **Repeat visits come from a service worker** (`src/sw/`, built into `dist/sw.js` by `vite.config.ts`). GitHub Pages fixes `Cache-Control: max-age=600` on every file and does not allow custom headers, so without it a returning visitor revalidates or re-downloads everything after 10 minutes. The worker caches each file once per content hash, in a cache that survives deploys, so a deploy only re-downloads files that changed. It is registered after the first playable frame, so it never competes with a first visit for bandwidth. Add `?nosw` to a URL to unregister it.

## Why not KTX2 (yet)

KTX2/Basis textures would cut GPU memory 4-8x and skip the CPU decode, but on this site they don't pay for themselves on load time yet:

- The Basis transcoder is about 245 KB gzipped (wasm) plus 57 KB of JS, which is more than a third of the whole critical path today.
- `textures.ts` packs every set into shared `DataArrayTexture`s (one draw call can mix sets); moving to compressed array textures is a change to the material code, not the asset pipeline.
- At 512-1024 px with 13 sets the uncompressed arrays are about 80 MB of GPU memory on desktop and 30 MB on phones, inside the spec's 200 MB phone budget.

If the art grows (2K textures, more sets), switch to KTX2: ETC1S for colour, UASTC + zstd for normal/ARM maps, with `ktx2-encoder` (wasm, no native binaries) in `scripts/optimize-assets.mjs`, and load the transcoder after the first frame.

## Measuring

```bash
npm run build
npm run perf                                   # every profile, median of 3 runs
npm run perf -- --dist ../other-build/dist     # same benchmark on another build, for before/after
npm run perf -- --profiles mobile-slow4g --runs 5
npm run perf -- --gpu                          # on a machine with a GPU: real frame rate, real budgets
npm run perf:gate                              # the CI gate
npm run serve:pages                            # serve dist/ the way GitHub Pages does, on :4180
```

`scripts/measure-load.mjs` serves `dist/` the way GitHub Pages does (gzip on the fly for compressible types, no brotli, `max-age=600`, the same mime types) and drives Chromium with the Chrome DevTools Protocol:

| Profile | Network | CPU | Screen |
|---|---|---|---|
| desktop-4g | 40 ms RTT, 10 Mbps (Lighthouse desktop) | 1x | 1280x720 |
| desktop-slow4g | 150 ms RTT, 1.6 Mbps | 1x | 1280x720 |
| mobile-slow4g | 150 ms RTT, 1.6 Mbps down / 750 Kbps up (Lighthouse mobile) | 4x slower | 412x915, DPR 2.6, touch |

It reports the first playable frame, when the last byte the first frame needed arrived (the network part), critical-path bytes, bytes after 4 s of streaming, the same on a repeat visit, and frame rate while walking.

**GPU vs software rendering.** CI runners and cloud sandboxes have no GPU, so Chrome draws WebGL with SwiftShader on the CPU. There the network part of the first frame is accurate, but shader compilation and drawing take several times longer than on any real GPU, and the frame rate is a floor, not a measurement. The CI budgets (`BUDGET` in the script) are set for software rendering; run with `--gpu` on a real machine to check the 2.5 s and 60/30 fps targets.

## Results

Measured in a cloud sandbox with no GPU (SwiftShader), Chromium 158 headless, `scripts/measure-load.mjs`, the same Pages-like server for both builds. "Before" is the visual-overhaul build (`e3d3227`), "after" is this branch rebased on the real-data build (`143d558`). Ranges are every run taken (2 to 6 per cell), because software rendering swings by a second or more from run to run.

| Profile | Critical path | Network part of first frame | First playable frame (software) |
|---|---|---|---|
| Desktop, 4G | 718 KB → 700 KB | 1.66-1.86 s → 1.45-1.82 s | 3.9-5.2 s → 3.8-5.2 s |
| Desktop, Slow 4G | 718 KB → 700 KB | 5.07-5.63 s → 4.13 s | 5.5-7.0 s → 4.9-5.5 s |
| Phone, Slow 4G, 4x CPU | 718 KB → 524 KB | 8.33-8.47 s → 6.56-7.29 s | 9.0-10.6 s → 7.6-9.0 s |

| Build | Before | After |
|---|---|---|
| Whole site, gzipped as served | 9.39 MB | 5.04 MB |
| Static critical path (build report) | | 591 KB desktop, 415 KB phone |
| Repeat visit, bytes over the network | 0 KB within 10 minutes, everything after | 0 KB, any time (service worker) |

What the numbers say:

- **Phones gain the most:** about 1.5 s less waiting on the network on Slow 4G, because they no longer download the post-processing code and the campus data downloads alongside the JS.
- **Desktop on a fast connection is limited by compiling shaders, not by downloading.** Without a GPU that takes about 3 s on the CPU and hides the download savings; on a real GPU it is a few hundred ms. Run `npm run perf -- --gpu` on a machine with a GPU for the real first-frame time.
- **The measured phone critical path (524 KB) is larger than the static one (415 KB)** because the Sparky model (106 KB) starts loading when the avatar is created and usually arrives before the first frame. It still loads in parallel, so it adds bytes but not a serial wait.
- The frame rate in these runs (0.2-3 fps) is SwiftShader's, not the game's.

CI runs `npm run perf:gate` on every push: critical path (750 KB desktop, 600 KB phone), network part of the first frame (2.5 s desktop 4G, 5.5 s desktop Slow 4G, 9 s phone), repeat visits from cache (under 10 KB), no page errors, and a loose software first-frame limit (10 s desktop, 30 s phone) that only catches large regressions. Byte and network numbers are steady from run to run, so those limits are tight.

## GitHub Pages setup

The workflow is `.github/workflows/deploy.yml`. It runs on every push to `main` (and on demand from the Actions tab): unit tests, asset check, build with size budgets, the load-time gate, then deploys `dist/`.

One-time steps in the repository on github.com:

1. **Visibility.** On a free GitHub account, Pages only publishes from a public repository. Either make the repository public (Settings > General > Danger Zone > Change visibility) or use GitHub Pro, which can publish from a private one. Note that a published Pages site is public either way.
2. **Pages source.** Settings > Pages > Build and deployment > Source: **GitHub Actions**.
3. **Actions permissions.** Settings > Actions > General: allow actions (the workflow uses only GitHub's own `actions/*`).
4. **Merge to `main`**, or run "Deploy to GitHub Pages" from the Actions tab. The site appears at `https://hashwnath.github.io/asu-simulator/`.
5. **Custom domain (optional, later).** Settings > Pages > Custom domain: `asusimulator.com`, plus the DNS records GitHub lists there, then tick "Enforce HTTPS". No code change is needed: every path in `dist/` is relative.

## Vercel (alternative)

`vercel.json` deploys the same build: import the repository on vercel.com (Add New > Project), keep the detected Vite settings, deploy. Vercel's free Hobby plan works with a private repository, serves brotli, and `vercel.json` gives the content-hashed JS, CSS and fonts a one-year immutable cache, which GitHub Pages can't. The service worker works the same on both. Hobby is for non-commercial use.

GitHub Pages limits that apply: 1 GB per site, 100 GB/month soft bandwidth limit, deploys time out after 10 minutes. This site is about 7 MB (5 MB gzipped).

## Sources

- GitHub Pages limits: https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
- Pages publishing source: https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site
- No custom headers on Pages: https://github.com/orgs/community/discussions/54257
- Pages mime types come from mime-db: https://github.com/jshttp/mime-db
- Lighthouse throttling presets: https://github.com/GoogleChrome/lighthouse/blob/main/docs/throttling.md
- Core Web Vitals thresholds: https://web.dev/articles/vitals
- three.js `compileAsync` / `initTexture`: https://threejs.org/docs/pages/WebGLRenderer.html
- Meshopt vs Draco: https://gltf-transform.dev/modules/extensions/classes/EXTMeshoptCompression
- Texture formats for the web (KTX2 ETC1S vs UASTC): https://www.donmccurdy.com/2024/02/11/web-texture-formats/
- Service worker caching strategies: https://developer.chrome.com/docs/workbox/caching-strategies-overview
