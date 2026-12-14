import { pbrStatus, startTextureStreaming } from './engine/textures';
import '@fontsource/inter/300.css';
import './ui/styles.css';
import * as THREE from 'three';
import { DEFAULT_PRESET, PRESET_ORDER, type JerseyColor, type PresetId } from './config/styleGuide';
import { timeUniform } from './engine/materials';
import { AdaptiveQuality, PostFX, warmPostChain, type Quality } from './engine/postfx';
import { SparkyAvatar } from './player/avatar';
import { PlayerController } from './player/controller';
import { Hud } from './ui/hud';
import { Minimap } from './ui/minimap';
import { BuildingLabelUi } from './ui/buildingLabel';
import { Campus, loadCampusData, type TravelTarget } from './world/campus';
import { toLatLon } from './world/projection';
import { SkyController } from './world/sky';
// City life and the "A" Mountain hike are loaded as separate chunks after the first frame (type-only imports here)
import type { CityLife, LifeStats } from './life/mount';
import type { HikeMount } from './life/hikeMount';
import { registerServiceWorker } from './sw/register';

export interface AsuDebug {
  ready: boolean;
  state: () => {
    x: number; y: number; z: number; zone: string; preset: PresetId; speed: string; flying: boolean;
    drawCalls: number; triangles: number; fps: number; quality: string; frameMs: number; renderMs: number; p95Ms: number; dataSources: Record<string, string | undefined>;
  };
  setQuality: (q: Quality) => void;
  teleport: (id: string) => boolean;
  /** put the player at local (x, z) facing `facing` (radians, 0 = +Z), optionally set the camera orbit yaw */
  place: (x: number, z: number, facing?: number, camYaw?: number) => void;
  setPreset: (p: PresetId) => void;
  targets: TravelTarget[];
  frame: () => Promise<void>;
  /** city life, once life.json has loaded after the first frame (null until then) */
  life: () => LifeStats | null;
  setGameDay: (on: boolean) => void;
  lifeReady: () => Promise<void>;
}

declare global {
  interface Window { __asu?: AsuDebug }
}

const params = new URLSearchParams(location.search);

if (params.get('lab')) {
  import('./lab/labScene').then((m) => m.startLab());
} else {
  startSimulator().catch((e) => {
    console.error(e);
    const l = document.getElementById('loading');
    if (l) l.innerHTML = `<div class="t2">Could not load the campus: ${String(e.message ?? e)}</div>`;
  });
}

export function createRenderer(canvas: HTMLCanvasElement, antialias = true): THREE.WebGLRenderer {
  // With post-processing the composer does anti-aliasing (SMAA), so the canvas itself runs without MSAA.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('capture') });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping; // the post chain switches this to NoToneMapping and tone-maps itself
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  return renderer;
}

function fxShadow(q: Quality): number { return q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024; }

async function startSimulator(): Promise<void> {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const isMobile = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  // Desktop anti-aliases in the post chain (SMAA); phones skip post and use MSAA, which is cheap on tile GPUs.
  const renderer = createRenderer(canvas, isMobile);
  renderer.info.autoReset = false; // count every pass of a frame, not just the last one
  const asked = params.get('quality') as Quality | null;
  const startQuality: Quality = asked && ['high', 'medium', 'low'].includes(asked) ? asked : isMobile ? 'low' : 'high';
  // desktop tiers use the post chain: start downloading its chunk now, alongside the campus data
  if (startQuality !== 'low') void warmPostChain();
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 9000);

  const data = await loadCampusData();
  const campus = new Campus(data);
  scene.add(campus.root);
  const sky = new SkyController(scene, renderer, isMobile ? 1024 : 2048);
  const fx = new PostFX(renderer, scene, camera, startQuality);
  sky.setShadowSize(isMobile ? Math.min(1024, fxShadow(startQuality)) : fxShadow(startQuality));
  // Adaptive quality targets 60 fps on desktop and 30 fps on phones; ?quality= pins a tier.
  // phones never raise above 'low' on their own (no post chain download, shadow map capped at 1024)
  const adaptive = new AdaptiveQuality(fx, isMobile ? 33.3 : 16.7, !!asked || params.has('capture'), isMobile ? 'low' : 'high');
  const shadowFor = (q: Quality) => (isMobile ? Math.min(1024, fxShadow(q)) : fxShadow(q));
  const setQuality = (q: Quality) => { fx.setQuality(q); sky.setShadowSize(shadowFor(q)); };

  const avatar = new SparkyAvatar();
  avatar.precompile = (o) => renderer.compileAsync(o, camera, scene);
  scene.add(avatar.root, avatar.shadow);
  // the hike (trail, butte props, hiking pace) streams in after the first frame; until then pace is flat
  let hike: HikeMount | null = null;
  const controller = new PlayerController({ camera, dom: canvas, avatar, heightAt: campus.terrain.getTerrainHeight, collisions: campus.collisions, bounds: campus.bounds,
    paceAt: (x, z, dx, dz) => (hike ? hike.pace(x, z, dx, dz) : 1) });

  const start = campus.targets.find((t) => t.id === 'oldMain')!;
  controller.teleport(start.x, start.z, start.facing);

  const synthetic = Object.values(data.meta.sources).some((s) => String(s).includes('synthetic'));
  const dataNote = synthetic ? 'Preview map: building layout and terrain are an approximate placeholder until real OpenStreetMap and USGS data is baked in.' : (data.meta.osmAttribution ?? null);

  let preset: PresetId = DEFAULT_PRESET;
  let life: CityLife | null = null;
  let wantSound = false;
  let minimap: Minimap | null = null;
  const hud = new Hud(campus.targets, dataNote, {
    onEnter: () => {
      controller.enabled = true;
      life?.startSound();
      wantSound = true;
      document.body.classList.add('live');
      canvas.focus();
    },
    onSpeed: (m) => { if (m === 'fly') controller.setFlying(!controller.flying); else controller.setSpeedMode(m); },
    onPreset: (p) => setPreset(p),
    onTravel: (id) => travel(id),
    onToggleMap: () => minimap?.toggle(),
    onPhoto: () => hud.togglePhoto(),
    onJersey: (c) => { avatar.setJersey(c); syncHud(); },
  });
  minimap = new Minimap(campus);
  const nameLabel = new BuildingLabelUi(campus.signs.labels);
  const syncHud = () => hud.setActive(controller.speedMode, controller.flying, preset, avatar.jersey);
  controller.onChange(syncHud);

  function setPreset(p: PresetId): void { preset = p; sky.apply(p); life?.setPreset(p); syncHud(); }
  function travel(id: string): boolean {
    const t = campus.targets.find((q) => q.id === id);
    if (!t) return false;
    controller.teleport(t.x, t.z, t.facing);
    refreshHud();
    return true;
  }
  syncHud();

  window.addEventListener('keydown', (e) => {
    if (!controller.enabled) return;
    if ((e.target as HTMLElement)?.tagName === 'SELECT') return;
    const n = Number(e.key);
    if (n >= 1 && n <= 4) setPreset(PRESET_ORDER[n - 1]);
    if (e.code === 'KeyM') minimap?.toggle();
    if (e.code === 'KeyG') life?.setGameDay(!life.gameDay);
    if (e.code === 'KeyN') life?.toggleMute();
    if (e.code === 'KeyH') hud.togglePhoto();
    if (e.code === 'KeyJ') {
      const order: JerseyColor[] = ['Maroon', 'Gold', 'White', 'Black'];
      avatar.setJersey(order[(order.indexOf(avatar.jersey) + 1) % order.length]);
      syncHud();
    }
  });
  window.addEventListener('resize', () => fx.resize());

  // WebGL context loss (GPU reset, driver update, too many tabs, a phone backgrounding the page).
  // preventDefault tells the browser we want the context back; the loop pauses and a short note shows.
  // three.js rebuilds its GL state on restore and re-uploads buffers, textures and programs on the next
  // render, so the loop just resumes; if the context never comes back, Reload starts the page fresh.
  let lostNote: HTMLDivElement | null = null;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
    lostNote?.remove();
    lostNote = document.createElement('div');
    lostNote.className = 'gl-lost';
    lostNote.setAttribute('role', 'alert');
    lostNote.dataset.testid = 'gl-lost';
    lostNote.innerHTML = '<div class="card"><div class="t1">Graphics paused</div>'
      + '<div class="t2">The browser reset the 3D view. It should come back on its own in a moment.</div>'
      + '<button type="button" data-action="reload">Reload</button></div>';
    lostNote.querySelector('button')!.addEventListener('click', () => location.reload());
    document.body.appendChild(lostNote);
  }, false);
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    lostNote?.remove();
    lostNote = null;
    fx.resize();
    clock.getDelta(); // don't feed the paused time into the simulation as one long step
    schedule();
  }, false);

  // ---- loop ----
  const clock = new THREE.Clock();
  let fps = 60, hudTimer = 0, t = 0;
  let drawCalls = 0, triangles = 0, frameMs = 16, recentI = 0;
  const recent = new Float32Array(120);
  let frameWaiters: (() => void)[] = [];
  const oldMain = campus.landmarks.find((l) => l.id === 'oldMain')!;
  const focus = new THREE.Vector3();

  let renderMs = 0;
  let viewOverride: { p: THREE.Vector3; l: THREE.Vector3 } | null = null;
  function refreshHud(): void {
    const p = controller.position;
    const ll = toLatLon(p.x, p.z);
    const zone = campus.zoneAt(p.x, p.z);
    hud.update(zone, ll.lat, ll.lon, p.x, p.z, p.y + data.terrain.originElevation, `${fps.toFixed(0)} fps · ${drawCalls} draw calls · ${fx.quality}`);
  }

  // ?step=1 (tests): render only when a frame is asked for, with a fixed 1/30 s step, so the
  // page sits idle between checks and screenshots on a software renderer stay fast and repeatable.
  const stepMode = params.has('step');
  let framePending = false;
  let contextLost = false;
  function schedule(): void { if (!framePending && !contextLost) { framePending = true; requestAnimationFrame(frame); } }
  function frame(): void {
    framePending = false;
    if (contextLost) return; // paused until webglcontextrestored
    const dt = stepMode ? (clock.getDelta(), 1 / 30) : Math.min(0.1, clock.getDelta());
    t += dt;
    timeUniform.value = t;
    if (hud.titleVisible && !controller.enabled) {
      // Title: slow golden-hour orbit over Old Main and Palm Walk
      const a = t * 0.06;
      const cx = oldMain.x - 20, cz = oldMain.z + 60;
      camera.position.set(cx + Math.sin(a) * 140, campus.terrain.getTerrainHeight(cx, cz) + 48, cz + Math.cos(a) * 140);
      camera.lookAt(cx, campus.terrain.getTerrainHeight(cx, cz) + 8, cz);
      controller.update(0); // keep avatar placed
      focus.set(cx, 0, cz);
    } else {
      controller.update(dt);
      focus.copy(controller.position);
    }
    if (viewOverride) {
      // capture-only scripted camera (screenshots of moving city life)
      camera.position.copy(viewOverride.p);
      camera.lookAt(viewOverride.l);
      focus.copy(viewOverride.l);
    }
    sky.follow(focus, camera);
    campus.update(dt, t);
    life?.update(dt, t, focus);
    hike?.update(dt, t, preset, focus);
    renderer.info.reset();
    const q0 = fx.quality;
    const r0 = performance.now();
    fx.render(dt);
    renderMs = renderMs * 0.8 + (performance.now() - r0) * 0.2;
    if (fx.quality !== q0) sky.setShadowSize(shadowFor(fx.quality));
    drawCalls = renderer.info.render.calls;
    triangles = renderer.info.render.triangles;
    frameMs = frameMs * 0.9 + dt * 1000 * 0.1;
    recent[recentI++ % recent.length] = dt * 1000;
    adaptive.sample(dt);
    fps = fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
    hudTimer += dt;
    if (hudTimer > 0.25 || stepMode) { hudTimer = 0; refreshHud(); }
    minimap?.draw(controller.position.x, controller.position.z, controller.heading);
    nameLabel.update(controller.position.x, controller.position.z, dt, controller.enabled);
    const w = frameWaiters; frameWaiters = [];
    w.forEach((f) => f());
    if (!stepMode || frameWaiters.length) schedule();
  }
  // Compile every shader behind the loading screen so the first seconds don't stutter.
  camera.position.set(oldMain.x, 60, oldMain.z + 160);
  camera.lookAt(oldMain.x, 0, oldMain.z);
  await fx.ready; // post chain loaded, so shaders compile once with the final tone mapping
  await renderer.compileAsync(scene, camera);
  // Warm-up: compileAsync builds programs but uploads no geometry; one render with culling off uploads
  // every buffer (and the shadow map) behind the loader, so turning around never hitches.
  const culled: THREE.Object3D[] = [];
  scene.traverse((o) => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } });
  sky.follow(new THREE.Vector3(oldMain.x, 0, oldMain.z), camera);
  fx.render(0);
  culled.forEach((o) => { o.frustumCulled = true; });
  schedule();
  // Heavy PBR textures stream in after the first playable frame (flat colours fade into texture).
  requestAnimationFrame(() => void startTextureStreaming());
  // The "A" Mountain hike streams in after the first playable frame (its own chunk), then city life.
  const hikeReady = (async () => {
    const [{ mountHike }, { BUTTE_TANKS }] = await Promise.all([import('./life/hikeMount'), import('./life/butteProps')]);
    const h = await mountHike({ scene, camera, heightAt: campus.terrain.getTerrainHeight, surfaceAt: campus.terrain.getRenderedHeight, blocked: (x, z, r) => campus.collisions.blocked(x, z, r), bounds: campus.bounds, isMobile,
      butte: data.terrain.detail ? { osm: data.terrain.detail.osm, tanks: data.buildings.filter((b) => BUTTE_TANKS.some((tk) => tk.id === b.id)) } : undefined });
    if (h) await renderer.compileAsync(h.hike.root, camera, scene).catch(() => undefined);
    hike = h;
  })().catch((e) => console.warn('Hike unavailable:', e));
  // City life streams in after the first playable frame so it never delays entry.
  const lifeReady = (params.has('nolife') ? Promise.reject(new Error('turned off by ?nolife')) : Promise.all([import('./life/mount'), hikeReady]).then(async ([m]) => ({ m, d: await m.loadLifeData() }))).then(async ({ m, d }) => {
    const l = new m.CityLife(scene, camera, campus, d, isMobile, preset);
    // compile its shaders before it shows, so vehicles and people appearing never stutter
    await renderer.compileAsync(l.root, camera, scene).catch(() => undefined);
    life = l;
    // A Mountain pace comes from hikeMount (paceAt); city life runs without its own hike copy.
    if (params.get('gameday')) life.setGameDay(true);
    if (wantSound && !params.has('mute')) life.startSound();
    if (params.has('mute')) life.toggleMute();
  }).catch((e) => console.warn('City life unavailable:', e));
  const loading = document.getElementById('loading');
  loading?.classList.add('done');
  setTimeout(() => loading?.remove(), 700);

  window.__asu = {
    ready: true,
    state: () => ({
      x: controller.position.x, y: controller.position.y, z: controller.position.z,
      zone: campus.zoneAt(controller.position.x, controller.position.z),
      preset, speed: controller.speedMode, flying: controller.flying,
      drawCalls, triangles, fps, quality: fx.quality, frameMs, renderMs, p95Ms: [...recent.slice(0, Math.min(recentI, 120))].sort((a, b) => a - b)[Math.floor(Math.min(recentI, 120) * 0.95)] ?? 0, dataSources: { ...data.meta.sources },
    }),
    setQuality,
    teleport: travel,
    place: (x: number, z: number, facing = 0, camYaw?: number) => { controller.teleport(x, z, facing); if (camYaw !== undefined) controller.camYaw = camYaw; refreshHud(); },
    setPreset,
    targets: campus.targets,
    frame: () => new Promise((res) => { frameWaiters.push(res); schedule(); }),
    life: () => life?.stats() ?? null,
    setGameDay: (on) => life?.setGameDay(on),
    lifeReady: () => lifeReady,
  };
  if (params.has('capture')) {
    const view = (p: number[] | null, l?: number[]) => { viewOverride = p && l ? { p: new THREE.Vector3(p[0], p[1], p[2]), l: new THREE.Vector3(l[0], l[1], l[2]) } : null; };
    const goto = (x: number, z: number) => { controller.teleport(x, z); };
    (window as unknown as { __asuDebug: unknown }).__asuDebug = { scene, renderer, sky, fx, camera, THREE, view, goto, heightAt: campus.terrain.getTerrainHeight, blocked: (x: number, z: number, r: number) => campus.collisions.blocked(x, z, r), skipLife: (sec: number) => life?.skip(sec), pbrStatus };
  }
  if (params.has('enter')) (document.querySelector('[data-testid="enter"]') as HTMLButtonElement)?.click();
  // offline cache for repeat visits; registered only now so it never slows the first frame
  registerServiceWorker();
}
