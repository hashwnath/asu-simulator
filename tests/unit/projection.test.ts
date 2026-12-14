import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../../src/config/landmarks';
import { ORIGIN, toLatLon, toLocal } from '../../src/world/projection';
// @ts-expect-error plain JS module shared with the data baker
import * as bakerProjection from '../../scripts/lib/projection.mjs';

describe('projection', () => {
  it('maps the Old Main / Palm Walk origin to (0, 0) within 1 cm', () => {
    const p = toLocal(ORIGIN.lat, ORIGIN.lon);
    expect(Math.abs(p.x)).toBeLessThan(0.01);
    expect(Math.abs(p.z)).toBeLessThan(0.01);
  });

  it('puts the Old Main landmark within 60 m of the origin', () => {
    const om = LANDMARKS.find((l) => l.id === 'oldMain')!;
    const p = toLocal(om.lat, om.lon);
    expect(Math.hypot(p.x, p.z)).toBeLessThan(60);
  });

  it('uses +X east and -Z north', () => {
    const north = toLocal(ORIGIN.lat + 0.001, ORIGIN.lon);
    const east = toLocal(ORIGIN.lat, ORIGIN.lon + 0.001);
    expect(north.z).toBeCloseTo(-111.32, 1);
    expect(east.x).toBeGreaterThan(90);
    expect(Math.abs(east.z)).toBeLessThan(1e-9);
  });

  it('round-trips lat/lon', () => {
    const p = toLocal(33.4285, -111.9358);
    const ll = toLatLon(p.x, p.z);
    expect(ll.lat).toBeCloseTo(33.4285, 8);
    expect(ll.lon).toBeCloseTo(-111.9358, 8);
  });

  it('matches the build-time baker exactly', () => {
    for (const l of LANDMARKS) {
      const a = toLocal(l.lat, l.lon);
      const b = bakerProjection.toLocal(l.lat, l.lon);
      expect(a.x).toBeCloseTo(b.x, 9);
      expect(a.z).toBeCloseTo(b.z, 9);
    }
  });
});
