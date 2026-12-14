// Seconds per captured frame at each quality tier (software WebGL), to size a render.
import { launch, openSim } from './lib.mjs';
const [W, H] = (process.argv[2] ?? '1920x1080').split('x').map(Number);
const { browser } = await launch();
const { page } = await openSim(browser, { width: W, height: H });
for (const q of (process.argv[3] ?? 'medium,high').split(',')) {
  await page.evaluate((q) => window.__asu.setQuality(q), q);
  for (let i = 0; i < 3; i++) await page.evaluate(() => window.__asu.frame());
  const t1 = Date.now();
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.__asu.frame()); await page.evaluate(() => window.__asuDebug.renderer.domElement.toDataURL('image/jpeg', 0.95).length); }
  console.log(W, H, q, ((Date.now() - t1) / 4000).toFixed(1), 's/frame', JSON.stringify(await page.evaluate(() => [window.__asuDebug.renderer.domElement.width, window.__asu.state().triangles])));
}
await browser.close();
