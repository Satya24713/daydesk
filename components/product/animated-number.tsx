"use client";

import { useEffect, useRef, useState } from "react";
import { MOTION_DURATION, prefersReducedMotion } from "@/lib/motion";

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Smoothly interpolates numeric readouts whenever `value` changes
 * (e.g. Day → Week → Month → Year switches in Tracker or momentum %).
 * Uses tabular numerals so digits never jitter horizontally while rolling.
 */
export function AnimatedNumber({
  value,
  decimals = 2,
  duration = MOTION_DURATION.numberRoll,
  fallback = "—",
  className,
}: {
  value: number | null;
  decimals?: number;
  duration?: number;
  fallback?: string;
  className?: string;
}) {
  const [display, setDisplay] = useState<number | null>(value);
  const currentRef = useRef<number | null>(value);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (value === null || !Number.isFinite(value)) {
      currentRef.current = value;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setDisplay(value);
      });
      return () => {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }

    const from =
      currentRef.current !== null && Number.isFinite(currentRef.current)
        ? currentRef.current
        : 0;
    const to = value;

    if (from === to || prefersReducedMotion()) {
      currentRef.current = to;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setDisplay(to);
      });
      return () => {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }

    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / duration);
      const eased = easeOutCubic(t);
      const next = from + (to - from) * eased;
      currentRef.current = next;
      setDisplay(t < 1 ? Math.round(next) || 0 : to);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        currentRef.current = to;
      }
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [value, duration]);

  const text = (() => {
    if (display === null || !Number.isFinite(display)) return fallback;
    const scale = 10 ** decimals;
    const formatted =
      decimals === 0 || Number.isInteger(display)
        ? Math.round(display) || 0
        : Math.round(display * scale) / scale;
    return new Intl.NumberFormat(undefined, {
      maximumFractionDigits: Number.isInteger(formatted) ? 0 : decimals,
    }).format(formatted);
  })();

  const classes = ["tabular", "tabular-nums", className]
    .filter(Boolean)
    .join(" ");

  return <span className={classes}>{text}</span>;
}
