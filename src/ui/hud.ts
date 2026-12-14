import { JERSEY_COLORS, LIGHTING, PRESET_ORDER, type JerseyColor, type PresetId } from '../config/styleGuide';
import type { SpeedMode } from '../player/controller';
import type { TravelTarget } from '../world/campus';

export interface HudCallbacks {
  onEnter: () => void;
  onSpeed: (m: SpeedMode | 'fly') => void;
  onPreset: (p: PresetId) => void;
  onTravel: (id: string) => void;
  onToggleMap: () => void;
  onPhoto: () => void;
  onJersey: (c: JerseyColor) => void;
}

const $ = <T extends HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;

/** Frosted-glass HUD. Pure DOM, updated a few times a second, never per frame. */
export class Hud {
  readonly el: HTMLElement;
  private zoneEl: HTMLElement;
  private coordsEl: HTMLElement;
  private perfEl: HTMLElement;
  private title: HTMLElement;
  private lastZone = '';

  constructor(targets: TravelTarget[], dataNote: string | null, cb: HudCallbacks) {
    const el = document.createElement('div');
    el.className = 'hud';
    el.innerHTML = `
      <section class="panel top-left">
        <div class="t1">ASU Simulator</div>
        <div class="t2" data-testid="zone">Tempe Campus</div>
        <div class="t3" data-testid="coords">33.42120, -111.93320</div>
        <div class="t3 perf" data-testid="perf"></div>
      </section>
      <section class="panel top-right">
        <select data-testid="fast-travel" aria-label="Fast travel">
          <option value="">Fast travel</option>
          ${targets.map((t) => `<option value="${t.id}">${t.name}</option>`).join('')}
        </select>
        <select data-testid="jersey" aria-label="Sparky jersey">
          ${Object.keys(JERSEY_COLORS).map((c) => `<option value="${c}">${c} jersey</option>`).join('')}
        </select>
        <button data-action="map" title="Mini-map (M)">Map</button>
        <button data-action="photo" title="Photo mode (H)">Photo</button>
      </section>
      <section class="panel bottom-center">
        <div class="pills" data-group="speed">
          ${['1x', '2x', '5x'].map((m) => `<button data-speed="${m}">${m}</button>`).join('')}
          <button data-speed="fly">Fly</button>
        </div>
        <div class="divider"></div>
        <div class="pills" data-group="time">
          ${PRESET_ORDER.map((p) => `<button data-preset="${p}">${LIGHTING[p].label}</button>`).join('')}
        </div>
      </section>
      <section class="hint t3">WASD move · drag look · scroll zoom · R speed · F fly · V view · J jersey · 1-4 time · M map · H hide</section>
    `;
    document.body.appendChild(el);
    // Map data credit, on screen at all times (ODbL 1.0 section 4.3), photo mode included
    const credit = document.createElement('a');
    credit.className = 'osm-credit';
    credit.href = 'https://www.openstreetmap.org/copyright';
    credit.target = '_blank';
    credit.rel = 'noopener';
    credit.textContent = '© OpenStreetMap contributors';
    credit.setAttribute('data-testid', 'osm-credit');
    document.body.appendChild(credit);
    this.el = el;
    this.zoneEl = $(el, '[data-testid="zone"]');
    this.coordsEl = $(el, '[data-testid="coords"]');
    this.perfEl = $(el, '[data-testid="perf"]');

    el.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.addEventListener('click', () => cb.onSpeed(b.dataset.speed as SpeedMode | 'fly')));
    el.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.addEventListener('click', () => cb.onPreset(b.dataset.preset as PresetId)));
    const travel = $<HTMLSelectElement>(el, '[data-testid="fast-travel"]');
    travel.addEventListener('change', () => { if (travel.value) cb.onTravel(travel.value); travel.value = ''; travel.blur(); });
    const jersey = $<HTMLSelectElement>(el, '[data-testid="jersey"]');
    jersey.addEventListener('change', () => { cb.onJersey(jersey.value as JerseyColor); jersey.blur(); });
    $(el, '[data-action="map"]').addEventListener('click', () => cb.onToggleMap());
    $(el, '[data-action="photo"]').addEventListener('click', () => cb.onPhoto());

    // Title overlay
    const title = document.createElement('div');
    title.className = 'title-overlay';
    title.innerHTML = `
      <div class="card">
        <div class="t0">ASU Simulator</div>
        <div class="t2">Walk the Tempe campus as Sparky the Sun Devil</div>
        <button class="enter" data-testid="enter">Enter Campus</button>
        ${dataNote ? `<div class="t3 note">${dataNote}</div>` : ''}
        <div class="t3 fine">Unofficial fan project. Not affiliated with Arizona State University.</div>
      </div>`;
    document.body.appendChild(title);
    this.title = title;
    $(title, '.enter').addEventListener('click', () => {
      title.classList.add('hidden');
      el.classList.add('live');
      cb.onEnter();
    });
  }

  setActive(speed: SpeedMode, flying: boolean, preset: PresetId, jersey: JerseyColor): void {
    this.el.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) => b.classList.toggle('active', flying ? b.dataset.speed === 'fly' : b.dataset.speed === speed));
    this.el.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.classList.toggle('active', b.dataset.preset === preset));
    $<HTMLSelectElement>(this.el, '[data-testid="jersey"]').value = jersey;
  }

  update(zone: string, lat: number, lon: number, x: number, z: number, alt: number, perf: string): void {
    if (zone !== this.lastZone) {
      this.zoneEl.textContent = zone;
      this.zoneEl.classList.remove('flash');
      void this.zoneEl.offsetWidth;
      this.zoneEl.classList.add('flash');
      this.lastZone = zone;
    }
    this.coordsEl.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)} · x ${x.toFixed(0)} z ${z.toFixed(0)} · ${alt.toFixed(0)} m`;
    this.perfEl.textContent = perf;
  }

  togglePhoto(): void { document.body.classList.toggle('photo-mode'); }
  get titleVisible(): boolean { return !this.title.classList.contains('hidden'); }
}
