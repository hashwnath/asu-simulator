import * as THREE from 'three';
import { DEFAULT_PRESET, LIGHTING, type LightingPreset, type PresetId } from '../config/styleGuide';
import { nightUniform } from '../engine/materials';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uNight;
varying vec3 vDir;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  vec3 d = normalize(vDir);
  float t = clamp(d.y * 1.6 + 0.08, 0.0, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(t, 0.7));
  float s = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(s, 900.0) * 3.0 + pow(s, 12.0) * 0.28) * (1.0 - uNight * 0.6);
  // a few stars at night
  vec3 q = floor(d * 380.0);
  float star = step(0.9965, hash(q)) * smoothstep(0.05, 0.4, d.y);
  col += vec3(star) * smoothstep(0.3, 1.0, uNight) * 0.9;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

/**
 * Procedural sky dome, sun, hemisphere fill and fog, driven by the 4-preset
 * lighting table in styleGuide.ts.
 */
export class SkyController {
  readonly sky: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.Fog;
  current: PresetId = DEFAULT_PRESET;
  private uniforms = {
    uTop: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uNight: nightUniform,
  };
  private listeners: ((p: LightingPreset) => void)[] = [];
  private sunDir = new THREE.Vector3();

  constructor(scene: THREE.Scene, private renderer: THREE.WebGLRenderer, shadowSize = 2048) {
    const geo = new THREE.SphereGeometry(1, 32, 16);
    const mat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.name = 'sky';
    this.sky.scale.setScalar(8000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.castShadow = shadowSize > 0;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    const cam = this.sun.shadow.camera;
    cam.left = -160; cam.right = 160; cam.top = 160; cam.bottom = -160; cam.near = 10; cam.far = 1400;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun, this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
    scene.add(this.hemi);
    this.fog = new THREE.Fog(0xffffff, 400, 2000);
    scene.fog = this.fog;
    this.apply(DEFAULT_PRESET);
  }

  onChange(fn: (p: LightingPreset) => void): void { this.listeners.push(fn); }

  apply(id: PresetId): void {
    const p = LIGHTING[id];
    this.current = id;
    this.uniforms.uTop.value.set(p.skyTop);
    this.uniforms.uHorizon.value.set(p.skyHorizon);
    this.uniforms.uSunColor.value.set(p.sunColor);
    const el = THREE.MathUtils.degToRad(p.sunElevation), az = THREE.MathUtils.degToRad(p.sunAzimuth);
    // azimuth 0 = north (-Z), 90 = east (+X)
    this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    this.uniforms.uSunDir.value.copy(this.sunDir);
    this.sun.color.set(p.sunColor);
    this.sun.intensity = p.sunIntensity;
    this.hemi.color.set(p.hemiSky);
    this.hemi.groundColor.set(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    this.fog.color.set(p.fog);
    this.fog.near = p.fogNear;
    this.fog.far = p.fogFar;
    nightUniform.value = p.night;
    this.renderer.toneMappingExposure = p.exposure;
    for (const fn of this.listeners) fn(p);
  }

  /** Keep the shadow frustum and sky centred on the focus point (player). */
  follow(focus: THREE.Vector3, camera: THREE.Camera): void {
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 600);
    // Snap to shadow texels to avoid shimmering
    this.sun.target.updateMatrixWorld();
    this.sky.position.copy(camera.position);
  }
}
