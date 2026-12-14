import * as THREE from 'three';
import { EXTENDED, PRESET_ORDER, type JerseyColor, type PresetId } from '../config/styleGuide';
import { PostFX } from '../engine/postfx';
import { timeUniform } from '../engine/materials';
import { SparkyAvatar } from '../player/avatar';
import { SkyController } from '../world/sky';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

type StudioAnim = 'idle' | 'walk' | 'run' | 'jump' | 'fly';
const SPEED: Record<StudioAnim, number> = { idle: 0, walk: 1.6, run: 5, jump: 0, fly: 30 };

/**
 * ?lab=1&mode=sparky : Sparky alone on a studio floor, close up, through the
 * same sky, lights and post chain as the campus. For judging the character.
 *
 *   &preset=GOLDEN_HOUR|NOON|DUSK|NIGHT  &anim=idle|walk|run|jump|fly
 *   &yaw=deg (turn him; 0 faces the camera)  &dist=m  &height=m (camera)
 *   &jersey=Gold|Maroon|White|Black  &spin=1 (turntable)
 *   &capture=1 : the clock stops; drive it with window.__lab.step(seconds)
 */
export async function startSparkyStudio(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const capture = q.has('capture');
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, preserveDrawingBuffer: capture });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.getElementById('loading')?.classList.add('done');
  document.body.classList.add('lab');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 9000);
  const sky = new SkyController(scene, renderer, 2048);
  const preset = (q.get('preset') as PresetId) || 'GOLDEN_HOUR';
  sky.apply(PRESET_ORDER.includes(preset) ? preset : 'GOLDEN_HOUR');
  const fx = new PostFX(renderer, scene, camera, 'high');

  const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: EXTENDED.STUDIO_FLOOR, roughness: 0.95 }));
  floor.receiveShadow = true;
  scene.add(floor);

  const avatar = new SparkyAvatar(q.get('model') || undefined);
  const jersey = q.get('jersey') as JerseyColor | null;
  if (jersey) avatar.setJersey(jersey);
  scene.add(avatar.root, avatar.shadow);
  const anim = (q.get('anim') as StudioAnim) || 'idle';
  const yaw = THREE.MathUtils.degToRad(Number(q.get('yaw') ?? 20));
  const dist = Number(q.get('dist') ?? 4.2);
  const camH = Number(q.get('height') ?? 1.35);
  const spin = q.has('spin');
  const rigged = await avatar.ready;
  // &raw=url&clip=name : show any GLB as-is (for vetting a base model)
  let rawMixer: THREE.AnimationMixer | null = null;
  if (q.get('raw')) {
    avatar.root.visible = false;
    const g = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(q.get('raw')!);
    g.scene.traverse((o) => { o.castShadow = true; });
    const s = Number(q.get('scale') ?? 1);
    g.scene.scale.setScalar(s);
    g.scene.rotation.y = THREE.MathUtils.degToRad(Number(q.get('yaw') ?? 20));
    scene.add(g.scene);
    const clip = g.animations.find((a) => a.name === (q.get('clip') || 'Idle'));
    if (clip) { rawMixer = new THREE.AnimationMixer(g.scene); rawMixer.clipAction(clip).play(); }
  }

  let t = 0;
  let jumpAt = 0.25;
  const step = (dt: number) => {
    t += dt;
    timeUniform.value = t;
    rawMixer?.update(dt);
    if (anim === 'jump' && t >= jumpAt) { avatar.jump(); jumpAt = Infinity; }
    avatar.update(dt, SPEED[anim], anim === 'fly' ? 'fly' : anim === 'run' ? 'run' : anim === 'idle' || anim === 'jump' ? 'idle' : 'walk');
    avatar.root.rotation.y = yaw + (spin ? t * 0.6 : 0);
    avatar.shadow.position.set(0, 0.02, 0);
    const lookY = anim === 'fly' ? 1.1 : 0.95;
    camera.position.set(0, camH, dist);
    camera.lookAt(0, lookY, 0);
    sky.follow(avatar.root.position, camera);
    fx.render(dt);
  };
  window.addEventListener('resize', () => fx.resize());
  (window as unknown as { __lab: unknown }).__lab = {
    ready: true,
    rigged,
    step: (seconds: number, fps = 30) => { for (let s = 0; s < seconds; s += 1 / fps) step(1 / fps); },
    info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
  };
  if (capture) { step(1 / 30); return; }
  const clock = new THREE.Clock();
  const loop = () => { step(Math.min(0.1, clock.getDelta())); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
