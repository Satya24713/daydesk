"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

const TICK_SPACING = 14;
const RULER_NUM_FMT = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 2,
});

/**
 * Apple iOS Timer / Measure-inspired horizontal ruler-tick slider.
 * Supports touch momentum + scroll-snap, desktop pointer drag-to-scrub,
 * click-to-jump ticks, keyboard arrows, and direct numeric editing.
 */
export function RulerSlider({
  value,
  min = 0,
  max = 2500,
  step = 50,
  majorEvery = 5,
  unit = "",
  label = "Adjust quantity",
  allowNegative = false,
  onChange,
  onCommitOutOfRange,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  majorEvery?: number;
  unit?: string;
  label?: string;
  allowNegative?: boolean;
  onChange: (next: number) => void;
  onCommitOutOfRange?: (next: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startScroll: number;
  }>({ active: false, pointerId: -1, startX: 0, startScroll: 0 });
  const programScrollRef = useRef(false);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickBumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastStepRef = useRef<number>(value);
  const [editingText, setEditingText] = useState(false);
  const [draft, setDraft] = useState("");
  const [tickBump, setTickBump] = useState(false);

  const count = useMemo(
    () => Math.max(1, Math.round((max - min) / step)),
    [min, max, step],
  );
  const ticks = useMemo(
    () =>
      Array.from({ length: count + 1 }, (_, i) => {
        const val = Math.round((min + i * step) * 1000) / 1000;
        const isMajor = i % majorEvery === 0;
        return { index: i, value: val, isMajor };
      }),
    [count, min, step, majorEvery],
  );

  const clampedValue = Math.min(max, Math.max(min, value));
  const valueToScroll = useCallback(
    (v: number) => {
      const idx = Math.round((Math.min(max, Math.max(min, v)) - min) / step);
      return idx * TICK_SPACING;
    },
    [min, max, step],
  );

  useEffect(() => {
    const el = trackRef.current;
    if (!el || dragRef.current.active) return;
    lastStepRef.current = clampedValue;
    const target = valueToScroll(clampedValue);
    if (Math.abs(el.scrollLeft - target) > 2) {
      programScrollRef.current = true;
      el.scrollLeft = target;
      const timer = setTimeout(() => {
        programScrollRef.current = false;
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [clampedValue, valueToScroll]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (tickBumpTimerRef.current) clearTimeout(tickBumpTimerRef.current);
    };
  }, []);

  const triggerTickBump = useCallback(() => {
    setTickBump(true);
    if (tickBumpTimerRef.current) clearTimeout(tickBumpTimerRef.current);
    tickBumpTimerRef.current = setTimeout(() => {
      tickBumpTimerRef.current = null;
      setTickBump(false);
    }, 110);
  }, []);

  const emitFromScroll = useCallback(
    (scrollLeft: number) => {
      const rawIdx = scrollLeft / TICK_SPACING;
      const idx = Math.min(count, Math.max(0, Math.round(rawIdx)));
      const next = Math.round((min + idx * step) * 1000) / 1000;
      if (next !== lastStepRef.current) {
        lastStepRef.current = next;
        triggerTickBump();
        onChange(next);
      }
    },
    [count, min, step, onChange, triggerTickBump],
  );

  function handleScroll() {
    const el = trackRef.current;
    if (!el || programScrollRef.current) return;
    emitFromScroll(el.scrollLeft);
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch") return;
    const el = trackRef.current;
    if (!el) return;
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startScroll: el.scrollLeft,
    };
    el.classList.add("is-dragging");
    el.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const el = trackRef.current;
    if (!drag.active || !el || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    el.scrollLeft = drag.startScroll - dx;
    emitFromScroll(el.scrollLeft);
  }

  function handlePointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const el = trackRef.current;
    if (!drag.active || !el || drag.pointerId !== e.pointerId) return;
    drag.active = false;
    el.classList.remove("is-dragging");
    try {
      el.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already ended.
    }
    const target = valueToScroll(lastStepRef.current);
    programScrollRef.current = true;
    el.scrollTo({ left: target, behavior: "smooth" });
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      programScrollRef.current = false;
    }, 280);
  }

  function jumpTo(nextVal: number) {
    const el = trackRef.current;
    const clamped = Math.min(max, Math.max(min, nextVal));
    lastStepRef.current = clamped;
    triggerTickBump();
    onChange(clamped);
    if (el) {
      programScrollRef.current = true;
      el.scrollTo({ left: valueToScroll(clamped), behavior: "smooth" });
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        programScrollRef.current = false;
      }, 280);
    }
  }

  function commitDraft() {
    setEditingText(false);
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) return;
    if (!allowNegative && parsed < 0) return;
    const rounded = Math.round(parsed * 1000) / 1000;
    const outOfRange = rounded < min || rounded > max;
    if (outOfRange && onCommitOutOfRange) {
      lastStepRef.current = rounded;
      onCommitOutOfRange(rounded);
      onChange(rounded);
      return;
    }
    const next = Math.min(max, Math.max(min, rounded));
    onChange(next);
    lastStepRef.current = next;
    const el = trackRef.current;
    if (el) {
      programScrollRef.current = true;
      el.scrollTo({ left: valueToScroll(next), behavior: "smooth" });
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        programScrollRef.current = false;
      }, 280);
    }
  }

  const formattedVal = RULER_NUM_FMT.format(value);

  return (
    <div className="ruler-slider" aria-label={label}>
      <div className="ruler-readout-wrap">
        {editingText ? (
          <div className="ruler-readout-edit">
            <input
              type="number"
              inputMode="decimal"
              className="ts-hero-input tabular"
              autoFocus
              min={allowNegative ? undefined : 0}
              step="any"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitDraft();
                } else if (e.key === "Escape") {
                  setEditingText(false);
                }
              }}
            />
            {unit && <span className="ts-hero-unit">{unit}</span>}
          </div>
        ) : (
          <button
            type="button"
            className={`ruler-readout-btn tabular ${tickBump ? "is-bump" : ""}`}
            aria-label={`${formattedVal} ${unit}. Tap to type exact value`}
            onClick={() => {
              setDraft(String(value));
              setEditingText(true);
            }}
          >
            <span className="ruler-readout-num">{formattedVal}</span>
            {unit && <span className="ruler-readout-unit">{unit}</span>}
          </button>
        )}
        <span className="ruler-hint">Slide to adjust · tap number to type</span>
      </div>

      <div className="ruler-viewport">
        <div className="ruler-needle" aria-hidden="true" />
        <div
          ref={trackRef}
          className="ruler-track"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={clampedValue}
          aria-valuetext={`${formattedVal} ${unit}`}
          onScroll={handleScroll}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowUp") {
              e.preventDefault();
              jumpTo(clampedValue + step);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
              e.preventDefault();
              jumpTo(clampedValue - step);
            } else if (e.key === "PageUp") {
              e.preventDefault();
              jumpTo(clampedValue + step * majorEvery);
            } else if (e.key === "PageDown") {
              e.preventDefault();
              jumpTo(clampedValue - step * majorEvery);
            } else if (e.key === "Home") {
              e.preventDefault();
              jumpTo(min);
            } else if (e.key === "End") {
              e.preventDefault();
              jumpTo(max);
            }
          }}
        >
          <div className="ruler-spacer" aria-hidden="true" />
          <div className="ruler-ticks">
            {ticks.map((tick) => {
              const active = Math.abs(tick.value - clampedValue) < step * 0.45;
              return (
                <button
                  key={tick.index}
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  className={`ruler-tick ${tick.isMajor ? "is-major" : ""} ${active ? "is-active" : ""}`}
                  style={{ width: `${TICK_SPACING}px` }}
                  onClick={() => jumpTo(tick.value)}
                >
                  <span className="ruler-tick-bar" />
                  {tick.isMajor && (
                    <span className="ruler-tick-label tabular">
                      {RULER_NUM_FMT.format(tick.value)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="ruler-spacer" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
