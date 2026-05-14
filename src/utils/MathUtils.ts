/**
 * MathUtils.ts — Common math helpers (no Three.js dependency).
 */

export const MathUtils = {
  /** Linear interpolation */
  lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
  },

  /** Smoothstep easing */
  smoothstep(edge0: number, edge1: number, x: number): number {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  },

  /** Clamp */
  clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
  },

  /** Random float in [min, max] */
  rand(min: number, max: number): number {
    return min + Math.random() * (max - min);
  },

  /** Random integer in [min, max) */
  randInt(min: number, max: number): number {
    return Math.floor(MathUtils.rand(min, max));
  },

  /** Angle in radians between two 2D points */
  angleTo(x1: number, y1: number, x2: number, y2: number): number {
    return Math.atan2(y2 - y1, x2 - x1);
  },

  /** Signed angle delta (keeps result in [-PI, PI]) */
  angleDelta(from: number, to: number): number {
    let d = (to - from) % (Math.PI * 2);
    if (d > Math.PI)  d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  },

  /** Fast hash for procedural seeding */
  hash(n: number): number {
    let x = Math.sin(n) * 43758.5453123;
    return x - Math.floor(x);
  },

  /** 2D value noise (0–1) */
  noise2d(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const h = (a: number, b: number) => MathUtils.hash(a + b * 57);
    return MathUtils.lerp(
      MathUtils.lerp(h(ix, iy),   h(ix+1, iy),   ux),
      MathUtils.lerp(h(ix, iy+1), h(ix+1, iy+1), ux),
      uy
    );
  },
} as const;
