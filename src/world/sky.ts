import * as THREE from 'three';
import { DEFAULT_PRESET, LIGHTING, type LightingPreset, type PresetId } from '../config/styleGuide';
import { nightUniform, sunColorUniform, sunDirUniform, timeUniform } from '../engine/materials';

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
uniform float uTime;
varying vec3 vDir;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), u.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n2(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float t = clamp(d.y * 1.6 + 0.08, 0.0, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(t, 0.7));
  float s = max(dot(d, uSunDir), 0.0);
  col += uSunColor * (pow(s, 900.0) * 3.0 + pow(s, 12.0) * 0.28) * (1.0 - uNight * 0.6);
  // Thin desert cirrus/altocumulus on a cloud plane, lit from the sun side and fading at the horizon.
  if (d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.08) * 0.9 + vec2(uTime * 0.004, uTime * 0.0015);
    float c = fbm(uv * vec2(1.0, 2.2)) ;
    float cover = smoothstep(0.52, 0.82, c) * smoothstep(0.0, 0.18, d.y);
    vec3 lit = mix(uHorizon * 1.05, uSunColor, 0.55 + pow(s, 4.0) * 0.45);
    vec3 shade = mix(uTop, uHorizon, 0.6) * 0.82;
    vec3 cloud = mix(shade, lit, smoothstep(0.55, 0.9, c + pow(s, 3.0) * 0.3));
    cloud = mix(cloud, uTop * 0.6, uNight * 0.85);
    col = mix(col, cloud, cover * 0.85);
  }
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
    uTime: timeUniform,
  };
  private listeners: ((p: LightingPreset) => void)[] = [];
  private sunDir = new THREE.Vector3();
  private pmrem: THREE.PMREMGenerator;
  private envScene = new THREE.Scene();
  private envRT: THREE.WebGLRenderTarget | null = null;
  private shadowCenter = new THREE.Vector3(Infinity, 0, 0);
  private lightRight = new THREE.Vector3();
  private lightUp = new THREE.Vector3();
  private shadowHalf = 160;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer, shadowSize = 2048) {
    const geo = new THREE.SphereGeometry(1, 32, 16);
    const mat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.name = 'sky';
    this.sky.scale.setScalar(8000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);
    // Image-based lighting: the same sky shader, rendered into a PMREM env map on each preset change.
    this.pmrem = new THREE.PMREMGenerator(renderer);
    const envSky = new THREE.Mesh(geo, mat);
    envSky.scale.setScalar(100);
    this.envScene.add(envSky);

    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.castShadow = shadowSize > 0;
    this.sun.shadow.mapSize.set(shadowSize, shadowSize);
    const cam = this.sun.shadow.camera;
    cam.left = -160; cam.right = 160; cam.top = 160; cam.bottom = -160; cam.near = 10; cam.far = 1400;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.45;
    // The campus is static: render the shadow map only when the focus moves far
    // enough or the sun changes, not every frame (largest single CPU/GPU saving).
    this.sun.shadow.autoUpdate = false;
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
    // the PMREM environment now carries part of the sky fill
    this.hemi.intensity = p.hemiIntensity * 0.62;
    this.fog.color.set(p.fog);
    this.fog.near = p.fogNear;
    this.fog.far = p.fogFar;
    nightUniform.value = p.night;
    sunDirUniform.value.copy(this.sunDir);
    sunColorUniform.value.set(p.sunColor);
    this.renderer.toneMappingExposure = p.exposure;
    // light-space axes for texel snapping
    this.lightRight.crossVectors(new THREE.Vector3(0, 1, 0), this.sunDir).normalize();
    this.lightUp.crossVectors(this.sunDir, this.lightRight).normalize();
    this.shadowCenter.set(Infinity, 0, 0);
    this.updateEnvironment();
    for (const fn of this.listeners) fn(p);
  }

  private updateEnvironment(): void {
    const old = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 1000);
    this.scene.environment = this.envRT.texture;
    old?.dispose();
  }

  /** Change the shadow map resolution (quality tiers). */
  setShadowSize(size: number): void {
    this.sun.castShadow = size > 0;
    if (size > 0 && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      (this.sun.shadow as { map: THREE.WebGLRenderTarget | null }).map = null;
    }
    this.shadowCenter.set(Infinity, 0, 0);
  }

  /** Keep the shadow frustum and sky centred on the focus point (player). */
  follow(focus: THREE.Vector3, camera: THREE.Camera): void {
    this.sky.position.copy(camera.position);
    if (focus.distanceTo(this.shadowCenter) < 14) return;
    // Snap the light's position to whole shadow texels so static shadows never shimmer when they refresh.
    const texel = (this.shadowHalf * 2) / this.sun.shadow.mapSize.x;
    const r = Math.round(focus.dot(this.lightRight) / texel) * texel;
    const u = Math.round(focus.dot(this.lightUp) / texel) * texel;
    const d = focus.dot(this.sunDir);
    const c = new THREE.Vector3().addScaledVector(this.lightRight, r).addScaledVector(this.lightUp, u).addScaledVector(this.sunDir, d);
    this.shadowCenter.copy(focus);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(this.sunDir, 600);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
    this.sun.shadow.needsUpdate = true;
  }
}
