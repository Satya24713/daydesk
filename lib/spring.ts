import { prefersReducedMotion } from "./motion.ts";

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
}

export interface SpringOptions extends SpringConfig {
  from: number;
  to: number;
  velocity?: number;
  precision?: number;
  onUpdate: (value: number) => void;
  onComplete?: () => void;
}

export interface SpringHandle {
  cancel: () => void;
}

export const SHEET_SNAP_SPRING: SpringConfig = { stiffness: 420, damping: 36 };
export const SHEET_DISMISS_SPRING: SpringConfig = { stiffness: 380, damping: 34 };

const MAX_DT_MS = 32;

export function animateSpring({
  from,
  to,
  velocity = 0,
  stiffness,
  damping,
  mass = 1,
  precision = 0.5,
  onUpdate,
  onComplete,
}: SpringOptions): SpringHandle {
  if (
    prefersReducedMotion() ||
    typeof requestAnimationFrame === "undefined" ||
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    !Number.isFinite(mass) ||
    mass <= 0 ||
    !Number.isFinite(stiffness) ||
    stiffness <= 0 ||
    !Number.isFinite(damping) ||
    damping <= 0 ||
    (Math.abs(to - from) < precision && Math.abs(velocity) < precision * 4)
  ) {
    onUpdate(to);
    onComplete?.();
    return { cancel: () => {} };
  }

  let position = from;
  let currentVelocity = Number.isFinite(velocity) ? velocity : 0;
  let lastTime = performance.now();
  let rafId = 0;
  let stopped = false;

  const step = (now: number) => {
    if (stopped) return;
    const rawDt = now - lastTime;
    lastTime = now;
    const totalDt = Math.min(MAX_DT_MS, Math.max(1, rawDt)) / 1000;
    const subSteps = 2;
    const dt = totalDt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      const displacement = position - to;
      const force = -stiffness * displacement - damping * currentVelocity;
      const accel = force / mass;
      currentVelocity += accel * dt;
      position += currentVelocity * dt;
    }

    if (
      !Number.isFinite(position) ||
      !Number.isFinite(currentVelocity) ||
      (Math.abs(position - to) < precision &&
        Math.abs(currentVelocity) < precision * 4)
    ) {
      stopped = true;
      onUpdate(to);
      onComplete?.();
      return;
    }

    onUpdate(position);
    rafId = requestAnimationFrame(step);
  };

  rafId = requestAnimationFrame(step);

  return {
    cancel() {
      if (stopped) return;
      stopped = true;
      if (typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(rafId);
      }
    },
  };
}
