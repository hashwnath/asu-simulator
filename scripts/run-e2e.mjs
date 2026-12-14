// Runs the Playwright suite. Uses Playwright's own Chromium when it is installed;
// otherwise falls back to the @sparticuz/chromium build (useful in sandboxes where
// `npx playwright install` can't download browsers). WebGL then runs on SwiftShader,
// so FPS numbers from that run are not representative of a real GPU.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chromium as pw } from '@playwright/test';

const env = { ...process.env };
let bundled = '';
try { bundled = pw.executablePath(); } catch { /* not installed */ }
if (!bundled || !existsSync(bundled)) {
  const { default: sparticuz } = await import('@sparticuz/chromium');
  env.E2E_CHROMIUM_PATH = await sparticuz.executablePath();
  env.E2E_CHROMIUM_ARGS = JSON.stringify(sparticuz.args.filter((a) => !a.startsWith('--headless') && a !== '--single-process'));
  console.log(`Playwright browsers not installed, using ${env.E2E_CHROMIUM_PATH} (software WebGL)`);
}
const r = spawnSync('npx', ['playwright', 'test', ...process.argv.slice(2)], { stdio: 'inherit', env });
process.exit(r.status ?? 1);
