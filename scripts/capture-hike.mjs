#!/usr/bin/env node
/**
 * Screenshots of the "A" Mountain hike for visual review, plus draw calls and frame timing.
 *
 *   npx vite build && npx vite preview --port 4173 &
 *   node scripts/capture-hike.mjs [outDir]
 *
 * Uses Playwright's Chromium when installed, otherwise @sparticuz/chromium (software WebGL via
 * SwiftShader: draw calls and triangle counts are exact, FPS is a CPU-rendered lower bound only).
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium as pw } from '@playwright/test';

const out = path.resolve(process.argv[2] ?? 'test-results/hike');
fs.mkdirSync(out, { recursive: true });
const url = process.env.HIKE_URL ?? 'http://localhost:4173/?capture=1&step=1&quality=high';

let executablePath;
let args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
try { executablePath = pw.executablePath(); if (!fs.existsSync(executablePath)) executablePath = undefined; } catch { executablePath = undefined; }
if (!executablePath) {
  const { default: sparticuz } = await import('@sparticuz/chromium');
  executablePath = await sparticuz.executablePath();
  args = sparticuz.args.filter((a) => !a.startsWith('--headless') && a !== '--single-process').concat(['--enable-unsafe-swiftshader']);
}
const browser = await pw.launch({ executablePath, args, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.__asu?.ready === true, undefined, { timeout: 240_000 });
await page.getByTestId('enter').click();
await page.evaluate(() => document.body.classList.add('photo-mode'));
// Ground and rock textures stream in after entry; wait until every layer is in.
const t0 = Date.now();
while (Date.now() - t0 < 300_000) {
  const st = await page.evaluate(() => { window.__asu.frame(); const s = window.__asuDebug?.pbrStatus?.(); return s ? Math.min(...s.map((l) => l.ready)) : 1; });
  if (st >= 1) break;
  await page.waitForTimeout(500);
}
console.log('textures ready after', ((Date.now() - t0) / 1000).toFixed(0), 's');

/** Shots: player placement (pos, facing, camYaw) or a free camera (eye -> look). */
const SHOTS = JSON.parse(fs.readFileSync(new URL('./hike-shots.json', import.meta.url), 'utf8'));
const only = process.env.SHOTS ? process.env.SHOTS.split(',') : null;
const report = [];
for (const s of SHOTS) {
  if (only && !only.includes(s.name)) continue;
  await page.evaluate(async (s) => {
    const a = window.__asu, d = window.__asuDebug;
    a.setPreset(s.preset ?? 'GOLDEN_HOUR');
    a.place(s.player[0], s.player[1], s.facing ?? 0, s.camYaw);
    d.freeCam = s.eye ? { eye: s.eye, look: s.look, fov: s.fov ?? 60 } : null;
    if (!d.wrapped) {
      d.wrapped = true;
      const orig = d.fx.render.bind(d.fx);
      d.fx.render = (dt) => {
        const f = d.freeCam;
        if (f) {
          d.camera.position.set(f.eye[0], f.eye[1], f.eye[2]);
          d.camera.fov = f.fov; d.camera.updateProjectionMatrix();
          d.camera.lookAt(f.look[0], f.look[1], f.look[2]);
        } else if (d.camera.fov !== 60) { d.camera.fov = 60; d.camera.updateProjectionMatrix(); }
        return orig(dt);
      };
    }
  }, s);
  for (let i = 0; i < (s.frames ?? 40); i++) await page.evaluate(() => window.__asu.frame());
  const file = path.join(out, `${s.name}.png`);
  await page.screenshot({ path: file, animations: 'disabled', caret: 'hide', timeout: 120_000 });
  const st = await page.evaluate(() => window.__asu.state());
  report.push({ name: s.name, preset: s.preset ?? 'GOLDEN_HOUR', drawCalls: st.drawCalls, triangles: st.triangles, renderMs: +st.renderMs.toFixed(1), player: [+st.x.toFixed(1), +st.y.toFixed(2), +st.z.toFixed(1)] });
  console.log(JSON.stringify(report[report.length - 1]));
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ report, errors, renderer: 'see README: SwiftShader unless a GPU browser was used' }, null, 1));
if (errors.length) console.log('page errors:', errors.slice(0, 5));
await browser.close();
