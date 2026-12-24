"use client";

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { haptic } from "@/lib/haptics";
import { prefersReducedMotion } from "@/lib/motion";
import {
  animateSpring,
  SHEET_DISMISS_SPRING,
  SHEET_SNAP_SPRING,
  type SpringHandle,
} from "@/lib/spring";

const LOCK_THRESHOLD_PX = 4;
const DISMISS_MIN_PX = 110;
const DISMISS_RATIO = 0.32;
const FLICK_VELOCITY_PX_MS = 0.65;
const FLICK_MIN_PX = 48;
const RUBBER_BAND_CAP = 18;
const BACKDROP_DIM_FACTOR = 1.0;
const BACK_SHIFT_PX = 18;
const BACK_DROP_PX = 26;
const BACK_SCALE_REDUCTION = 0.075;
const BACK_BACKDROP_FADE = 0.45;

const SKIP_DRAG_SELECTOR = "input, textarea, select, [data-no-sheet-drag]";

type BackSubscriber = {
  onProgress: (progress: number, edge: number) => void;
  onCancel: () => void;
};

const backSubscribers = new Set<BackSubscriber>();

function getTopBackSubscriber(): BackSubscriber | null {
  let top: BackSubscriber | null = null;
  for (const sub of backSubscribers) {
    top = sub;
  }
  return top;
}

export function notifyBackProgress(progress: number, edge: number): void {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const sub = getTopBackSubscriber();
  if (sub) sub.onProgress(clamped, edge);
}

export function notifyBackCancel(): void {
  const sub = getTopBackSubscriber();
  if (sub) sub.onCancel();
}

if (typeof window !== "undefined") {
  window.__daydeskBackProgress = notifyBackProgress;
  window.__daydeskBackCancel = notifyBackCancel;
}

function isScrollableAtTop(target: EventTarget | null, boundary: HTMLElement): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    const canScroll =
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight + 1;
    if (canScroll && node.scrollTop > 0) {
      return false;
    }
    node = node.parentElement;
  }
  return true;
}

export type UseSheetDragOptions = {
  onClose: () => void;
  sheetRef: RefObject<HTMLElement | null>;
  backdropRef?: RefObject<HTMLElement | null>;
  scrollRef?: RefObject<HTMLElement | null>;
  disabled?: boolean;
  active?: boolean;
};

export function useSheetDrag({
  onClose,
  sheetRef,
  backdropRef,
  scrollRef,
  disabled = false,
  active = true,
}: UseSheetDragOptions) {
  const [isDragging, setIsDragging] = useState(false);
  const onCloseRef = useRef(onClose);
  const disabledRef = useRef(disabled);
  const springRef = useRef<SpringHandle | null>(null);
  const dismissingRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
    disabledRef.current = disabled;
  }, [onClose, disabled]);

  useEffect(() => {
    return () => {
      springRef.current?.cancel();
      springRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!active) {
      dismissingRef.current = false;
      springRef.current?.cancel();
      springRef.current = null;
      return;
    }

    let attachedEl: HTMLElement | null = null;
    let rafId: number | null = null;
    let attachAttempts = 0;
    const MAX_ATTACH_ATTEMPTS = 5;

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lastY = 0;
    let lastTime = 0;
    let velocity = 0;
    let currentDy = 0;
    let startOffsetY = 0;
    let startedOnHandle = false;
    let locked: "none" | "vertical" | "horizontal" = "none";
    let tracking = false;
    let sheetHeight = 0;
    let baseBackdropOpacity = 1;
    let dynamicBackdrop: HTMLElement | null = null;
    let backProgress = 0;
    let backEdge = 0;

    function cancelSpring() {
      springRef.current?.cancel();
      springRef.current = null;
    }

    function getBackdrop(): HTMLElement | null {
      if (backdropRef?.current) return backdropRef.current;
      if (dynamicBackdrop && dynamicBackdrop.isConnected) return dynamicBackdrop;
      if (typeof document !== "undefined") {
        dynamicBackdrop = document.querySelector<HTMLElement>(
          '[data-slot="dialog-overlay"]',
        );
        return dynamicBackdrop;
      }
      return null;
    }

    function freezeAnimations(el: HTMLElement | null) {
      if (el) {
        el.style.animation = "none";
      }
      const bd = getBackdrop();
      if (bd) {
        bd.style.animation = "none";
      }
    }

    function onAnimationEnd(e: AnimationEvent) {
      if (!attachedEl || e.target !== attachedEl) return;
      attachedEl.style.animation = "none";
      const bd = getBackdrop();
      if (bd) {
        bd.style.animation = "none";
      }
    }

    function clearInlineStyles(el: HTMLElement | null, resetAnimation = false) {
      if (el) {
        el.style.transform = "";
        el.style.transition = "";
        if (resetAnimation) el.style.animation = "";
      }
      const bd = getBackdrop();
      if (bd) {
        bd.style.opacity = "";
        bd.style.transition = "";
        if (resetAnimation) bd.style.animation = "";
      }
    }

    function applyDragFrame(el: HTMLElement, dy: number) {
      el.style.animation = "none";
      el.style.transition = "none";
      if (dy >= 0) {
        el.style.transform = `translate3d(0, ${dy}px, 0)`;
        const bd = getBackdrop();
        if (bd) {
          const progress = Math.min(dy / Math.max(sheetHeight, 1), 1);
          bd.style.animation = "none";
          bd.style.transition = "none";
          bd.style.opacity = String(
            Math.max(0, baseBackdropOpacity * (1 - progress * BACKDROP_DIM_FACTOR)),
          );
        }
      } else {
        const resisted = Math.max(-RUBBER_BAND_CAP, -Math.pow(-dy, 0.72));
        el.style.transform = `translate3d(0, ${resisted}px, 0)`;
        const bd = getBackdrop();
        if (bd) {
          bd.style.animation = "none";
          bd.style.transition = "none";
          bd.style.opacity = String(baseBackdropOpacity);
        }
      }
    }

    function applyBackFrame(el: HTMLElement, p: number, edge: number) {
      el.style.animation = "none";
      el.style.transition = "none";
      const edgeShift = (edge === 1 ? -1 : 1) * p * BACK_SHIFT_PX;
      const dropY = p * BACK_DROP_PX;
      const scale = 1 - p * BACK_SCALE_REDUCTION;
      el.style.transform = `translate3d(${edgeShift}px, ${dropY}px, 0) scale(${scale})`;
      const bd = getBackdrop();
      if (bd) {
        bd.style.animation = "none";
        bd.style.transition = "none";
        bd.style.opacity = String(
          Math.max(0, baseBackdropOpacity * (1 - p * BACK_BACKDROP_FADE)),
        );
      }
    }

    function readBackdropOpacity() {
      dynamicBackdrop = null;
      const bd = getBackdrop();
      if (bd) {
        const computed = parseFloat(window.getComputedStyle(bd).opacity);
        baseBackdropOpacity = Number.isFinite(computed) && computed > 0 ? computed : 1;
      } else {
        baseBackdropOpacity = 1;
      }
    }

    const backSubscriber: BackSubscriber = {
      onProgress(p, edge) {
        const el = attachedEl || sheetRef.current;
        if (!el || disabledRef.current || dismissingRef.current || tracking) return;
        if (prefersReducedMotion()) return;
        cancelSpring();
        if (backProgress === 0) {
          readBackdropOpacity();
        }
        backProgress = p;
        backEdge = edge;
        applyBackFrame(el, p, edge);
      },
      onCancel() {
        const el = attachedEl || sheetRef.current;
        if (!el || dismissingRef.current) return;
        const startP = backProgress;
        const edge = backEdge;
        backProgress = 0;
        if (startP <= 0) {
          clearInlineStyles(el, false);
          return;
        }
        cancelSpring();
        springRef.current = animateSpring({
          from: startP,
          to: 0,
          velocity: 0,
          stiffness: SHEET_SNAP_SPRING.stiffness,
          damping: SHEET_SNAP_SPRING.damping,
          precision: 0.002,
          onUpdate: (value) => {
            backProgress = Math.max(0, value);
            applyBackFrame(el, backProgress, edge);
          },
          onComplete: () => {
            springRef.current = null;
            backProgress = 0;
            clearInlineStyles(el, false);
          },
        });
      },
    };
    backSubscribers.add(backSubscriber);

    function onTouchStart(e: TouchEvent) {
      if (disabledRef.current || dismissingRef.current || !attachedEl) return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!t) return;

      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;

      startedOnHandle = Boolean(target.closest("[data-sheet-handle]"));
      if (!startedOnHandle && target.closest(SKIP_DRAG_SELECTOR)) {
        return;
      }

      if (!startedOnHandle) {
        const scroller = scrollRef?.current;
        if (scroller && scroller.contains(target) && scroller.scrollTop > 0) {
          return;
        }
        if (!isScrollableAtTop(target, attachedEl)) {
          return;
        }
      }

      const interruptedSpring = springRef.current !== null;
      if (interruptedSpring) {
        cancelSpring();
        startOffsetY = currentDy;
      } else {
        startOffsetY = 0;
        readBackdropOpacity();
      }
      backProgress = 0;

      startX = t.clientX;
      startY = t.clientY;
      lastY = t.clientY;
      startTime = performance.now();
      lastTime = startTime;
      velocity = 0;
      currentDy = startOffsetY;
      locked = "none";
      tracking = true;
      sheetHeight = attachedEl.getBoundingClientRect().height || window.innerHeight * 0.6;
    }

    function onTouchMove(e: TouchEvent) {
      if (!tracking || !attachedEl || dismissingRef.current) return;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!t) return;

      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (locked === "none") {
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX <= LOCK_THRESHOLD_PX && absY <= LOCK_THRESHOLD_PX) return;

        if (absY > absX) {
          if (
            startOffsetY !== 0 ||
            dy > LOCK_THRESHOLD_PX ||
            (startedOnHandle && dy < -LOCK_THRESHOLD_PX)
          ) {
            if (!startedOnHandle) {
              const scroller = scrollRef?.current;
              if (scroller && scroller.scrollTop > 0) {
                tracking = false;
                return;
              }
            }
            locked = "vertical";
            const activeEl = document.activeElement;
            if (
              activeEl instanceof HTMLElement &&
              activeEl.matches("input, textarea, select, [contenteditable]")
            ) {
              activeEl.blur();
            }
            freezeAnimations(attachedEl);
            setIsDragging(true);
          } else {
            tracking = false;
            return;
          }
        } else {
          locked = "horizontal";
          tracking = false;
          return;
        }
      }

      if (locked !== "vertical") return;

      if (e.cancelable) e.preventDefault();

      const now = performance.now();
      const dt = now - lastTime;
      if (dt > 0) {
        const instantV = (t.clientY - lastY) / dt;
        velocity = velocity * 0.35 + instantV * 0.65;
        lastY = t.clientY;
        lastTime = now;
      }

      currentDy = startOffsetY + dy;
      applyDragFrame(attachedEl, currentDy);
    }

    function finishDrag() {
      if (!tracking || !attachedEl) {
        tracking = false;
        locked = "none";
        return;
      }

      const el = attachedEl;
      const wasVertical = locked === "vertical";
      const dy = currentDy;
      const totalElapsed = Math.max(1, performance.now() - startTime);
      const overallVelocity = (dy - startOffsetY) / totalElapsed;
      const finalVelocity = Math.max(velocity, overallVelocity);
      const velocityPxPerSec = finalVelocity * 1000;

      tracking = false;
      locked = "none";
      setIsDragging(false);

      if (!wasVertical) {
        if (currentDy !== 0) {
          cancelSpring();
          springRef.current = animateSpring({
            from: currentDy,
            to: 0,
            velocity: 0,
            ...SHEET_SNAP_SPRING,
            onUpdate: (value) => {
              currentDy = value;
              applyDragFrame(el, value);
            },
            onComplete: () => {
              springRef.current = null;
              currentDy = 0;
              clearInlineStyles(el, false);
            },
          });
        }
        return;
      }

      const threshold = Math.max(DISMISS_MIN_PX, sheetHeight * DISMISS_RATIO);
      const shouldDismiss =
        !disabledRef.current &&
        (dy >= threshold || (finalVelocity > FLICK_VELOCITY_PX_MS && dy > FLICK_MIN_PX));

      cancelSpring();
      freezeAnimations(el);

      if (shouldDismiss) {
        dismissingRef.current = true;
        haptic("light");
        const targetY = Math.max(sheetHeight, window.innerHeight * 0.5);
        springRef.current = animateSpring({
          from: dy,
          to: targetY,
          velocity: Math.max(0, velocityPxPerSec),
          ...SHEET_DISMISS_SPRING,
          onUpdate: (value) => {
            currentDy = value;
            applyDragFrame(el, value);
          },
          onComplete: () => {
            springRef.current = null;
            dismissingRef.current = false;
            currentDy = 0;
            onCloseRef.current();
          },
        });
        return;
      }

      springRef.current = animateSpring({
        from: dy,
        to: 0,
        velocity: velocityPxPerSec,
        ...SHEET_SNAP_SPRING,
        onUpdate: (value) => {
          currentDy = value;
          applyDragFrame(el, value);
        },
        onComplete: () => {
          springRef.current = null;
          currentDy = 0;
          clearInlineStyles(el, false);
        },
      });
    }

    function attach(el: HTMLElement) {
      attachedEl = el;
      el.addEventListener("animationend", onAnimationEnd);
      el.addEventListener("touchstart", onTouchStart, { passive: true });
      el.addEventListener("touchmove", onTouchMove, { passive: false });
      el.addEventListener("touchend", finishDrag, { passive: true });
      el.addEventListener("touchcancel", finishDrag, { passive: true });
    }

    function tryAttach() {
      if (sheetRef.current) {
        attach(sheetRef.current);
        return;
      }
      if (attachAttempts < MAX_ATTACH_ATTEMPTS) {
        attachAttempts += 1;
        rafId = requestAnimationFrame(() => {
          rafId = null;
          tryAttach();
        });
      }
    }

    tryAttach();

    return () => {
      backSubscribers.delete(backSubscriber);
      cancelSpring();
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (attachedEl) {
        attachedEl.removeEventListener("animationend", onAnimationEnd);
        attachedEl.removeEventListener("touchstart", onTouchStart);
        attachedEl.removeEventListener("touchmove", onTouchMove);
        attachedEl.removeEventListener("touchend", finishDrag);
        attachedEl.removeEventListener("touchcancel", finishDrag);
        clearInlineStyles(attachedEl, true);
      }
      dynamicBackdrop = null;
    };
  }, [active, sheetRef, backdropRef, scrollRef]);

  const handleProps = {
    "data-sheet-handle": "true",
    style: { touchAction: "none" } as CSSProperties,
  };

  return { handleProps, isDragging: active ? isDragging : false };
}
