import { describe, expect, it } from 'vitest';
import { CULL_MARGIN, sphereVisible, type PlaneLike } from './culling.ts';

// A box-shaped "view" from x = 0 to x = 100 (other axes unbounded), as two inward-facing planes.
const planes: PlaneLike[] = [
  { normal: { x: 1, y: 0, z: 0 }, d: 0 }, // x ≥ 0
  { normal: { x: -1, y: 0, z: 0 }, d: 100 }, // x ≤ 100
];

describe('sphereVisible', () => {
  it('keeps spheres inside or touching the view', () => {
    expect(sphereVisible(planes, 50, 0, 0, 1)).toBe(true);
    expect(sphereVisible(planes, -5, 0, 0, 10)).toBe(true);
  });

  it('keeps spheres just past the edge, within the margin', () => {
    expect(sphereVisible(planes, -(10 + CULL_MARGIN.show - 1), 0, 0, 10)).toBe(true);
    expect(sphereVisible(planes, -(10 + CULL_MARGIN.show + 1), 0, 0, 10)).toBe(false);
  });

  it('hides visible things only beyond the wider hide margin', () => {
    const x = -(10 + (CULL_MARGIN.show + CULL_MARGIN.hide) / 2);
    expect(sphereVisible(planes, x, 0, 0, 10, false)).toBe(false);
    expect(sphereVisible(planes, x, 0, 0, 10, true)).toBe(true);
    expect(sphereVisible(planes, -(10 + CULL_MARGIN.hide + 1), 0, 0, 10, true)).toBe(false);
  });
});
