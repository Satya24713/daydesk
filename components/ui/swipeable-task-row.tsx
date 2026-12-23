"use client";

import { useRef, useState, type ReactNode } from "react";
import { Check, Clock } from "lucide-react";
import { haptic } from "@/lib/haptics";

const SWIPE_THRESHOLD = 72;
const LOCK_DISTANCE = 10;
const MAX_OFFSET = 112;

export function SwipeableTaskRow({
  children,
  done = false,
  disabled = false,
  onSwipeComplete,
  onSwipeSnooze,
}: {
  children: ReactNode;
  done?: boolean;
  disabled?: boolean;
  onSwipeComplete: () => void;
  onSwipeSnooze: () => void;
}) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const activePointerIdRef = useRef<number | null>(null);
  const lockRef = useRef<"x" | "y" | null>(null);
  const crossedThresholdRef = useRef<"left" | "right" | null>(null);
  const offsetXRef = useRef(0);
  const suppressClickRef = useRef(false);

  function clampWithResistance(dx: number): number {
    const abs = Math.abs(dx);
    if (abs <= SWIPE_THRESHOLD) return dx;
    const extra = (abs - SWIPE_THRESHOLD) * 0.35;
    return Math.sign(dx) * Math.min(MAX_OFFSET, SWIPE_THRESHOLD + extra);
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (disabled || (e.pointerType === "mouse" && e.button !== 0)) return;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    activePointerIdRef.current = e.pointerId;
    lockRef.current = null;
    crossedThresholdRef.current = null;
    suppressClickRef.current = false;
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (activePointerIdRef.current !== e.pointerId || disabled) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (!lockRef.current) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_DISTANCE) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        lockRef.current = "y";
        activePointerIdRef.current = null;
        return;
      }
      lockRef.current = "x";
      suppressClickRef.current = true;
      setDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors on synthetic events.
      }
    }

    if (lockRef.current !== "x") return;

    const nextOffset = clampWithResistance(dx);
    offsetXRef.current = nextOffset;
    setOffsetX(nextOffset);

    if (dx >= SWIPE_THRESHOLD) {
      if (crossedThresholdRef.current !== "right") {
        crossedThresholdRef.current = "right";
        haptic("selection");
      }
    } else if (dx <= -SWIPE_THRESHOLD) {
      if (crossedThresholdRef.current !== "left") {
        crossedThresholdRef.current = "left";
        haptic("selection");
      }
    } else {
      crossedThresholdRef.current = null;
    }
  }

  function finishGesture(e: React.PointerEvent<HTMLDivElement>) {
    if (activePointerIdRef.current !== e.pointerId) return;
    const wasLockedX = lockRef.current === "x";
    const crossed = crossedThresholdRef.current;

    activePointerIdRef.current = null;
    lockRef.current = null;
    crossedThresholdRef.current = null;
    setDragging(false);

    if (wasLockedX) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured.
      }
    }

    offsetXRef.current = 0;
    setOffsetX(0);

    if (!wasLockedX || disabled) return;

    if (crossed === "right") {
      haptic("success");
      onSwipeComplete();
    } else if (crossed === "left") {
      haptic("medium");
      onSwipeSnooze();
    }
  }

  function onClickCapture(e: React.MouseEvent<HTMLDivElement>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    }
  }

  const showRightAction = offsetX > 6;
  const showLeftAction = offsetX < -6;
  const rightActive = offsetX >= SWIPE_THRESHOLD - 1;
  const leftActive = offsetX <= -(SWIPE_THRESHOLD - 1);

  return (
    <div data-swipe-row className="relative overflow-hidden select-none">
      {/* Background action layers */}
      {showRightAction && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 flex items-center justify-start pl-4 whitespace-nowrap transition-colors duration-150 ${
            rightActive
              ? "bg-[#16a34a] text-white"
              : "bg-[#dcfce7] text-[#15803d]"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold whitespace-nowrap shrink-0">
            <Check size={16} strokeWidth={2.6} className="shrink-0" />
            <span>{done ? "Reopen" : "Done"}</span>
          </span>
        </div>
      )}

      {showLeftAction && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 flex items-center justify-end whitespace-nowrap transition-colors duration-150 ${
            leftActive
              ? "bg-[#d97706] text-white"
              : "bg-[#fef3c7] text-[#b45309]"
          }`}
        >
          <span
            className="swipe-action-tomorrow"
            style={{
              width: `${Math.max(SWIPE_THRESHOLD, Math.abs(offsetX))}px`,
            }}
          >
            <Clock size={15} strokeWidth={2.4} className="shrink-0" />
            <span className="text-[11px] font-semibold leading-none">Tomorrow</span>
          </span>
        </div>
      )}

      {/* Foreground swipeable card */}
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishGesture}
        onPointerCancel={finishGesture}
        onClickCapture={onClickCapture}
        style={{
          transform: offsetX !== 0 ? `translate3d(${offsetX}px, 0, 0)` : undefined,
          transition: dragging
            ? "none"
            : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
          touchAction: "pan-y",
          willChange: dragging ? "transform" : undefined,
        }}
        className="relative bg-white"
      >
        {children}
      </div>
    </div>
  );
}
