// View culling with a margin: things just off screen still count as visible, so a turning camera
// never shows a gap before the next update catches up. Pure maths, so it can be tested without a GPU.

/** A frustum plane as (a, b, c, d) with the normal pointing into the view: a·x + b·y + c·z + d ≥ 0 inside. */
export interface PlaneLike {
  normal: { x: number; y: number; z: number };
  d: number;
}

/** Margins in world units beyond the view edge. Hidden things reappear inside SHOW and only disappear beyond HIDE. */
export const CULL_MARGIN = { show: 24, hide: 48 } as const;

/**
 * Is a sphere within `margin` of every plane? Pass the previous answer as `wasVisible` to get
 * hysteresis: something already visible stays so until it is beyond the wider hide margin.
 */
export function sphereVisible(planes: readonly PlaneLike[], x: number, y: number, z: number, r: number, wasVisible = false): boolean {
  const reach = r + (wasVisible ? CULL_MARGIN.hide : CULL_MARGIN.show);
  for (const p of planes) {
    if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.d < -reach) return false;
  }
  return true;
}
