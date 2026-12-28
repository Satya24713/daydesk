"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metric } from "@/lib/tracking";
import { haptic } from "@/lib/haptics";
import { TrackerIcon } from "./tracker-icon-picker";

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
          <button
            type="button"
            className="quick-scroll-btn"
            aria-label="Scroll shortcuts left"
            onClick={() => scrollByDir(-1)}
          >
            <ChevronLeft size={14} strokeWidth={2.4} />
          </button>
        )}

        <div
          ref={scrollerRef}
          className={`quick-strip-scroller ${canLeft ? "has-fade-left" : ""} ${canRight ? "has-fade-right" : ""}`}
          role="group"
          aria-label="Quick log habits"
          onScroll={syncScroll}
        >
          {metrics.map((m) => {
            const showUnit =
              m.type !== "time_interval" && m.type !== "yes_no" && Boolean(m.unit);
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
                <span className="plus-amt inline-flex items-center justify-center" aria-hidden="true">
                  <TrackerIcon icon={m.icon} metric={m} size={14} />
                </span>
                <span>{m.title}</span>
                {showUnit && <span className="unit">{m.unit}</span>}
              </button>
            );
          })}
        </div>

        {canRight && (
          <button
            type="button"
            className="quick-scroll-btn"
            aria-label="Scroll shortcuts right"
            onClick={() => scrollByDir(1)}
          >
            <ChevronRight size={14} strokeWidth={2.4} />
          </button>
        )}
      </div>
    </div>
  );
}
