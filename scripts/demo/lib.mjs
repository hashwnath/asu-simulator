// Shared browser launch for the demo capture (Playwright Chromium if installed, else @sparticuz/chromium SwiftShader).
import fs from 'node:fs';
import { chromium as pw } from '@playwright/test';

export async function launch() {
  // GPU=1: a real GPU browser (installed Google Chrome, headed window), much faster than software WebGL
  if (process.env.GPU) {
    try {
      const browser = await pw.launch({ channel: 'chrome', headless: false, args: ['--ignore-gpu-blocklist', '--window-size=1960,1200'] });
      return { browser, via: 'Google Chrome (GPU)' };
    } catch (e) {
      console.warn('Google Chrome not found, trying Playwright Chromium with GPU:', e.message.split('\n')[0]);
      const browser = await pw.launch({ headless: false, args: ['--ignore-gpu-blocklist'] });
      return { browser, via: 'Playwright Chromium (GPU)' };
    }
  }
  let executablePath;
  let args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  try { executablePath = pw.executablePath(); if (!fs.existsSync(executablePath)) executablePath = undefined; } catch { executablePath = undefined; }
  if (process.env.CHROME_PATH) executablePath = process.env.CHROME_PATH;
  let via = 'playwright-chromium';
  if (!executablePath) {
    const { default: sparticuz } = await import('@sparticuz/chromium');
    executablePath = await sparticuz.executablePath();
    args = sparticuz.args.filter((a) => !a.startsWith('--headless') && a !== '--single-process').concat(['--enable-unsafe-swiftshader']);
    via = '@sparticuz/chromium (SwiftShader)';
  }
  const browser = await pw.launch({ executablePath, args, headless: true });
  return { browser, via };
}

const BASE = process.env.SIM_URL ?? 'http://localhost:4173/';
export async function openSim(browser, { width = 1920, height = 1080, url = `${BASE}?capture=1&enter=1&step=1&quality=high&mute=1` } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__asu?.ready === true, undefined, { timeout: 300_000 });
  await page.evaluate(() => document.body.classList.add('photo-mode'));
  const t0 = Date.now();
  while (Date.now() - t0 < 300_000) {
    const st = await page.evaluate(() => { window.__asu.frame(); const s = window.__asuDebug?.pbrStatus?.(); return s ? Math.min(...s.map((l) => l.ready)) : 1; });
    if (st >= 1) break;
    await page.waitForTimeout(500);
  }
  await page.evaluate(() => window.__asu.lifeReady().catch(() => undefined));
  return { page, errors };
}
