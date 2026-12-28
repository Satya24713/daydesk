"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { haptic } from "@/lib/haptics";
import { prefersReducedMotion } from "@/lib/motion";

const LOCK_DISTANCE = 10;
const STRIKE_FULL_DISTANCE = 136;
const STRIKE_ARM_RATIO = 0.58;
const STRIKE_COMMIT_MS = 220;

function clearMultiLineStrikeOverlay(container: HTMLElement | null, titleSelector: string) {
  if (!container) return;
  const titleEl = container.querySelector<HTMLElement>(titleSelector);
  if (!titleEl) return;
  titleEl.querySelector(".strike-lines-overlay")?.remove();
  titleEl.removeAttribute("data-multiline-strike");
}

function syncMultiLineStrikeOverlay(
  container: HTMLElement | null,
  titleSelector: string,
  progressVar: "--strike-p" | "--sub-strike-p",
) {
  if (!container) return;
  const titleEl = container.querySelector<HTMLElement>(titleSelector);
  if (!titleEl) return;

  titleEl.querySelector(".strike-lines-overlay")?.remove();
  titleEl.removeAttribute("data-multiline-strike");

  const titleRect = titleEl.getBoundingClientRect();
  if (titleRect.width <= 0 || titleRect.height <= 0) return;

  const range = document.createRange();
  range.selectNodeContents(titleEl);
  const rawRects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 1 && r.height > 1,
  );
  if (rawRects.length === 0) return;

  type LineBox = { left: number; right: number; top: number; bottom: number };
  const lines: LineBox[] = [];
  for (const r of rawRects) {
    const existing = lines.find((l) => Math.abs(l.top - r.top) <= 4);
    if (existing) {
      existing.left = Math.min(existing.left, r.left);
      existing.right = Math.max(existing.right, r.right);
      existing.top = Math.min(existing.top, r.top);
      existing.bottom = Math.max(existing.bottom, r.bottom);
    } else {
      lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
  }
  lines.sort((a, b) => a.top - b.top);

  const totalWidth = lines.reduce((sum, l) => sum + (l.right - l.left), 0);
  if (totalWidth <= 0) return;

  const overlay = document.createElement("span");
  overlay.className = "strike-lines-overlay";
  overlay.setAttribute("aria-hidden", "true");

  let acc = 0;
  for (const line of lines) {
    const w = line.right - line.left;
    const h = line.bottom - line.top;
    const segStart = acc / totalWidth;
    const segSpan = Math.max(0.001, w / totalWidth);
    acc += w;

    const bar = document.createElement("span");
    bar.className = "strike-line-seg";
    bar.style.left = `${line.left - titleRect.left}px`;
    // Match native text-decoration: line-through vertical baseline (zero downward shift on reopen)
    bar.style.top = `${line.top - titleRect.top + h * 0.485}px`;
    bar.style.width = `${w}px`;
    bar.style.setProperty("--seg-start", String(segStart));
    bar.style.setProperty("--seg-span", String(segSpan));
    bar.style.setProperty("--seg-src", `var(${progressVar}, 0)`);
    overlay.appendChild(bar);
  }

  titleEl.setAttribute("data-multiline-strike", "true");
  titleEl.appendChild(overlay);
}

function useStrikeSwipe<T extends HTMLElement>({
  containerRef,
  done,
  disabled,
  fullDistance,
  commitMs,
  titleSelector,
  progressVar,
  stopPropagation = false,
  ignoreSelector = "a, button, input, textarea, form",
  onCommit,
}: {
  containerRef: RefObject<T | null>;
  done: boolean;
  disabled: boolean;
  fullDistance: number;
  commitMs: number;
  titleSelector: string;
  progressVar: "--strike-p" | "--sub-strike-p";
  stopPropagation?: boolean;
  ignoreSelector?: string;
  onCommit: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [strikeProgress, setStrikeProgress] = useState<number | null>(null);
  const [armed, setArmed] = useState(false);
  const [committing, setCommitting] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const activePointerIdRef = useRef<number | null>(null);
  const lockRef = useRef<"x" | "y" | null>(null);
  const armedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const commitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (commitTimerRef.current != null) {
        window.clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
      clearMultiLineStrikeOverlay(el, titleSelector);
    };
  }, [containerRef, titleSelector]);

  function onPointerDown(e: React.PointerEvent<T>) {
    if (disabled || committing || (e.pointerType === "mouse" && e.button !== 0)) return;
    if ((e.target as HTMLElement).closest(ignoreSelector)) return;
    if (stopPropagation) e.stopPropagation();
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    activePointerIdRef.current = e.pointerId;
    lockRef.current = null;
    armedRef.current = false;
    suppressClickRef.current = false;
  }

  function onPointerMove(e: React.PointerEvent<T>) {
    if (activePointerIdRef.current !== e.pointerId || disabled || committing) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (!lockRef.current) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_DISTANCE) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        lockRef.current = "y";
        activePointerIdRef.current = null;
        return;
      }
      // Pending items slide left-to-right to strike; completed items slide right-to-left to erase.
      if ((!done && dx < 0) || (done && dx > 0)) {
        lockRef.current = "y";
        activePointerIdRef.current = null;
        return;
      }
      lockRef.current = "x";
      suppressClickRef.current = true;
      syncMultiLineStrikeOverlay(containerRef.current, titleSelector, progressVar);
      setDragging(true);
      if (stopPropagation) e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors on synthetic events.
      }
    }

    if (lockRef.current !== "x") return;
    if (stopPropagation) e.stopPropagation();

    const travel = done ? Math.max(0, -dx) : Math.max(0, dx);
    const ratio = Math.max(0, Math.min(1, travel / fullDistance));
    setStrikeProgress(done ? 1 - ratio : ratio);

    const isNowArmed = ratio >= STRIKE_ARM_RATIO;
    if (isNowArmed !== armedRef.current) {
      armedRef.current = isNowArmed;
      setArmed(isNowArmed);
      if (isNowArmed) haptic("selection");
    }
  }

  function finishGesture(e: React.PointerEvent<T>) {
    if (activePointerIdRef.current !== e.pointerId) return;
    const wasLockedX = lockRef.current === "x";
    const wasArmed = armedRef.current;

    activePointerIdRef.current = null;
    lockRef.current = null;
    armedRef.current = false;
    setDragging(false);

    if (wasLockedX) {
      if (stopPropagation) e.stopPropagation();
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured.
      }
    }

    if (!wasLockedX || disabled || !wasArmed) {
      setArmed(false);
      setStrikeProgress(null);
      clearMultiLineStrikeOverlay(containerRef.current, titleSelector);
      return;
    }

    haptic(done ? "light" : "success");

    if (prefersReducedMotion()) {
      setArmed(false);
      setStrikeProgress(null);
      clearMultiLineStrikeOverlay(containerRef.current, titleSelector);
      onCommit();
      return;
    }

    if (commitTimerRef.current != null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    setCommitting(true);
    setStrikeProgress(done ? 0 : 1);
    commitTimerRef.current = window.setTimeout(() => {
      commitTimerRef.current = null;
      setCommitting(false);
      setArmed(false);
      setStrikeProgress(null);
      clearMultiLineStrikeOverlay(containerRef.current, titleSelector);
      onCommit();
    }, commitMs);
  }

  function onClickCapture(e: React.MouseEvent<T>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    }
  }

  return {
    dragging,
    armed,
    committing,
    isStriking: dragging || committing,
    activeStrikeValue: strikeProgress ?? (done ? 1 : 0),
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: finishGesture,
      onPointerCancel: finishGesture,
      onClickCapture,
    },
  };
}

export function SwipeableTaskRow({
  children,
  done = false,
  disabled = false,
  expanded = false,
  onSwipeComplete,
}: {
  children: ReactNode;
  done?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  onSwipeComplete: () => void;
  onSwipeSnooze?: () => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const { dragging, armed, committing, isStriking, activeStrikeValue, handlers } =
    useStrikeSwipe<HTMLDivElement>({
      containerRef: rowRef,
      done,
      disabled,
      fullDistance: STRIKE_FULL_DISTANCE,
      commitMs: STRIKE_COMMIT_MS,
      titleSelector: ".task-title",
      progressVar: "--strike-p",
      ignoreSelector: "a, button, input, textarea, form, .task-expand-wrap",
      onCommit: onSwipeComplete,
    });

  return (
    <div
      ref={rowRef}
      data-swipe-row
      data-expanded={expanded ? "true" : undefined}
      data-striking={isStriking ? "true" : undefined}
      data-strike-dragging={dragging ? "true" : undefined}
      data-strike-armed={armed ? "true" : undefined}
      data-strike-committing={committing ? "true" : undefined}
      className="relative select-none"
      style={
        {
          "--strike-p": String(activeStrikeValue),
          pointerEvents: committing ? "none" : undefined,
        } as CSSProperties
      }
    >
      <div
        {...handlers}
        style={{ touchAction: "pan-y" }}
        className="swipe-card-fg relative rounded-[20px]"
      >
        {children}
      </div>
    </div>
  );
}

const SUBTASK_STRIKE_FULL_DISTANCE = 112;
const SUBTASK_STRIKE_COMMIT_MS = 150;

export function SwipeableSubtaskRow({
  children,
  done = false,
  disabled = false,
  className = "",
  style,
  onSwipeToggle,
}: {
  children: ReactNode;
  done?: boolean;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  onSwipeToggle: () => void;
}) {
  const itemRef = useRef<HTMLLIElement>(null);
  const { dragging, armed, committing, isStriking, activeStrikeValue, handlers } =
    useStrikeSwipe<HTMLLIElement>({
      containerRef: itemRef,
      done,
      disabled,
      fullDistance: SUBTASK_STRIKE_FULL_DISTANCE,
      commitMs: SUBTASK_STRIKE_COMMIT_MS,
      titleSelector: ".subtask-title",
      progressVar: "--sub-strike-p",
      stopPropagation: true,
      onCommit: onSwipeToggle,
    });

  return (
    <li
      ref={itemRef}
      data-swipe-subtask
      data-sub-striking={isStriking ? "true" : undefined}
      data-sub-strike-dragging={dragging ? "true" : undefined}
      data-sub-strike-armed={armed ? "true" : undefined}
      className={className}
      style={
        {
          ...style,
          "--sub-strike-p": String(activeStrikeValue),
          touchAction: "pan-y",
          pointerEvents: committing ? "none" : undefined,
        } as CSSProperties
      }
      {...handlers}
    >
      {children}
    </li>
  );
}
