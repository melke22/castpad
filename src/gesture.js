export const PINCH = { on: 0.25, off: 0.4 };

const dist = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);

/** Thumb-index gap relative to palm size, so distance from the camera doesn't matter. */
export function pinchGap(lm, aspect = 1) {
  return dist(lm[4], lm[8], aspect) / Math.max(dist(lm[0], lm[9], aspect), 1e-6);
}

/** Two thresholds stop the pen flickering at the boundary. */
export const isPinching = (gap, was) => gap < (was ? PINCH.off : PINCH.on);

/** Mirrored midpoint of the two fingertips, in 0..1 coordinates. */
export const penPoint = (lm) => ({ x: 1 - (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 });
