import { EXTENDED, PALETTE } from '../config/styleGuide';
import type { Campus } from '../world/campus';
import type { Poly } from '../world/geom';
import { nearestLabel } from '../world/signs';

/** Lightweight 2D canvas map: campus pre-rendered once, cropped around the player each frame. */
export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement;
  private scale = 0.5; // px per meter in the base image
  visible = true;
  private viewRadius = 260; // meters shown around the player

  constructor(private campus: Campus) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'minimap';
    this.canvas.width = 220; this.canvas.height = 220;
    this.ctx = this.canvas.getContext('2d')!;
    document.body.appendChild(this.canvas);
    const b = campus.bounds;
    this.base = document.createElement('canvas');
    this.base.width = Math.ceil((b.maxX - b.minX) * this.scale);
    this.base.height = Math.ceil((b.maxZ - b.minZ) * this.scale);
    this.renderBase();
  }

  private toPx(x: number, z: number): [number, number] {
    return [(x - this.campus.bounds.minX) * this.scale, (z - this.campus.bounds.minZ) * this.scale];
  }

  private renderBase(): void {
    const c = this.base.getContext('2d')!;
    c.fillStyle = EXTENDED.MAP_BG;
    c.fillRect(0, 0, this.base.width, this.base.height);
    const t = this.campus.terrain;
    // butte relief
    for (let z = this.campus.bounds.minZ; z < this.campus.bounds.maxZ; z += 8) {
      for (let x = this.campus.bounds.minX; x < this.campus.bounds.maxX; x += 8) {
        const h = t.getTerrainHeight(x, z);
        if (h > 4) {
          c.fillStyle = PALETTE.DESERT_GRAVEL;
          c.globalAlpha = Math.min(0.55, h / 120);
          const [px, py] = this.toPx(x, z);
          c.fillRect(px, py, 8 * this.scale + 0.5, 8 * this.scale + 0.5);
        }
      }
    }
    c.globalAlpha = 1;
    for (const a of this.campus.data.areas) this.fill(c, a.poly, a.kind === 'water' ? EXTENDED.WATER : a.kind === 'plaza' ? PALETTE.ARCADE_SHADOW : PALETTE.CAMPUS_LAWN, 0.6);
    c.lineCap = 'round';
    for (const p of this.campus.data.paths) {
      const road = ['residential', 'tertiary', 'secondary', 'primary', 'service'].includes(p.kind);
      c.strokeStyle = p.kind === 'palmwalk' ? PALETTE.PALM_WALK_PAVER : road ? EXTENDED.ASPHALT : PALETTE.CONCRETE_WALK;
      c.globalAlpha = road ? 0.9 : 0.5;
      c.lineWidth = Math.max(1, p.width * this.scale);
      c.beginPath();
      p.pts.forEach(([x, z], i) => { const [px, py] = this.toPx(x, z); if (i) c.lineTo(px, py); else c.moveTo(px, py); });
      c.stroke();
    }
    c.globalAlpha = 1;
    for (const f of this.campus.footprints) this.fill(c, f, PALETTE.SANDSTONE_BASE, 0.75);
    for (const f of this.campus.landmarkFootprints) this.fill(c, f, PALETTE.ASU_MAROON, 0.95);
    for (const l of this.campus.landmarks) {
      const [px, py] = this.toPx(l.x, l.z);
      c.fillStyle = PALETTE.ASU_GOLD;
      c.beginPath(); c.arc(px, py, 3, 0, Math.PI * 2); c.fill();
    }
  }

  private fill(c: CanvasRenderingContext2D, poly: Poly, color: string, alpha: number): void {
    c.fillStyle = color; c.globalAlpha = alpha;
    c.beginPath();
    poly.forEach(([x, z], i) => { const [px, py] = this.toPx(x, z); if (i) c.lineTo(px, py); else c.moveTo(px, py); });
    c.closePath(); c.fill();
    c.globalAlpha = 1;
  }

  /**
   * Building names: the one you are next to (gold) plus up to four of the biggest named campus
   * buildings close by, skipping any that would overlap. Off on the small phone map.
   */
  private drawNames(x: number, z: number, k: number): void {
    const labels = this.campus.signs.labels;
    if (this.canvas.clientWidth && this.canvas.clientWidth < 150) return;
    const { ctx, canvas } = this;
    const here = nearestLabel(labels, x, z, 25)?.label ?? null;
    const near = labels.filter((l) => l !== here && l.asu && l.area > 1200 && Math.hypot(l.cx - x, l.cz - z) < 150)
      .sort((a, b) => b.area - a.area);
    const placed: [number, number, number, number][] = [];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const seen = new Set<string>();
    for (const l of here ? [here, ...near] : near) {
      if (placed.length >= 5 || seen.has(l.name)) continue;
      const sx = canvas.width / 2 + (l.cx - x) * k, sy = canvas.height / 2 + (l.cz - z) * k;
      ctx.font = l === here ? '300 12px Inter, sans-serif' : '300 10.5px Inter, sans-serif';
      const w = ctx.measureText(l.short).width + 6, h = 13;
      const r: [number, number, number, number] = [sx - w / 2, sy - h / 2, sx + w / 2, sy + h / 2];
      if (Math.hypot(sx - canvas.width / 2, sy - canvas.height / 2) > canvas.width / 2 - 22) continue;
      if (placed.some((p) => r[0] < p[2] && r[2] > p[0] && r[1] < p[3] && r[3] > p[1])) continue;
      placed.push(r);
      seen.add(l.name);
      ctx.strokeStyle = 'rgba(15, 18, 24, 0.85)';
      ctx.lineWidth = 3;
      ctx.strokeText(l.short, sx, sy);
      ctx.fillStyle = l === here ? PALETTE.ASU_GOLD : 'rgba(255, 255, 255, 0.82)';
      ctx.fillText(l.short, sx, sy);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  toggle(): void { this.visible = !this.visible; this.canvas.classList.toggle('hidden', !this.visible); }

  draw(x: number, z: number, heading: number): void {
    if (!this.visible) return;
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    const k = W / (2 * this.viewRadius); // screen px per meter
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); ctx.clip();
    const [px, py] = this.toPx(x, z);
    const srcR = this.viewRadius * this.scale;
    ctx.drawImage(this.base, px - srcR, py - srcR, srcR * 2, srcR * 2, 0, 0, W, H);
    this.drawNames(x, z, W / (2 * this.viewRadius));
    ctx.restore();
    // player arrow (north up; heading 0 = +Z = south = down on the map)
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-heading + Math.PI);
    ctx.fillStyle = PALETTE.ASU_GOLD;
    ctx.strokeStyle = EXTENDED.SPARKY_DARK;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3); ctx.lineTo(-6, 7); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = PALETTE.ASU_GOLD;
    ctx.font = '300 11px Inter, sans-serif';
    ctx.fillText('N', W / 2 - 3, 14);
    void k;
  }
}
