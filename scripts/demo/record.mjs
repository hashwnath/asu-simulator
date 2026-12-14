#!/usr/bin/env node
/**
 * Scripted, repeatable demo capture.
 *   npm run build && npx vite preview --port 4173 --strictPort &
 *   node scripts/demo/record.mjs --out demo-out [--preview] [--only fly,palmwalk] [--size 1920x1080]
 * --preview renders the first, middle and last frame of each shot as stills (fast framing check).
 * Full mode writes every frame as JPEG to <out>/frames/<shot>/NNNN.jpg; scripts/demo/edit.sh cuts the video.
 * Software WebGL (SwiftShader) is fine here: every frame is a fixed 1/30 s step, so wall time per frame
 * does not change what ends up on screen.
 */
import fs from 'node:fs';
import path from 'node:path';
import { launch, openSim } from './lib.mjs';
import { SHOTS, FPS } from './shots.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const out = path.resolve(arg('--out', 'demo-out'));
const preview = process.argv.includes('--preview');
const only = arg('--only') ? arg('--only').split(',') : null;
const [W, H] = arg('--size', '1920x1080').split('x').map(Number);
const quality = arg('--quality', 'high');
fs.mkdirSync(out, { recursive: true });

const { browser, via } = await launch();
console.log('browser:', via);
const { page, errors } = await openSim(browser, { width: W, height: H, url: `${process.env.SIM_URL ?? 'http://localhost:4173/'}?capture=1&enter=1&step=1&quality=${quality}&mute=1` });
const ev = (fn, a) => page.evaluate(fn, a);
const grab = async (file) => {
  const d = await ev(() => window.__asuDebug.renderer.domElement.toDataURL('image/jpeg', 0.95));
  fs.writeFileSync(file, Buffer.from(d.split(',')[1], 'base64'));
};
const ease = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;
const held = new Set();
async function release() { for (const k of held) await page.keyboard.up(k); held.clear(); }

const log = [];
for (const s of SHOTS) {
  if (only && !only.includes(s.name)) continue;
  const n = Math.round(s.seconds * FPS);
  const t0 = Date.now();
  await release();
  // reset: on foot, 1x, no camera override, preset, game day
  await ev((s) => {
    const a = window.__asu, d = window.__asuDebug;
    d.view(null);
    d.fov = null;
    a.setPreset(s.preset);
    a.setGameDay(!!s.gameday);
    if (a.state().flying) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF' }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF' }));
    // speed back to 1x
    for (let i = 0; i < 3 && a.state().speed !== '1x'; i++) { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' })); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR' })); }
  }, s);
  // camera fov hook (once): lets dolly shots change lens
  await ev(() => {
    const d = window.__asuDebug;
    if (d.fovWrapped) return;
    d.fovWrapped = true;
    const orig = d.fx.render.bind(d.fx);
    d.fx.render = (dt) => {
      const want = d.fov ?? 60;
      if (d.camera.fov !== want) { d.camera.fov = want; d.camera.updateProjectionMatrix(); }
      return orig(dt);
    };
  });

  let keyPlan = null; // [[code, fromFrame, toFrame]] keys held while recording a player shot
  let perFrame = null; // async (i, t) => void, sets camera/player before the i-th frame
  if (s.kind === 'player') {
    await ev((s) => {
      const a = window.__asu, tg = a.targets.find((q) => q.id === s.target);
      const key = (c) => { window.dispatchEvent(new KeyboardEvent('keydown', { code: c })); window.dispatchEvent(new KeyboardEvent('keyup', { code: c })); };
      if (s.fly) key('KeyF'); // fly first, so the teleport lifts Sparky 20 m above the ground
      a.place(tg.x + s.offset[0], tg.z + s.offset[1], s.facing, s.camYaw);
      if (s.run) key('KeyR');
    }, s);
    keyPlan = s.keys;
  } else if (s.kind === 'orbit') {
    const c = await ev((s) => {
      const a = window.__asu, d = window.__asuDebug, tg = a.targets.find((q) => q.id === s.target);
      let cx = tg.x + Math.sin(tg.facing) * s.ahead, cz = tg.z + Math.cos(tg.facing) * s.ahead;
      if (s.centerOffset) { cx += s.centerOffset[0]; cz += s.centerOffset[1]; }
      a.teleport(s.target);
      return [cx, d.heightAt(cx, cz), cz];
    }, s);
    perFrame = (i, t) => {
      const ang = lerp(s.from, s.to, ease(t)) * Math.PI;
      const eye = [c[0] + Math.sin(ang) * s.radius, c[1] + s.height, c[2] + Math.cos(ang) * s.radius];
      return ev(([e, l]) => window.__asuDebug.view(e, l), [eye, [c[0], c[1] + s.lookUp, c[2]]]);
    };
  } else if (s.kind === 'dolly') {
    await ev((s) => window.__asu.place((s.lookB[0] + s.eyeB[0]) / 2, (s.lookB[2] + s.eyeB[2]) / 2, 0), s);
    perFrame = (i, t) => {
      const k = ease(t);
      const e = s.eyeA.map((v, j) => lerp(v, s.eyeB[j], k)), l = s.lookA.map((v, j) => lerp(v, s.lookB[j], k));
      return ev(([e, l, f]) => { window.__asuDebug.fov = f; window.__asuDebug.view(e, l); }, [e, l, lerp(s.fovA, s.fovB, k)]);
    };
  } else if (s.kind === 'summit') {
    perFrame = (i, t) => ev(([s, y]) => window.__asu.place(s.at[0], s.at[1], s.facing, y), [s, lerp(s.yawFrom, s.yawTo, ease(t))]);
  } else if (s.kind === 'pushout') {
    // Sparky stands still facing `facing`; the camera starts just behind the shoulder and pulls back and up
    await ev((s) => window.__asu.place(s.at[0], s.at[1], s.facing, s.facing), s);
    const gy = await ev((s) => window.__asuDebug.heightAt(s.at[0], s.at[1]), s);
    const dir = [Math.sin(s.facing), Math.cos(s.facing)];
    const look = [s.at[0] + dir[0] * s.lookAhead, gy - s.lookDrop, s.at[1] + dir[1] * s.lookAhead];
    perFrame = (i, t) => {
      const k = ease(t), d = lerp(s.distA, s.distB, k);
      const eye = [s.at[0] - dir[0] * d, gy + lerp(s.upA, s.upB, k), s.at[1] - dir[1] * d];
      return ev(([e, l, f]) => { window.__asuDebug.fov = f; window.__asuDebug.view(e, l); }, [eye, look, lerp(s.fovA, s.fovB, k)]);
    };
  } else if (s.kind === 'rail') {
    const train = await ev(async (s) => {
      const d = window.__asuDebug, a = window.__asu;
      const stops = (await (await fetch('./data/life.json')).json()).stops.filter((q) => q.mode !== 'bus');
      const near = (list, b) => Math.min(...list.map((q) => Math.hypot(q.x - b.x, q.z - b.z)));
      const lr = stops.filter((q) => q.mode === 'light_rail'), tram = stops.filter((q) => q.mode === 'tram');
      const bodies = () => { const outB = []; d.scene.traverse((o) => { if (!o.isInstancedMesh || o.name !== 'rail:train-bodies' || !o.visible) return; const m = o.instanceMatrix.array; for (let i = 0; i < o.count; i++) outB.push({ x: m[i * 16 + 12], y: m[i * 16 + 13], z: m[i * 16 + 14], yaw: Math.atan2(m[i * 16 + 8], m[i * 16 + 10]) }); }); return outB; };
      for (let i = 0; i < 30; i++) {
        const f = bodies().filter((b) => (s.mode === 'light_rail' ? near(lr, b) < near(tram, b) : near(tram, b) <= near(lr, b)));
        if (f.length) return f[Math.floor(f.length / 2)];
        d.skipLife(60); await a.frame(); await a.frame();
      }
      return null;
    }, s);
    if (!train) throw new Error('no train found for ' + s.name);
    // camera ahead of the train and to one side, looking back along the track so it rolls toward us
    const fx = Math.sin(train.yaw), fz = Math.cos(train.yaw);
    const side = [fz, -fx];
    await ev(([x, z]) => window.__asuDebug.goto(x, z), [train.x, train.z]);
    const pick = await ev(([t, fx, fz, side, back]) => {
      const d = window.__asuDebug;
      for (const sd of [1, -1]) for (const k of [1, 0.75, 0.5]) {
        const cx = t.x + fx * back * k + side[0] * 14 * sd, cz = t.z + fz * back * k + side[1] * 14 * sd;
        if (!d.blocked(cx, cz, 2.5)) return [cx, cz];
      }
      return [t.x + fx * back, t.z + fz * back];
    }, [train, fx, fz, side, s.back]);
    const gy = Math.max(await ev(([x, z]) => window.__asuDebug.heightAt(x, z), pick), train.y);
    const eye = [pick[0], gy + s.up, pick[1]], look = [train.x, train.y + 1.5, train.z];
    perFrame = (i, t) => ev(([e, l]) => window.__asuDebug.view(e, l), [[eye[0], eye[1] - 2 * ease(t), eye[2]], look]);
  }

  const dir = path.join(out, preview ? 'preview' : `frames/${s.name}`);
  fs.mkdirSync(dir, { recursive: true });
  // one throwaway frame so the first recorded frame has a settled camera, sky and post chain
  if (perFrame) await perFrame(0, 0);
  await ev(() => window.__asu.frame());
  const pick = preview ? new Set([0, Math.floor(n / 2), n - 1]) : null;
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0;
    if (perFrame) await perFrame(i, t);
    if (keyPlan) {
      for (const [k, a, b] of keyPlan) {
        if (i >= a && i < b && !held.has(k)) { await page.keyboard.down(k); held.add(k); }
        if ((i < a || i >= b) && held.has(k)) { await page.keyboard.up(k); held.delete(k); }
      }
    }
    if (preview && !pick.has(i)) {
      // keep the sim moving without paying for a readback
      await ev(() => window.__asu.frame());
      continue;
    }
    await ev(() => window.__asu.frame());
    await grab(path.join(dir, preview ? `${s.name}-${String(i).padStart(3, '0')}.jpg` : `${String(i).padStart(4, '0')}.jpg`));
  }
  const st = await ev(() => window.__asu.state());
  const rec = { shot: s.name, frames: n, seconds: +((Date.now() - t0) / 1000).toFixed(0), drawCalls: st.drawCalls, zone: st.zone, flying: st.flying, speed: st.speed, player: [+st.x.toFixed(1), +st.y.toFixed(1), +st.z.toFixed(1)] };
  log.push(rec);
  console.log(JSON.stringify(rec));
}
await release();
fs.writeFileSync(path.join(out, preview ? 'preview-report.json' : 'record-report.json'), JSON.stringify({ via, size: [W, H], fps: FPS, shots: log, errors }, null, 1));
if (errors.length) console.log('page errors:', errors.slice(0, 5));
await browser.close();
