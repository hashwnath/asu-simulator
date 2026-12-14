import { nearestLabel, type BuildingLabel } from '../world/signs';

/** Metres from a footprint at which its name shows. */
export const LABEL_REACH = 25;

/**
 * GTA-style place name: when the player walks within ~25 m of a named building, its name fades in
 * at the top of the screen in the HUD's frosted-glass style, and fades out again when they leave.
 */
export class BuildingLabelUi {
  readonly el: HTMLElement;
  private nameEl: HTMLElement;
  private subEl: HTMLElement;
  private current: string | null = null;
  private timer = 0;

  constructor(private labels: readonly BuildingLabel[]) {
    const el = document.createElement('div');
    el.className = 'panel building-label';
    el.setAttribute('data-testid', 'building-label');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<div class="t1"></div><div class="t3"></div>';
    document.body.appendChild(el);
    this.el = el;
    this.nameEl = el.firstElementChild as HTMLElement;
    this.subEl = el.lastElementChild as HTMLElement;
  }

  /** Call every frame; the lookup itself runs about 5 times a second. */
  update(x: number, z: number, dt: number, active = true): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.2;
    const hit = active ? nearestLabel(this.labels, x, z, LABEL_REACH) : null;
    const name = hit?.label.name ?? null;
    if (name === this.current) return;
    this.current = name;
    if (hit) {
      this.nameEl.textContent = hit.label.name;
      this.subEl.textContent = hit.label.asu ? 'Arizona State University' : 'Tempe';
    }
    this.el.classList.toggle('shown', !!hit);
  }

  get shown(): string | null { return this.current; }
}
