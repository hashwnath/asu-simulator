import '@fontsource/inter/300.css';
import './ui/styles.css';
import * as THREE from 'three';
import { DEFAULT_PRESET, PRESET_ORDER, type JerseyColor, type PresetId } from './config/styleGuide';
import { timeUniform } from './engine/materials';
import { SparkyAvatar } from './player/avatar';
import { PlayerController } from './player/controller';
import { Hud } from './ui/hud';
import { Minimap } from './ui/minimap';
import { Campus, loadCampusData, type TravelTarget } from './world/campus';
import { toLatLon } from './world/projection';
import { SkyController } from './world/sky';

export interface AsuDebug {
  ready: boolean;
  state: () => {
    x: number; y: number; z: number; zone: string; preset: PresetId; speed: string; flying: boolean;
    drawCalls: number; triangles: number; fps: number; dataSources: Record<string, string | undefined>;
  };
  teleport: (id: string) => boolean;
  setPreset: (p: PresetId) => void;
  targets: TravelTarget[];
  frame: () => Promise<void>;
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

export function createRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('capture') });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  return renderer;
}

async function startSimulator(): Promise<void> {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const renderer = createRenderer(canvas);
  const isMobile = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 9000);

  const data = await loadCampusData();
  const campus = new Campus(data);
  scene.add(campus.root);
  const sky = new SkyController(scene, renderer, isMobile ? 1024 : 2048);

  const avatar = new SparkyAvatar();
  scene.add(avatar.root, avatar.shadow);
  const controller = new PlayerController({ camera, dom: canvas, avatar, heightAt: campus.terrain.getTerrainHeight, collisions: campus.collisions, bounds: campus.bounds });

  const start = campus.targets.find((t) => t.id === 'oldMain')!;
  controller.teleport(start.x, start.z, start.facing);

  const synthetic = Object.values(data.meta.sources).some((s) => String(s).includes('synthetic'));
  const dataNote = synthetic ? 'Preview map: building layout and terrain are an approximate placeholder until real OpenStreetMap and USGS data is baked in.' : (data.meta.osmAttribution ?? null);

  let preset: PresetId = DEFAULT_PRESET;
  let minimap: Minimap | null = null;
  const hud = new Hud(campus.targets, dataNote, {
    onEnter: () => {
      controller.enabled = true;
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
  const syncHud = () => hud.setActive(controller.speedMode, controller.flying, preset, avatar.jersey);
  controller.onChange(syncHud);

  function setPreset(p: PresetId): void { preset = p; sky.apply(p); syncHud(); }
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
    if (e.code === 'KeyH') hud.togglePhoto();
    if (e.code === 'KeyJ') {
      const order: JerseyColor[] = ['Maroon', 'Gold', 'White', 'Black'];
      avatar.setJersey(order[(order.indexOf(avatar.jersey) + 1) % order.length]);
      syncHud();
    }
  });
  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  // ---- loop ----
  const clock = new THREE.Clock();
  let fps = 60, hudTimer = 0, t = 0;
  let drawCalls = 0, triangles = 0;
  let frameWaiters: (() => void)[] = [];
  const oldMain = campus.landmarks.find((l) => l.id === 'oldMain')!;
  const focus = new THREE.Vector3();

  function refreshHud(): void {
    const p = controller.position;
    const ll = toLatLon(p.x, p.z);
    const zone = campus.zoneAt(p.x, p.z);
    hud.update(zone, ll.lat, ll.lon, p.x, p.z, p.y + data.terrain.originElevation, `${fps.toFixed(0)} fps · ${drawCalls} draw calls`);
  }

  function frame(): void {
    const dt = Math.min(0.1, clock.getDelta());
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
    sky.follow(focus, camera);
    campus.update(dt, t);
    renderer.render(scene, camera);
    drawCalls = renderer.info.render.calls;
    triangles = renderer.info.render.triangles;
    fps = fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05;
    hudTimer += dt;
    if (hudTimer > 0.25) { hudTimer = 0; refreshHud(); }
    minimap?.draw(controller.position.x, controller.position.z, controller.heading);
    const w = frameWaiters; frameWaiters = [];
    w.forEach((f) => f());
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  const loading = document.getElementById('loading');
  loading?.classList.add('done');
  setTimeout(() => loading?.remove(), 700);

  window.__asu = {
    ready: true,
    state: () => ({
      x: controller.position.x, y: controller.position.y, z: controller.position.z,
      zone: campus.zoneAt(controller.position.x, controller.position.z),
      preset, speed: controller.speedMode, flying: controller.flying,
      drawCalls, triangles, fps, dataSources: { ...data.meta.sources },
    }),
    teleport: travel,
    setPreset,
    targets: campus.targets,
    frame: () => new Promise((res) => frameWaiters.push(res)),
  };
  if (params.has('enter')) (document.querySelector('[data-testid="enter"]') as HTMLButtonElement)?.click();
}
