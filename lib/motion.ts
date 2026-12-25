import type { CSSProperties } from "react";

/**
 * Centralized motion tokens mirrored with `app/motion.css`.
 * Keep JS timing (RAF throttles, tactile feedback resets, stagger caps)
 * in sync with the CSS custom properties used by the compositor layer.
 */
export const MOTION_DURATION = {
  instant: 110,
  fast: 160,
  base: 240,
  slow: 320,
  exit: 220,
  numberRoll: 360,
  copyReset: 1600,
  regenerateSpin: 520,
} as const;

const MOTION_STAGGER = {
  step: 42,
  tight: 28,
  maxIndex: 8,
} as const;

/**
 * Supplies a bounded `--i` CSS custom property for GPU-friendly staggered
 * entrances so long lists never accumulate excessive delay.
 */
export function staggerStyle(
  index: number,
  maxIndex = MOTION_STAGGER.maxIndex,
): CSSProperties {
  const clamped = Math.max(0, Math.min(index, maxIndex));
  return { "--i": clamped } as CSSProperties;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
