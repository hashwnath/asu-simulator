import { rng } from '../world/geom';
import type { LifeFrame } from './types';

/**
 * Procedural campus soundscape, WebAudio only, no audio files.
 *
 * Beds (all looping, built once in start()):
 *  - crowd murmur: white noise -> band-pass ~480 Hz -> slow amplitude modulation (two LFOs)
 *  - distant traffic: brown noise -> low-pass ~280 Hz -> very slow swell
 *  - wind: white noise -> band-pass whose centre drifts -> slow gusts
 *  - crickets at night: two detuned sines gated by a 24 Hz pulse and a 1.9 Hz chirp rhythm
 *  - birds by day: two persistent sine voices; songs are scheduled as AudioParam automation
 *    (frequency sweeps + envelopes), so no node is ever created after start()
 * About 40 fixed nodes in total. Levels are retargeted at most 5 times a second with setTargetAtTime.
 */

export interface AmbienceDensity {
  /** pedestrians near the listener (roughly 0..300) */
  people: number;
  /** cars near the listener (roughly 0..60) */
  cars: number;
  /** 0 far from any road .. 1 at the kerb of a busy road */
  nearRoad: number;
}

interface BirdVoice { osc: OscillatorNode; env: GainNode; pan: StereoPannerNode | null }

const MASTER = 0.32;

export class Ambience {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private crowd: GainNode | null = null;
  private traffic: GainNode | null = null;
  private wind: GainNode | null = null;
  private birds: GainNode | null = null;
  private crickets: GainNode | null = null;
  private voices: BirdVoice[] = [];
  private sources: AudioScheduledSourceNode[] = [];
  private nodes: AudioNode[] = [];
  private muted = false;
  private nextParams = 0;
  private nextSong = 0;
  private voiceIdx = 0;
  private birdLevel = 0;
  private rand = rng(90210);
  private last = { crowd: -1, traffic: -1, wind: -1, birds: -1, crickets: -1 };

  get started(): boolean { return this.ctx !== null; }

  /** Create the audio graph. Call from a user gesture (click / key), otherwise browsers keep it suspended. */
  start(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const AC = g.AudioContext ?? g.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    const master = this.gain(this.muted ? 0 : MASTER);
    master.connect(ctx.destination);
    this.master = master;

    const sr = ctx.sampleRate;
    const white = ctx.createBuffer(1, Math.floor(sr * 4.1), sr);
    const wd = white.getChannelData(0);
    for (let i = 0; i < wd.length; i++) wd[i] = this.rand() * 2 - 1;
    const brown = ctx.createBuffer(1, Math.floor(sr * 5.3), sr);
    const bd = brown.getChannelData(0);
    let acc = 0;
    for (let i = 0; i < bd.length; i++) { acc = (acc + 0.02 * (this.rand() * 2 - 1)) / 1.02; bd[i] = acc * 3.5; }
    const whiteSrc = this.loop(white);
    const brownSrc = this.loop(brown);

    // crowd murmur
    const crowdBp = this.biquad('bandpass', 480, 0.7);
    const crowdBp2 = this.biquad('peaking', 1100, 0.9, 4);
    const crowdAm = this.gain(0.65);
    this.lfo(0.23, 0.2, crowdAm.gain);
    this.lfo(0.61, 0.12, crowdAm.gain);
    this.crowd = this.gain(0);
    whiteSrc.connect(crowdBp); crowdBp.connect(crowdBp2); crowdBp2.connect(crowdAm); crowdAm.connect(this.crowd); this.crowd.connect(master);

    // distant traffic
    const trafLp = this.biquad('lowpass', 280, 0.5);
    const trafSwell = this.gain(0.7);
    this.lfo(0.045, 0.3, trafSwell.gain);
    this.traffic = this.gain(0);
    brownSrc.connect(trafLp); trafLp.connect(trafSwell); trafSwell.connect(this.traffic); this.traffic.connect(master);

    // wind
    const windBp = this.biquad('bandpass', 380, 0.45);
    this.lfo(0.08, 160, windBp.frequency);
    const windGust = this.gain(0.5);
    this.lfo(0.13, 0.35, windGust.gain);
    this.wind = this.gain(0);
    whiteSrc.connect(windBp); windBp.connect(windGust); windGust.connect(this.wind); this.wind.connect(master);

    // crickets
    const c1 = ctx.createOscillator(); c1.frequency.value = 4400;
    const c2 = ctx.createOscillator(); c2.frequency.value = 4630;
    const pulse = this.gain(0.5);
    this.lfo(24, 0.5, pulse.gain, 'square');
    const chirp = this.gain(0.5);
    this.lfo(1.9, 0.5, chirp.gain, 'square');
    this.crickets = this.gain(0);
    c1.connect(pulse); c2.connect(pulse); pulse.connect(chirp); chirp.connect(this.crickets); this.crickets.connect(master);
    this.track(c1); this.track(c2);

    // birds
    this.birds = this.gain(0);
    this.birds.connect(master);
    for (let i = 0; i < 2; i++) {
      const osc = ctx.createOscillator();
      osc.frequency.value = 3000;
      const env = this.gain(0);
      const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      osc.connect(env);
      if (pan) { env.connect(pan); pan.connect(this.birds); this.nodes.push(pan); } else env.connect(this.birds);
      this.track(osc);
      this.voices.push({ osc, env, pan });
    }
    for (const s of this.sources) s.start();
    this.nextSong = ctx.currentTime + 1;
  }

  private gain(v: number): GainNode {
    const g = (this.ctx as AudioContext).createGain();
    g.gain.value = v;
    this.nodes.push(g);
    return g;
  }
  private biquad(type: BiquadFilterType, f: number, q: number, gainDb = 0): BiquadFilterNode {
    const b = (this.ctx as AudioContext).createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gainDb;
    this.nodes.push(b);
    return b;
  }
  private loop(buf: AudioBuffer): AudioBufferSourceNode {
    const s = (this.ctx as AudioContext).createBufferSource();
    s.buffer = buf; s.loop = true;
    this.track(s);
    return s;
  }
  private lfo(freq: number, depth: number, target: AudioParam, type: OscillatorType = 'sine'): void {
    const ctx = this.ctx as AudioContext;
    const o = ctx.createOscillator();
    o.type = type; o.frequency.value = freq;
    const d = this.gain(depth);
    o.connect(d); d.connect(target);
    this.track(o);
  }
  private track(s: AudioScheduledSourceNode): void { this.sources.push(s); this.nodes.push(s); }

  private set(node: GainNode | null, key: 'crowd' | 'traffic' | 'wind' | 'birds' | 'crickets', v: number, now: number): void {
    if (!node || Math.abs(this.last[key] - v) < 0.004) return;
    this.last[key] = v;
    node.gain.setTargetAtTime(v, now, 0.9);
  }

  /** Crossfade the beds by night (frame.night) and local density. Cheap: params at 5 Hz, bird songs when due. */
  update(frame: LifeFrame, density: AmbienceDensity): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const night = Math.min(1, Math.max(0, frame.night));
    const day = 1 - night;
    const people = 1 - Math.exp(-Math.max(0, density.people) / 80);
    const near = Math.min(1, Math.max(0, density.nearRoad));
    if (now >= this.nextParams) {
      this.nextParams = now + 0.2;
      this.set(this.crowd, 'crowd', (0.04 + 0.6 * people) * (1 - 0.3 * night), now);
      this.set(this.traffic, 'traffic', 0.1 + 0.35 * Math.min(1, Math.max(0, density.cars) / 40) + 0.35 * near, now);
      this.set(this.wind, 'wind', 0.09 + 0.05 * night, now);
      this.birdLevel = Math.max(0, Math.pow(day, 1.5) * (0.22 - 0.12 * people));
      this.set(this.birds, 'birds', this.birdLevel, now);
      const k = Math.min(1, Math.max(0, (night - 0.45) / 0.45));
      this.set(this.crickets, 'crickets', k * k * (3 - 2 * k) * (0.06 - 0.03 * people), now);
    }
    if (now >= this.nextSong) {
      if (this.birdLevel > 0.02) this.song(now + 0.05);
      this.nextSong = now + 1.2 + this.rand() * (this.birdLevel > 0.1 ? 3.5 : 7);
    }
  }

  /** One bird phrase: 2-6 syllables of down-sweeps, up-sweeps or a trill, written as param automation. */
  private song(t0: number): void {
    const v = this.voices[this.voiceIdx++ % this.voices.length];
    if (!v) return;
    const f = v.osc.frequency, g = v.env.gain;
    f.cancelScheduledValues(t0); g.cancelScheduledValues(t0);
    if (v.pan) v.pan.pan.setValueAtTime(this.rand() * 1.6 - 0.8, t0);
    const n = 2 + Math.floor(this.rand() * 5);
    const base = 2600 + this.rand() * 2600;
    const style = Math.floor(this.rand() * 3);
    const amp = 0.25 + this.rand() * 0.35;
    let t = t0;
    for (let i = 0; i < n; i++) {
      const dur = style === 2 ? 0.035 : 0.05 + this.rand() * 0.07;
      let a = base, b = base;
      if (style === 0) { a = base * 1.35; b = base * 0.9; }
      else if (style === 1) { a = base * 0.85; b = base * 1.3; }
      else { a = i % 2 ? base * 1.2 : base; b = a * 1.05; }
      f.setValueAtTime(a, t);
      f.exponentialRampToValueAtTime(b, t + dur);
      g.setValueAtTime(0, t);
      g.linearRampToValueAtTime(amp, t + 0.008);
      g.linearRampToValueAtTime(0, t + dur);
      t += dur + (style === 2 ? 0.02 : 0.03 + this.rand() * 0.07);
    }
  }

  setMuted(b: boolean): void {
    this.muted = b;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(b ? 0 : MASTER, this.ctx.currentTime, 0.12);
  }

  get isMuted(): boolean { return this.muted; }

  dispose(): void {
    for (const s of this.sources) { try { s.stop(); } catch { /* not started */ } }
    for (const n of this.nodes) n.disconnect();
    this.master?.disconnect();
    this.sources = []; this.nodes = []; this.voices = [];
    if (this.ctx) void this.ctx.close();
    this.ctx = null; this.master = null;
    this.crowd = this.traffic = this.wind = this.birds = this.crickets = null;
  }
}
