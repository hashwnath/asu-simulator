#!/usr/bin/env node
/**
 * Load-time and frame-rate benchmark for dist/, served the way GitHub Pages serves it.
 *
 *   npm run build && node scripts/measure-load.mjs                 all profiles, prints a table
 *   node scripts/measure-load.mjs --profiles desktop-4g --runs 3   pick profiles / repeat count
 *   node scripts/measure-load.mjs --dist ../other/dist            measure another build (A/B)
 *   node scripts/measure-load.mjs --gate                           fail if a budget below is broken (CI)
 *   node scripts/measure-load.mjs --json out.json                  also write the raw numbers
 *   node scripts/measure-load.mjs --serve --port 4180              just serve dist/ the Pages way
 *
 * Server: a local static server that copies GitHub Pages' behaviour that matters for load time:
 * gzip on the fly for compressible types (no brotli), `Cache-Control: max-age=600`, mime types from
 * the same mime-db mapping. Network and CPU are throttled through the Chrome DevTools Protocol with
 * the Lighthouse presets:
 *   desktop-4g    Lighthouse desktop:  40 ms RTT, 10 Mbps down, 1x CPU, 1280x720
 *   desktop-slow4g                     150 ms RTT, 1.6 Mbps down, 1x CPU, 1280x720
 *   mobile-slow4g Lighthouse mobile: 150 ms RTT, 1.6 Mbps down, 750 Kbps up, 4x CPU, 412x915 touch, DPR 2.6
 *
 * Metrics, per profile (median of --runs):
 *   netMs   when the last byte the first frame needed arrived (the rest of ttfpf is parse, build, compile, render)
 *   ttfpf   time from navigation start to the first playable frame (window.__asu.ready: data parsed,
 *           campus built, shaders compiled, first frame on screen, input live)
 *   critKB  bytes on the wire (after gzip) before that frame: the critical path
 *   repeat  ttfpf on a second visit in the same browser (HTTP cache + service worker)
 *   fps     frames per second over 4 s after Enter, title camera and walking
 *
 * GPU note: in CI and in cloud sandboxes Chrome renders WebGL on SwiftShader (software, on the CPU).
 * There the network part of ttfpf is accurate but the shader-compile and render part is several times
 * slower than on any real GPU, and fps is a floor, not a measurement. The budgets account for that:
 * see BUDGET below, and run with --gpu on a machine with a GPU for real fps.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const GATE = args.includes('--gate');
const GPU = args.includes('--gpu');
const RUNS = Number(opt('runs', GATE ? 2 : 3));
const DIST = resolve(opt('dist', new URL('../dist/', import.meta.url).pathname)) + '/'; // --dist <dir> measures another build
if (!existsSync(join(DIST, 'index.html'))) { console.error('dist/ is missing: run npm run build first'); process.exit(1); }

const PROFILES = {
  'desktop-4g': { rtt: 40, down: 10_000, up: 10_000, cpu: 1, viewport: { width: 1280, height: 720 }, mobile: false },
  'desktop-slow4g': { rtt: 150, down: 1_600, up: 750, cpu: 1, viewport: { width: 1280, height: 720 }, mobile: false },
  'mobile-slow4g': { rtt: 150, down: 1_600, up: 750, cpu: 4, viewport: { width: 412, height: 915 }, mobile: true, dpr: 2.625 },
};

/**
 * Budgets (ms, KB). Reasoning in PERF.md:
 * - critKB: Slow 4G moves ~200 KB/s, so 700 KB of critical path is ~3.5 s of transfer on a phone;
 *   on desktop 4G it is under 1 s.
 * - ttfpf on desktop 4G: 2.5 s is the web.dev "good" LCP line. SwiftShader adds compile/render time
 *   that a GPU doesn't have, so the software-GL budget is looser; --gpu uses the real target.
 */
// Bytes and network time are steady from run to run, so their budgets are tight. Without a GPU the rest of
// the first frame is shader compilation on the CPU, which swings by a second or more between runs, so the
// software first-frame budgets only catch gross regressions; --gpu applies the real targets.
const BUDGET = {
  critKB: { 'desktop-4g': 750, 'desktop-slow4g': 750, 'mobile-slow4g': 600 },
  netMs: { 'desktop-4g': 2500, 'desktop-slow4g': 5500, 'mobile-slow4g': 9000 },
  repeatKB: 10, // a repeat visit should come from the service worker / cache, not the network
  ttfpf: GPU
    ? { 'desktop-4g': 2500, 'desktop-slow4g': 6000, 'mobile-slow4g': 6000 }
    : { 'desktop-4g': 10000, 'desktop-slow4g': 14000, 'mobile-slow4g': 30000 },
};

// mime-db types GitHub Pages uses (subset this site needs); compressible ones get gzip
const MIME = {
  '.html': ['text/html; charset=utf-8', true], '.js': ['text/javascript; charset=utf-8', true], '.mjs': ['text/javascript; charset=utf-8', true],
  '.css': ['text/css; charset=utf-8', true], '.json': ['application/json; charset=utf-8', true], '.svg': ['image/svg+xml', true],
  '.webmanifest': ['application/manifest+json', true], '.wasm': ['application/wasm', true], '.glb': ['model/gltf-binary', true],
  '.bin': ['application/octet-stream', true], '.hdr': ['application/octet-stream', true], '.ktx2': ['image/ktx2', false],
  '.webp': ['image/webp', false], '.png': ['image/png', false], '.jpg': ['image/jpeg', false], '.woff2': ['font/woff2', false], '.woff': ['font/woff', false],
};
const gzCache = new Map();
function serve() {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = normalize(join(DIST, p));
      if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      const [type, compressible] = MIME[extname(file)] ?? ['application/octet-stream', false];
      let body = readFileSync(file);
      const headers = { 'content-type': type, 'cache-control': 'max-age=600', 'access-control-allow-origin': '*' };
      if (compressible && /gzip/.test(req.headers['accept-encoding'] ?? '')) {
        if (!gzCache.has(file)) gzCache.set(file, gzipSync(body, { level: 6 }));
        body = gzCache.get(file); headers['content-encoding'] = 'gzip'; headers.vary = 'Accept-Encoding';
      }
      headers['content-length'] = body.length;
      res.writeHead(200, headers); res.end(body);
    });
    srv.listen(Number(opt('port', 0)), '127.0.0.1', () => resolve(srv));
  });
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN; };

async function launch() {
  const swArgs = ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  let executablePath;
  try { executablePath = chromium.executablePath(); if (!existsSync(executablePath)) executablePath = undefined; } catch { executablePath = undefined; }
  let extra = [];
  if (!executablePath) {
    const { default: sparticuz } = await import('@sparticuz/chromium');
    executablePath = await sparticuz.executablePath();
    extra = sparticuz.args.filter((a) => !a.startsWith('--headless') && a !== '--single-process');
  }
  return chromium.launch({ executablePath, args: GPU ? ['--no-proxy-server', '--enable-gpu', '--ignore-gpu-blocklist'] : [...extra, ...swArgs] });
}

async function runOnce(browser, base, name, prof) {
  const context = await browser.newContext({ viewport: prof.viewport, deviceScaleFactor: prof.dpr ?? 1, isMobile: prof.mobile, hasTouch: prof.mobile, serviceWorkers: 'allow' });
  // one page per visit (same context, so the second visit sees the HTTP cache and service worker the way a
  // returning user does); reusing a page whose WebGL loop is saturating SwiftShader can stall navigation
  const open = async () => {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: prof.rtt, downloadThroughput: (prof.down * 1000) / 8, uploadThroughput: (prof.up * 1000) / 8 });
    if (prof.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: prof.cpu });
    // stamp the moment main.ts publishes window.__asu (first playable frame) without touching app code
    await page.addInitScript(() => {
      let v;
      Object.defineProperty(window, '__asu', { configurable: true, get: () => v, set: (x) => { v = x; window.__asuReadyAt = performance.now(); } });
    });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    return { page, cdp };
  };
  const errors = [];
  const visit = async ({ page, cdp }) => {
    let wire = 0, readyAt = Infinity, crit = 0, requests = 0;
    const onFinish = (e) => { wire += e.encodedDataLength; requests++; };
    cdp.on('Network.loadingFinished', onFinish);
    const t0 = Date.now();
    await page.goto(base, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__asu?.ready === true, undefined, { timeout: 180_000, polling: 50 });
    const [ttfpf, netMs] = await page.evaluate(() => {
      const ready = window.__asuReadyAt ?? performance.now();
      // last byte of anything requested before the first frame: the network share of ttfpf
      const net = performance.getEntriesByType('resource').filter((e) => e.startTime < ready).reduce((m, e) => Math.max(m, e.responseEnd), performance.getEntriesByType('navigation')[0]?.responseEnd ?? 0);
      return [ready, net];
    });
    readyAt = Date.now(); crit = wire;
    // let post-first-frame streaming run briefly so the total is visible
    await page.waitForTimeout(4000);
    cdp.off('Network.loadingFinished', onFinish);
    return { ttfpf: Math.round(ttfpf), netMs: Math.round(netMs), wallMs: readyAt - t0, critKB: Math.round(crit / 1024), totalKB: Math.round(wire / 1024), requests };
  };

  const v1 = await open();
  const first = await visit(v1);
  const page = v1.page;
  // frame rate: press Enter and walk forward for 4 s
  let fps = NaN;
  try {
    await page.getByTestId('enter').click({ timeout: 5000 });
    await page.keyboard.down('KeyW');
    const f0 = await page.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); const tick = () => { n++; if (performance.now() - t < 4000) requestAnimationFrame(tick); else r(n / ((performance.now() - t) / 1000)); }; requestAnimationFrame(tick); }));
    await page.keyboard.up('KeyW');
    fps = Math.round(f0 * 10) / 10;
  } catch { /* no enter button: leave fps blank */ }
  await page.close();
  const repeat = await visit(await open());
  await context.close();
  return { ...first, repeat: repeat.ttfpf, repeatKB: repeat.critKB, fps, errors };
}

const srv = await serve();
const base = `http://127.0.0.1:${srv.address().port}/`;
if (args.includes('--serve')) { console.log(`serving dist/ like GitHub Pages at ${base}`); await new Promise(() => {}); }
const browser = await launch();
const wanted = (opt('profiles', Object.keys(PROFILES).join(','))).split(',');
const results = {};
let failed = false;
try {
  for (const name of wanted) {
    const prof = PROFILES[name];
    if (!prof) throw new Error(`unknown profile ${name}`);
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const r = await runOnce(browser, base, name, prof);
      console.error(`  ${name} run ${i + 1}: first frame ${r.ttfpf} ms (network ${r.netMs} ms), ${r.critKB} KB, repeat ${r.repeat} ms, ${r.fps} fps`);
      runs.push(r);
    }
    const pick = (k) => median(runs.map((r) => r[k]));
    results[name] = { ttfpf: pick('ttfpf'), netMs: pick('netMs'), critKB: pick('critKB'), totalKB: pick('totalKB'), requests: pick('requests'), repeat: pick('repeat'), repeatKB: pick('repeatKB'), fps: pick('fps'), errors: [...new Set(runs.flatMap((r) => r.errors))] };
  }
} finally {
  await browser.close();
  srv.close();
}

console.log(`\nLoad benchmark (${GPU ? 'GPU' : 'software WebGL / SwiftShader'}; median of ${RUNS}; served like GitHub Pages: gzip, max-age=600)`);
console.log('profile          first frame (network part)   critical path   loaded in 4 s   repeat visit       fps');
for (const [n, r] of Object.entries(results)) {
  console.log(`${n.padEnd(16)} ${String(r.ttfpf).padStart(8)} ms (${String(r.netMs).padStart(5)} ms) ${String(r.critKB).padStart(10)} KB ${String(r.totalKB).padStart(10)} KB ${String(r.repeat).padStart(8)} ms ${String(r.repeatKB).padStart(4)} KB ${String(r.fps).padStart(7)}`);
  if (r.errors.length) console.log(`  page errors: ${r.errors.slice(0, 3).join(' | ')}`);
}
if (opt('json')) writeFileSync(opt('json'), JSON.stringify({ gpu: GPU, runs: RUNS, results }, null, 1));

if (GATE) {
  for (const [n, r] of Object.entries(results)) {
    const kb = BUDGET.critKB[n], net = BUDGET.netMs[n];
    if (kb && r.critKB > kb) { console.error(`GATE ${n}: critical path ${r.critKB} KB > ${kb} KB`); failed = true; }
    if (net && r.netMs > net) { console.error(`GATE ${n}: network part of first frame ${r.netMs} ms > ${net} ms`); failed = true; }
    if (r.repeatKB > BUDGET.repeatKB) { console.error(`GATE ${n}: repeat visit downloaded ${r.repeatKB} KB > ${BUDGET.repeatKB} KB`); failed = true; }
    const t = BUDGET.ttfpf[n];
    if (t && r.ttfpf > t) { console.error(`GATE ${n}: first playable frame ${r.ttfpf} ms > ${t} ms`); failed = true; }
    if (r.errors.length) { console.error(`GATE ${n}: page errors`); failed = true; }
  }
  console.log(failed ? '\nload gates: FAILED' : '\nload gates: passed');
  process.exit(failed ? 1 : 0);
}
