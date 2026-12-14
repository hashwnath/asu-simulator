import * as THREE from 'three';
import { LANDMARKS, type LandmarkId } from '../config/landmarks';
import { EXTENDED, PRESET_ORDER, type PresetId } from '../config/styleGuide';
import { timeUniform } from '../engine/materials';
import { SparkyAvatar } from '../player/avatar';
import type { ResolvedLandmark } from '../world/buildings';
import { LANDMARK_BUILDERS, type LandmarkBuild } from '../world/landmarks';
import { fountainSpray, fountainWater } from '../world/landmarks/oldMain';
import { toLocal } from '../world/projection';
import { SkyController } from '../world/sky';
import { paloVerdeGeometry, palmGeometry, saguaroGeometry } from '../world/vegetation';
import { solidMaterial } from '../engine/materials';

type LabMode = 'plants' | 'presets' | 'turntable';

/**
 * ?lab=1 : a flat desert studio for checking assets in isolation.
 *  - plants: palm, palo verde, saguaro, the fountain shader and Sparky
 *  - presets: the same studio under all 4 lighting presets side by side
 *  - turntable: one hero landmark at a time, slowly rotating
 *  - sparky: the player character close up (see sparkyStudio.ts)
 */
export function startLab(): void {
  if (new URLSearchParams(location.search).get('mode') === 'sparky') {
    void import('./sparkyStudio').then((m) => m.startSparkyStudio());
    return;
  }
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.setScissorTest(false);
  document.getElementById('loading')?.classList.add('done');
  document.body.classList.add('lab');

  const scene = new THREE.Scene();
  const sky = new SkyController(scene, renderer, 1024);
  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.3, 9000);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(260, 64).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: EXTENDED.STUDIO_FLOOR }));
  floor.receiveShadow = true;
  scene.add(floor);

  // --- plants + fountain + Sparky ---
  const plants = new THREE.Group();
  const specimens: [THREE.BufferGeometry, number][] = [[palmGeometry(), -14], [paloVerdeGeometry(), -4], [saguaroGeometry(), 6]];
  for (const [g, x] of specimens) {
    const m = new THREE.Mesh(g, solidMaterial);
    m.position.x = x;
    m.castShadow = m.receiveShadow = true;
    plants.add(m);
  }
  const water = fountainWater(4.6);
  water.position.set(18, 0.66, 0);
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(5, 5.3, 0.6, 32, 1, true), new THREE.MeshLambertMaterial({ color: EXTENDED.WHITE_TRIM, side: THREE.DoubleSide }));
  basin.position.set(18, 0.3, 0);
  const spray = fountainSpray();
  spray.position.set(18, 0.6, 0);
  const sparky = new SparkyAvatar();
  sparky.root.position.set(6, 0, 15);
  sparky.root.rotation.y = -0.3;
  plants.add(basin, water, spray, sparky.root);
  scene.add(plants);

  // --- landmark turntable ---
  const turntable = new THREE.Group();
  scene.add(turntable);
  const flat = () => 0;
  let current: LandmarkBuild | null = null;
  let currentId: LandmarkId = 'oldMain';
  const setLandmark = (id: LandmarkId) => {
    if (current) turntable.remove(current.group);
    const def = LANDMARKS.find((l) => l.id === id)!;
    const p = toLocal(def.lat, def.lon);
    const lm: ResolvedLandmark = { ...def, x: p.x, z: p.z, fromOsm: false };
    current = LANDMARK_BUILDERS[id]({ lm, heightAt: flat });
    current.group.position.set(-p.x, 0, -p.z);
    turntable.add(current.group);
    currentId = id;
  };

  // --- UI ---
  const ui = document.createElement('div');
  ui.className = 'hud live lab-ui';
  ui.innerHTML = `
    <section class="panel top-left">
      <div class="t1">ASU Simulator lab</div>
      <div class="t3">Assets in isolation on a flat studio floor</div>
      <div class="pills" data-testid="lab-modes">
        <button data-mode="plants">Plants + fountain</button>
        <button data-mode="presets">4 presets</button>
        <button data-mode="turntable">Landmark turntable</button>
      </div>
      <select data-testid="lab-landmark">${LANDMARKS.map((l) => `<option value="${l.id}">${l.name}</option>`).join('')}</select>
    </section>`;
  document.body.appendChild(ui);
  const labels = document.createElement('div');
  labels.className = 'lab-labels';
  labels.innerHTML = PRESET_ORDER.map((p) => `<span class="t2">${p.replace('_', ' ').toLowerCase()}</span>`).join('');
  document.body.appendChild(labels);

  let mode: LabMode = 'plants';
  const setMode = (m: LabMode) => {
    mode = m;
    plants.visible = m !== 'turntable';
    turntable.visible = m === 'turntable';
    if (m === 'turntable' && !current) setLandmark(currentId);
    labels.style.display = m === 'presets' ? 'grid' : 'none';
    ui.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    if (m !== 'presets') sky.apply('GOLDEN_HOUR');
  };
  ui.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode as LabMode)));
  (ui.querySelector('select') as HTMLSelectElement).addEventListener('change', (e) => { setLandmark((e.target as HTMLSelectElement).value as LandmarkId); setMode('turntable'); });
  const q = new URLSearchParams(location.search);
  setMode((q.get('mode') as LabMode) || 'plants');
  if (q.get('landmark')) { setLandmark(q.get('landmark') as LandmarkId); setMode('turntable'); }

  window.addEventListener('resize', () => renderer.setSize(window.innerWidth, window.innerHeight));

  const clock = new THREE.Clock();
  let t = 0;
  const focus = new THREE.Vector3();
  const loop = () => {
    const dt = Math.min(0.1, clock.getDelta());
    t += dt;
    timeUniform.value = t;
    sparky.update(dt, 0, 'idle');
    current?.update?.(dt, t);
    const W = window.innerWidth, H = window.innerHeight;
    if (mode === 'turntable') {
      turntable.rotation.y = t * 0.15;
      const r = Math.max(70, (LANDMARKS.find((l) => l.id === currentId)?.clearRadius ?? 50) * 2.6);
      camera.position.set(0, r * 0.55, r);
      camera.lookAt(0, 8, 0);
    } else {
      camera.position.set(4 + Math.sin(t * 0.1) * 3, 11, 40);
      camera.lookAt(4, 6, 0);
    }
    sky.follow(focus, camera);
    if (mode === 'presets') {
      renderer.setScissorTest(true);
      const w = Math.floor(W / 2), h = Math.floor(H / 2);
      PRESET_ORDER.forEach((p: PresetId, i) => {
        const x = (i % 2) * w, y = (1 - Math.floor(i / 2)) * h;
        sky.apply(p);
        renderer.setViewport(x, y, w, h);
        renderer.setScissor(x, y, w, h);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
      });
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
    } else {
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  (window as unknown as { __lab: unknown }).__lab = { ready: true, setMode, setLandmark };
}
