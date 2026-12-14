import { describe, expect, it } from 'vitest';
import { carvedHeight } from '../../src/world/terrain';

describe('terrain carve', () => {
  const pad = { cx: 100, cz: -50, yaw: 0.3, rx: 60, rz: 90, y: -0.8, blend: 28 };
  it('is flat at the pad height inside the ellipse', () => {
    expect(carvedHeight(15, [pad], 100, -50)).toBe(-0.8);
    expect(carvedHeight(15, [pad], 100 + 30 * Math.cos(0.3), -50 - 30 * Math.sin(0.3))).toBe(-0.8);
  });
  it('blends back to the base height outside the blend band', () => {
    expect(carvedHeight(15, [pad], 100, -50 + 400)).toBe(15);
  });
  it('rises monotonically through the blend band', () => {
    let prev = -Infinity;
    for (let d = 0; d <= 40; d += 2) {
      const h = carvedHeight(15, [{ ...pad, yaw: 0 }], 100 + 60 + d, -50);
      expect(h).toBeGreaterThanOrEqual(prev);
      prev = h;
    }
  });
});
