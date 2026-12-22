"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import type { Metric } from "@/lib/tracking";
import { haptic } from "@/lib/haptics";

export function QuickHabitsStrip({
  metrics,
  onLog,
}: {
  metrics: Metric[];
  onLog: (metric: Metric) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const syncScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 2);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    syncScroll();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(syncScroll);
    ro.observe(el);
    window.addEventListener("resize", syncScroll);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", syncScroll);
    };
  }, [metrics, syncScroll]);

  function scrollByDir(dir: -1 | 1) {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({
      left: dir * Math.max(140, Math.round(el.clientWidth * 0.72)),
      behavior: "smooth",
    });
  }

  if (!metrics.length) return null;

  return (
    <div className="hydration-band">
      <div className="quick-strip-wrap">
        {canLeft && (
          <div className="quick-fade-edge is-left">
            <button
              type="button"
              className="quick-scroll-btn"
              aria-label="Scroll shortcuts left"
              onClick={() => scrollByDir(-1)}
            >
              <ChevronLeft size={14} strokeWidth={2.4} />
            </button>
          </div>
        )}

        <div
          ref={scrollerRef}
          className="quick-strip-scroller"
          role="group"
          aria-label="Quick log habits"
          onScroll={syncScroll}
        >
          {metrics.map((m) => {
            const isInterval = m.type === "time_interval";
            const isYesNo = m.type === "yes_no";
            return (
              <button
                key={m.id}
                type="button"
                className="water-pill-btn"
                aria-label={`Log ${m.title}`}
                onClick={() => {
                  haptic("light");
                  onLog(m);
                }}
              >
                {isInterval ? (
                  <>
                    <Clock size={13} className="plus-amt" aria-hidden="true" />
                    <span>{m.title}</span>
                  </>
                ) : isYesNo ? (
                  <>
                    <span className="plus-amt" aria-hidden="true">✓</span>
                    <span>{m.title}</span>
                  </>
                ) : (
                  <>
                    <span className="plus-amt" aria-hidden="true">+</span>
                    <span>{m.title}</span>
                    {m.unit && <span className="unit">{m.unit}</span>}
                  </>
                )}
              </button>
            );
          })}
        </div>

        {canRight && (
          <div className="quick-fade-edge is-right">
            <button
              type="button"
              className="quick-scroll-btn"
              aria-label="Scroll shortcuts right"
              onClick={() => scrollByDir(1)}
            >
              <ChevronRight size={14} strokeWidth={2.4} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
