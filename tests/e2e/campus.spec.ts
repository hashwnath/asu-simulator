import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

const SHOTS = 'test-results/screenshots';
const HEROES = ['oldMain', 'palmWalk', 'hayden', 'memorialUnion', 'gammage', 'stadium', 'fulton', 'biodesign'];
const SHOT_NAMES: Record<string, string> = { oldMain: 'old-main', palmWalk: 'palm-walk', hayden: 'hayden', gammage: 'gammage', stadium: 'stadium', memorialUnion: 'memorial-union', fulton: 'fulton', biodesign: 'biodesign', aMountain: 'a-mountain' };

async function frames(page: Page, n: number) {
  for (let i = 0; i < n; i++) await page.evaluate(() => window.__asu!.frame());
}

async function canvasIsNotBlank(page: Page) {
  // Read back the WebGL canvas through a 2D canvas and check it has real variety.
  return page.evaluate(() => {
    const src = document.getElementById('scene') as HTMLCanvasElement;
    const c = document.createElement('canvas');
    c.width = 96; c.height = 54;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const colors = new Set<number>();
    let lum = 0;
    for (let i = 0; i < d.length; i += 4) { colors.add((d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3); lum += d[i] + d[i + 1] + d[i + 2]; }
    return { distinctColors: colors.size, meanLum: lum / (d.length / 4) / 3 };
  });
}

test('campus loads, fast-travels to every landmark and switches time of day', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  // software WebGL on WebKit and Firefox in CI draws a frame several times slower than Chromium's
  test.setTimeout(process.env.E2E_BROWSER && process.env.E2E_BROWSER !== 'chromium' ? 900_000 : 720_000);
  await page.goto('./?capture=1&step=1');
  // name what stopped the load (WebGL refused, a shader error) instead of a bare timeout
  await page.waitForFunction(() => window.__asu?.ready === true, undefined, { timeout: 120_000 })
    .catch((e: Error) => { throw new Error(`campus never became ready: ${errors.join(' | ') || 'no console errors'}\n${e.message}`); });
  await expect(page.getByTestId('enter')).toBeVisible();
  await frames(page, 3);
  const title = await canvasIsNotBlank(page);
  expect(title.distinctColors).toBeGreaterThan(40);

  await page.getByTestId('enter').click();
  await frames(page, 3);
  const live = await canvasIsNotBlank(page);
  expect(live.distinctColors, 'canvas should show the campus, not a flat colour').toBeGreaterThan(40);

  // Fast travel to each hero landmark through the HUD select (start from the
  // butte so the first hop to Old Main is a real move)
  await page.getByTestId('fast-travel').selectOption('aMountain');
  await frames(page, 3);
  const seen = new Set<string>();
  const perLandmark: Record<string, number> = {};
  for (const id of HEROES) {
    const before = await page.getByTestId('coords').textContent();
    await page.getByTestId('fast-travel').selectOption(id);
    await frames(page, 3);
    await expect(page.getByTestId('coords')).not.toHaveText(before ?? '');
    const pos = await page.evaluate((i) => { const s = window.__asu!.state(); const t = window.__asu!.targets.find((q) => q.id === i)!; return Math.hypot(s.x - t.x, s.z - t.z); }, id);
    expect(pos, `player position after travelling to ${id}`).toBeLessThan(3);
    const target = await page.evaluate((i) => window.__asu!.targets.find((t) => t.id === i)!.name, id);
    const zone = (await page.getByTestId('zone').textContent())!.trim();
    expect(zone, `zone label after travelling to ${target}`).toBe(target);
    seen.add(zone);
    if (SHOT_NAMES[id]) await saveShot(page, SHOT_NAMES[id]);
    const dc = await page.evaluate(() => window.__asu!.state().drawCalls);
    perLandmark[id] = dc;
    expect(dc, `draw calls at ${target} (all passes: shadow, scene, AO, post)`).toBeLessThan(150);
  }
  expect(seen.size).toBe(8);

  await page.getByTestId('fast-travel').selectOption('aMountain');
  await frames(page, 3);
  await expect(page.getByTestId('zone')).toContainText('Mountain');
  await saveShot(page, 'a-mountain');

  // Noon -> Night through the keyboard shortcuts
  await page.keyboard.press('1');
  await frames(page, 2);
  expect(await page.evaluate(() => window.__asu!.state().preset)).toBe('NOON');
  await page.keyboard.press('4');
  await frames(page, 2);
  expect(await page.evaluate(() => window.__asu!.state().preset)).toBe('NIGHT');
  const night = await canvasIsNotBlank(page);
  expect(night.distinctColors).toBeGreaterThan(10);
  await saveShot(page, 'a-mountain-night');

  // Walk a few steps as Sparky to exercise movement + collision
  await page.keyboard.press('3');
  await page.getByTestId('fast-travel').selectOption('oldMain');
  const start = await page.evaluate(() => window.__asu!.state());
  await page.keyboard.down('w');
  await frames(page, 30);
  await page.keyboard.up('w');
  const moved = await page.evaluate(() => window.__asu!.state());
  expect(Math.hypot(moved.x - start.x, moved.z - start.z)).toBeGreaterThan(0.5);

  // Performance snapshot for the report
  await page.getByTestId('fast-travel').selectOption('palmWalk');
  await frames(page, 60);
  const perf = await page.evaluate(() => window.__asu!.state());
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/perf.json', JSON.stringify({
    note: 'Measured in the test browser; on a software renderer fps is not representative of a real GPU.',
    quality: perf.quality, drawCalls: perf.drawCalls, drawCallsByLandmark: perLandmark, triangles: perf.triangles,
    cpuSubmitMs: perf.renderMs, fps: perf.fps, p95FrameMs: perf.p95Ms, dataSources: perf.dataSources,
  }, null, 2));
  expect(perf.dataSources.osm, 'map must be real OpenStreetMap data').not.toMatch(/synthetic/);
  expect(perf.dataSources.terrain, 'terrain must be real USGS data').not.toMatch(/synthetic/);
  expect(perf.drawCalls).toBeLessThan(150);

  expect(errors, errors.join('\n')).toEqual([]);
});

test('lab mode renders plants, presets and a landmark turntable', async ({ page }) => {
  // Software WebGL on CI runners is slow for the emulated phones and WebKit: allow the time, keep every check.
  test.setTimeout(process.env.E2E_BROWSER && process.env.E2E_BROWSER !== 'chromium' ? 900_000 : 420_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./?lab=1&capture=1');
  await page.waitForFunction(() => (window as any).__lab?.ready === true);
  await page.waitForTimeout(1500);
  await saveShot(page, 'lab-plants');
  await page.getByRole('button', { name: '4 presets' }).click();
  await page.waitForTimeout(1000);
  await saveShot(page, 'lab-presets');
  await page.getByTestId('lab-landmark').selectOption('gammage');
  await page.waitForTimeout(1000);
  await saveShot(page, 'lab-turntable-gammage');
  expect(errors, errors.join('\n')).toEqual([]);
});

async function saveShot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  test('loads with touch controls and caps the pixel ratio', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto('./');
    await page.waitForFunction(() => window.__asu?.ready === true, undefined, { timeout: 120_000 });
    await page.getByTestId('enter').tap();
    await expect(page.locator('.touch-controls .stick-zone')).toBeVisible();
    const canvasScale = await page.evaluate(() => {
      const c = document.getElementById('scene') as HTMLCanvasElement;
      return c.width / c.clientWidth;
    });
    expect(canvasScale).toBeLessThanOrEqual(1.5);
    await page.waitForTimeout(900); // let the title card fade out
    await frames(page, 5);
    await saveShot(page, 'phone');
    expect(errors, errors.join('\n')).toEqual([]);
  });
});
