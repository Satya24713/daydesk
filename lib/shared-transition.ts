import { useLayoutEffect, type RefObject } from "react";
import { prefersReducedMotion } from "./motion.ts";

export interface MorphRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MorphOrigin {
  rect: MorphRect;
  radius: string;
  ts: number;
}

const ORIGIN_MAX_AGE_MS = 600;
const MORPH_DURATION_MS = 240;
const MORPH_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

let storedOrigin: MorphOrigin | null = null;

export function captureMorphOrigin(el: HTMLElement | null): void {
  if (!el || typeof el.getBoundingClientRect !== "function") return;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return;
  const radius =
    typeof window !== "undefined" && typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(el).borderRadius || "0px"
      : "0px";
  storedOrigin = {
    rect: { left: r.left, top: r.top, width: r.width, height: r.height },
    radius,
    ts: Date.now(),
  };
}

export function consumeMorphOrigin(): MorphOrigin | null {
  const origin = storedOrigin;
  storedOrigin = null;
  if (!origin) return null;
  if (Date.now() - origin.ts > ORIGIN_MAX_AGE_MS) return null;
  return origin;
}

export function useMorphEnter(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
): void {
  useLayoutEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el || prefersReducedMotion()) return;

    const origin = consumeMorphOrigin();
    if (!origin) return;

    const target = el.getBoundingClientRect();
    if (target.width <= 0 || target.height <= 0) return;

    const dx = origin.rect.left - target.left;
    const dy = origin.rect.top - target.top;
    const sx = origin.rect.width / target.width;
    const sy = origin.rect.height / target.height;

    el.style.animation = "none";
    el.style.transformOrigin = "top left";
    el.style.transition = "none";
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;

    let rafId = 0;
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;

    const clearStyles = () => {
      el.style.transform = "";
      el.style.transition = "";
      el.style.transformOrigin = "";
      el.style.animation = "";
    };

    const onEnd = (e: TransitionEvent) => {
      if (e.target !== el || e.propertyName !== "transform") return;
      if (cleanupTimer) {
        clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }
      el.removeEventListener("transitionend", onEnd);
      clearStyles();
    };

    el.addEventListener("transitionend", onEnd);

    rafId = requestAnimationFrame(() => {
      el.style.transition = `transform ${MORPH_DURATION_MS}ms ${MORPH_EASE}`;
      el.style.transform = "translate3d(0, 0, 0) scale(1, 1)";
      cleanupTimer = setTimeout(() => {
        cleanupTimer = null;
        el.removeEventListener("transitionend", onEnd);
        clearStyles();
      }, MORPH_DURATION_MS + 40);
    });

    return () => {
      cancelAnimationFrame(rafId);
      if (cleanupTimer) clearTimeout(cleanupTimer);
      el.removeEventListener("transitionend", onEnd);
      clearStyles();
    };
  }, [active, ref]);
}
