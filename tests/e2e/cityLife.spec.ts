import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';

/**
 * City life on screen: traffic and buses, A Line light rail, Tempe Streetcar, Orbit shuttles,
 * Palm Walk crowds, delivery robots, scooters, and game day at the stadium, at all four times of day.
 * Saves screenshots to test-results/city-life and gate numbers to test-results/city-life/gates.json.
 */
const OUT = 'test-results/city-life';
const PRESETS = ['NOON', 'GOLDEN_HOUR', 'DUSK', 'NIGHT'] as const;

type V3 = [number, number, number];
interface Inst { x: number; y: number; z: number; yaw: number }

async function frames(page: Page, n: number) {
  for (let i = 0; i < n; i++) await page.evaluate(() => window.__asu!.frame());
}

/** World positions of a named instanced mesh's live instances (yaw from the matrix). */
async function instances(page: Page, name: string): Promise<Inst[]> {
  return page.evaluate((nm) => {
    const d = (window as unknown as { __asuDebug: { scene: import('three').Scene } }).__asuDebug;
    const out: { x: number; y: number; z: number; yaw: number }[] = [];
    d.scene.traverse((o) => {
      const m = o as import('three').InstancedMesh;
      if (!m.isInstancedMesh || m.name !== nm || !m.visible) return;
      const a = m.instanceMatrix.array as Float32Array;
      for (let i = 0; i < m.count; i++) out.push({ x: a[i * 16 + 12], y: a[i * 16 + 13], z: a[i * 16 + 14], yaw: Math.atan2(a[i * 16 + 8], a[i * 16 + 10]) });
    });
    return out;
  }, name);
}

async function view(page: Page, p: V3 | null, l?: V3) {
  await page.evaluate(([pp, ll]) => (window as unknown as { __asuDebug: { view: (p: number[] | null, l?: number[]) => void } }).__asuDebug.view(pp, ll), [p, l] as const);
}
async function goto(page: Page, x: number, z: number) {
  await page.evaluate(([xx, zz]) => (window as unknown as { __asuDebug: { goto: (x: number, z: number) => void } }).__asuDebug.goto(xx, zz), [x, z] as const);
}
async function ground(page: Page, x: number, z: number): Promise<number> {
  return page.evaluate(([xx, zz]) => (window as unknown as { __asuDebug: { heightAt: (x: number, z: number) => number } }).__asuDebug.heightAt(xx, zz), [x, z] as const);
}

/**
 * A three-quarter view of a subject: camera `back` metres away, `up` metres high. Tries several
 * angles around the subject and keeps the first whose camera spot and sight line are clear of buildings.
 */
async function frameSubject(page: Page, s: Inst, back = 22, up = 7, side = 0.6) {
  const pick = await page.evaluate(({ s, back, side }) => {
    const d = (window as unknown as { __asuDebug: { blocked: (x: number, z: number, r: number) => boolean } }).__asuDebug;
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
    const base = Math.atan2(-fx - fz * side, -fz + fx * side); // behind and to one side
    for (const off of [0, -1.1, 1.1, -2.2, 2.2, Math.PI]) {
      for (const k of [1, 0.75, 0.5]) {
        const a = base + off, r = back * k;
        const cx = s.x + Math.sin(a) * r, cz = s.z + Math.cos(a) * r;
        let clear = !d.blocked(cx, cz, 2.5);
        for (let t = 0.1; clear && t < 0.9; t += 0.1) if (d.blocked(cx + (s.x - cx) * t, cz + (s.z - cz) * t, 0.5)) clear = false;
        if (clear) return [cx, cz];
      }
    }
    return [s.x - fx * back, s.z - fz * back];
  }, { s, back, side });
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  const gy = Math.max(await ground(page, pick[0], pick[1]), s.y);
  await view(page, [pick[0], gy + up, pick[1]], [s.x + fx * 4, s.y + 1.5, s.z + fz * 4]);
}

function nearest(list: Inst[], x: number, z: number): Inst | undefined {
  return [...list].sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
}

test('city life is wired in, visible at every time of day, and inside the draw-call budget', async ({ page }) => {
  test.setTimeout(2_400_000);
  mkdirSync(OUT, { recursive: true });
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  await page.goto('./?capture=1&step=1&mute=1');
  await page.waitForFunction(() => window.__asu?.ready === true, undefined, { timeout: 180_000 });
  await page.getByTestId('enter').click();
  await page.evaluate(() => window.__asu!.lifeReady());
  await frames(page, 3);
  expect(await page.evaluate(() => window.__asu!.life()), 'city life should load').not.toBeNull();

  const gates: Record<string, unknown>[] = [];
  const shot = async (name: string, preset: string, extra: Record<string, unknown> = {}) => {
    await frames(page, 2);
    const st = await page.evaluate(() => ({ s: window.__asu!.state(), l: window.__asu!.life() }));
    const file = `${OUT}/${name}-${preset.toLowerCase()}.png`;
    await page.screenshot({ path: file });
    gates.push({ shot: file, preset, drawCalls: st.s.drawCalls, triangles: st.s.triangles, renderMs: st.s.renderMs, life: st.l, ...extra });
    expect(st.s.drawCalls, `${name} at ${preset}: draw calls`).toBeLessThan(150);
  };

  const rail = await page.evaluate(() => {
    // stops come from life.json; fetch it once for the station coordinates
    return fetch('./data/life.json').then((r) => r.json()).then((d: { stops: { mode: string; name: string; x: number; z: number }[] }) => d.stops.filter((s) => s.mode !== 'bus'));
  });
  const lrStops = rail.filter((s) => s.mode === 'light_rail');
  const tramStops = rail.filter((s) => s.mode === 'tram');
  const closest = (list: typeof rail, i: Inst) => Math.min(...list.map((s) => Math.hypot(s.x - i.x, s.z - i.z)));

  for (const preset of PRESETS) {
    await page.evaluate((p) => window.__asu!.setPreset(p as never), preset);

    // 1. Palm Walk: crowds, robots, scooters, from just above head height looking south along the palms
    await view(page, null);
    await page.evaluate(() => window.__asu!.teleport('palmWalk'));
    await frames(page, 6);
    const pw = await page.evaluate(() => { const s = window.__asu!.state(); return [s.x, s.y, s.z]; });
    await view(page, [pw[0] + 9, pw[1] + 7, pw[2] - 14], [pw[0] - 2, pw[1] + 1, pw[2] + 70]);
    await frames(page, 8);
    await shot('palm-walk-crowd', preset);

    // 2. A delivery robot close up (nearest to Palm Walk)
    const robots = await instances(page, 'life:robots');
    const bot = nearest(robots, pw[0], pw[2]);
    if (bot) { await frameSubject(page, bot, 6, 2.2, 0.8); await shot('delivery-robot', preset, { robotsOnScreen: robots.length }); }

    // 3. Traffic and a Valley Metro bus or Orbit shuttle
    await view(page, null);
    await page.evaluate(() => window.__asu!.teleport('memorialUnion'));
    await frames(page, 4);
    let buses = await instances(page, 'traffic-bus');
    if (!buses.length) { await page.evaluate(() => window.__asu!.teleport('fulton')); await frames(page, 4); buses = await instances(page, 'traffic-bus'); }
    const me = await page.evaluate(() => { const s = window.__asu!.state(); return [s.x, s.z]; });
    const bus = nearest(buses, me[0], me[1]);
    if (bus) { await frameSubject(page, bus, 26, 6, 0.7); await shot('bus-and-traffic', preset, { busesInSim: buses.length }); }
    const cars = [...await instances(page, 'traffic-sedan'), ...await instances(page, 'traffic-suv'), ...await instances(page, 'traffic-pickup')];
    const car = nearest(cars, me[0], me[1]);
    if (car) { await frameSubject(page, car, 18, 5, 0.9); await shot('street-traffic', preset, { carsInSim: cars.length }); }

    // 4. Light rail (A Line) and Tempe Streetcar, wherever the timetable has them right now
    // A train is only on campus for part of each headway, so if none is in range right now the city
    // clock moves on a minute at a time (the light stays at this preset) and the positions are read again.
    const railShot = async (kind: 'light-rail' | 'streetcar') => {
      let found: Inst[] = [];
      for (let i = 0; i < 25; i++) {
        const bodies = await instances(page, 'rail:train-bodies');
        found = kind === 'light-rail'
          ? bodies.filter((b) => closest(lrStops, b) < closest(tramStops, b))
          : bodies.filter((b) => closest(tramStops, b) <= closest(lrStops, b));
        if (found.length) break;
        await page.evaluate(() => (window as unknown as { __asuDebug: { skipLife: (s: number) => void } }).__asuDebug.skipLife(60));
        await frames(page, 2);
      }
      expect(found.length, `no ${kind} train on campus at ${preset}`).toBeGreaterThan(0);
      const t = found[Math.floor(found.length / 2)];
      await goto(page, t.x, t.z);
      if (kind === 'light-rail') { await frameSubject(page, t, 40, 12, 0.9); await shot('light-rail', preset, { lightRailSegments: found.length }); }
      else { await frameSubject(page, t, 30, 9, 0.9); await shot('streetcar', preset, { streetcarSegments: found.length }); }
    };
    await railShot('light-rail');
    await railShot('streetcar');
  }

  // 5. Game day at Sun Devil Stadium (golden hour and night)
  await page.evaluate(() => window.__asu!.setGameDay(true));
  for (const preset of ['GOLDEN_HOUR', 'NIGHT'] as const) {
    await page.evaluate((p) => window.__asu!.setPreset(p as never), preset);
    await view(page, null);
    await page.evaluate(() => window.__asu!.teleport('stadium'));
    await frames(page, 10);
    const s = await page.evaluate(() => { const st = window.__asu!.state(); return [st.x, st.y, st.z]; });
    await view(page, [s[0] - 18, s[1] + 9, s[2] + 26], [s[0] + 4, s[1] + 1, s[2] - 30]);
    await frames(page, 8);
    await shot('game-day', preset);
  }
  await page.evaluate(() => window.__asu!.setGameDay(false));

  writeFileSync(`${OUT}/gates.json`, JSON.stringify({ errors, gates }, null, 2));
  expect(errors, 'no console errors').toEqual([]);
});
