import { describe, expect, it } from 'vitest';
import { CollisionWorld } from '../../src/player/collision';
import { circlePoly, rectPoly } from '../../src/world/geom';

describe('collision', () => {
  const world = new CollisionWorld(32);
  world.add(rectPoly(0, 0, 20, 10));
  world.add(circlePoly(100, 0, 15, 24));

  it('reports points inside a footprint as blocked', () => {
    expect(world.blocked(0, 0, 0.45)).toBe(true);
    expect(world.blocked(0, 30, 0.45)).toBe(false);
    expect(world.blocked(100, 5, 0.45)).toBe(true);
  });

  it('stops the player at a wall instead of passing through', () => {
    const r = world.move(0, -20, 0, 40, 0.45);
    expect(r.z).toBeLessThan(-5);
  });

  it('slides along a wall when moving diagonally', () => {
    const r = world.move(-5, -10, 6, 6, 0.45);
    expect(r.x).toBeGreaterThan(-5 + 3);
    expect(r.z).toBeLessThan(-5);
  });

  it('cannot tunnel through at fly-landing or 5x speeds', () => {
    const r = world.move(100, -40, 0, 80, 0.45);
    expect(r.z).toBeLessThan(-15);
  });

  it('moves freely in open space', () => {
    const r = world.move(0, 50, 3, 4, 0.45);
    expect(r.x).toBeCloseTo(3);
    expect(r.z).toBeCloseTo(54);
  });
});
