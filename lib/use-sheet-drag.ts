"use client";

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { haptic } from "@/lib/haptics";

const LOCK_THRESHOLD_PX = 4;
const DISMISS_MIN_PX = 110;
const DISMISS_RATIO = 0.32;
const FLICK_VELOCITY_PX_MS = 0.65;
const FLICK_MIN_PX = 48;
const DISMISS_DURATION_MS = 200;
const SPRING_DURATION_MS = 280;
const DISMISS_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const SPRING_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const RUBBER_BAND_CAP = 18;
const BACKDROP_DIM_FACTOR = 0.75;

const SKIP_DRAG_SELECTOR = "input, textarea, select, [data-no-sheet-drag]";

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
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const springTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissingRef = useRef(false);

  onCloseRef.current = onClose;
  disabledRef.current = disabled;

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
      if (springTimerRef.current) clearTimeout(springTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!active) {
      dismissingRef.current = false;
      setIsDragging(false);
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
    let startedOnHandle = false;
    let locked: "none" | "vertical" | "horizontal" = "none";
    let tracking = false;
    let sheetHeight = 0;
    let baseBackdropOpacity = 1;
    let dynamicBackdrop: HTMLElement | null = null;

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

      if (springTimerRef.current) {
        clearTimeout(springTimerRef.current);
        springTimerRef.current = null;
      }

      dynamicBackdrop = null;
      const bd = getBackdrop();
      if (bd) {
        const computed = parseFloat(window.getComputedStyle(bd).opacity);
        baseBackdropOpacity = Number.isFinite(computed) && computed > 0 ? computed : 1;
      } else {
        baseBackdropOpacity = 1;
      }

      startX = t.clientX;
      startY = t.clientY;
      lastY = t.clientY;
      startTime = performance.now();
      lastTime = startTime;
      velocity = 0;
      currentDy = 0;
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
          if (dy > LOCK_THRESHOLD_PX || (startedOnHandle && dy < -LOCK_THRESHOLD_PX)) {
            if (!startedOnHandle) {
              const scroller = scrollRef?.current;
              if (scroller && scroller.scrollTop > 0) {
                tracking = false;
                return;
              }
            }
            locked = "vertical";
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

      currentDy = dy;
      applyDragFrame(attachedEl, dy);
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
      const overallVelocity = dy / totalElapsed;
      const finalVelocity = Math.max(velocity, overallVelocity);

      tracking = false;
      locked = "none";
      setIsDragging(false);

      if (!wasVertical) return;

      const threshold = Math.max(DISMISS_MIN_PX, sheetHeight * DISMISS_RATIO);
      const shouldDismiss =
        !disabledRef.current &&
        (dy >= threshold || (finalVelocity > FLICK_VELOCITY_PX_MS && dy > FLICK_MIN_PX));

      if (shouldDismiss) {
        dismissingRef.current = true;
        haptic("light");
        freezeAnimations(el);
        el.style.transition = `transform ${DISMISS_DURATION_MS}ms ${DISMISS_EASE}`;
        el.style.transform = "translate3d(0, 100%, 0)";
        const bd = getBackdrop();
        if (bd) {
          bd.style.transition = `opacity ${DISMISS_DURATION_MS}ms ${DISMISS_EASE}`;
          bd.style.opacity = "0";
        }
        if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = setTimeout(() => {
          dismissTimerRef.current = null;
          dismissingRef.current = false;
          onCloseRef.current();
        }, DISMISS_DURATION_MS);
        return;
      }

      freezeAnimations(el);
      el.style.transition = `transform ${SPRING_DURATION_MS}ms ${SPRING_EASE}`;
      el.style.transform = "translate3d(0, 0, 0)";
      const bd = getBackdrop();
      if (bd) {
        bd.style.transition = `opacity ${SPRING_DURATION_MS}ms ${SPRING_EASE}`;
        bd.style.opacity = String(baseBackdropOpacity);
      }
      if (springTimerRef.current) clearTimeout(springTimerRef.current);
      springTimerRef.current = setTimeout(() => {
        springTimerRef.current = null;
        clearInlineStyles(el, false);
      }, SPRING_DURATION_MS + 20);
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

  return { handleProps, isDragging };
}
