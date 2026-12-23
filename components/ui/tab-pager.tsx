"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { haptic } from "@/lib/haptics";

export type PagerTab = "today" | "upcoming" | "tracker" | "journal";

const TAB_ORDER: PagerTab[] = ["today", "upcoming", "tracker", "journal"];

type TabPagerProps = {
  activeTab: PagerTab;
  onTabChange: (tab: PagerTab) => void;
  panels: Record<PagerTab, () => ReactNode>;
  prewarm?: boolean;
};

function isIgnoredTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (
    target.closest(
      "[data-swipe-row], .recharts-wrapper, [data-no-pager], input, textarea, select",
    )
  ) {
    return true;
  }
  let el: Element | null = target;
  while (el) {
    if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 1) {
      const style = window.getComputedStyle(el);
      if (style.overflowX === "auto" || style.overflowX === "scroll") {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

function setNavProgress(progress: number) {
  const nav = document.querySelector<HTMLElement>(".mobile-nav");
  if (nav) {
    const slot =
      progress <= 1
        ? progress
        : progress <= 2
          ? 1 + (progress - 1) * 2
          : progress + 1;
    nav.style.setProperty("--pager-progress", String(progress));
    nav.style.setProperty("--pager-slot", String(slot));
  }
}

export function TabPager({
  activeTab,
  onTabChange,
  panels,
  prewarm = false,
}: TabPagerProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);

  const activeIndex = Math.max(0, TAB_ORDER.indexOf(activeTab));
  const [mounted, setMounted] = useState<Set<PagerTab>>(
    () => new Set<PagerTab>(["today", activeTab]),
  );

  // Lazily mount the active tab whenever it changes, and keep it mounted
  useEffect(() => {
    setMounted((prev) => {
      if (prev.has(activeTab)) return prev;
      const next = new Set(prev);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  // Silently warm remaining panes one per idle frame when prewarm is enabled
  useEffect(() => {
    if (!prewarm) return;
    const queue: PagerTab[] = ["upcoming", "tracker", "journal"];
    let cancelled = false;
    let idleId: number | null = null;
    let timerId: number | null = null;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const scheduleNext = () => {
      if (cancelled || queue.length === 0) return;
      const run = () => {
        if (cancelled) return;
        const tab = queue.shift();
        if (!tab) return;
        setMounted((prev) => {
          if (prev.has(tab)) return prev;
          const next = new Set(prev);
          next.add(tab);
          return next;
        });
        scheduleNext();
      };
      if (typeof win.requestIdleCallback === "function") {
        idleId = win.requestIdleCallback(run, { timeout: 600 });
      } else {
        timerId = window.setTimeout(run, 120);
      }
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (idleId !== null && typeof win.cancelIdleCallback === "function") {
        win.cancelIdleCallback(idleId);
      }
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [prewarm]);

  // Sync resting transform and nav pill indicator whenever activeTab changes
  useEffect(() => {
    const track = trackRef.current;
    if (track) {
      track.style.transition =
        "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)";
      track.style.transform = `translate3d(${-activeIndex * 100}%, 0, 0)`;
    }
    setNavProgress(activeIndex);
  }, [activeIndex]);

  useEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return;

    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let dx = 0;
    let axis: "none" | "horizontal" | "vertical" = "none";
    let dragging = false;
    let width = 1;
    let lastMountedNeighbor: PagerTab | null = null;

    const applyFrame = () => {
      rafRef.current = null;
      const pct = -(activeIndex * 100) + (dx / width) * 100;
      track.style.transform = `translate3d(${pct}%, 0, 0)`;
      const rawProgress = activeIndex - dx / width;
      const clamped = Math.max(0, Math.min(TAB_ORDER.length - 1, rawProgress));
      setNavProgress(clamped);
    };

    const onStart = (x: number, y: number, target: EventTarget | null) => {
      if (isIgnoredTarget(target)) {
        dragging = false;
        return;
      }
      startX = x;
      startY = y;
      startTime = performance.now();
      dx = 0;
      axis = "none";
      dragging = true;
      lastMountedNeighbor = null;
      width = viewport.clientWidth || 1;
    };

    const onMove = (x: number, y: number, e: Event) => {
      if (!dragging) return;
      const curDx = x - startX;
      const curDy = y - startY;

      if (axis === "none") {
        if (Math.abs(curDx) < 10 && Math.abs(curDy) < 10) return;
        if (Math.abs(curDx) > Math.abs(curDy) * 1.25) {
          axis = "horizontal";
          track.style.transition = "none";
          track.classList.add("is-dragging");
        } else {
          axis = "vertical";
          dragging = false;
          return;
        }
      }

      if (axis === "horizontal") {
        if (e.cancelable) e.preventDefault();
        // Edge resistance
        if (
          (activeIndex === 0 && curDx > 0) ||
          (activeIndex === TAB_ORDER.length - 1 && curDx < 0)
        ) {
          dx = curDx * 0.25;
        } else {
          dx = curDx;
          // Pre-mount neighbor tab on first swipe toward it
          const neighborIdx = curDx < 0 ? activeIndex + 1 : activeIndex - 1;
          const neighbor = TAB_ORDER[neighborIdx];
          if (neighbor && neighbor !== lastMountedNeighbor) {
            lastMountedNeighbor = neighbor;
            setMounted((prev) => {
              if (prev.has(neighbor)) return prev;
              const next = new Set(prev);
              next.add(neighbor);
              return next;
            });
          }
        }
        if (rafRef.current == null) {
          rafRef.current = window.requestAnimationFrame(applyFrame);
        }
      }
    };

    const onEnd = () => {
      if (!dragging) return;
      dragging = false;
      track.classList.remove("is-dragging");
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      if (axis !== "horizontal") return;
      const elapsed = Math.max(1, performance.now() - startTime);
      const velocity = Math.abs(dx) / elapsed;
      const shouldCommit = Math.abs(dx) > width * 0.22 || velocity > 0.35;

      let nextIndex = activeIndex;
      if (shouldCommit) {
        if (dx < 0 && activeIndex < TAB_ORDER.length - 1) {
          nextIndex = activeIndex + 1;
        } else if (dx > 0 && activeIndex > 0) {
          nextIndex = activeIndex - 1;
        }
      }

      track.style.transition =
        "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)";
      track.style.transform = `translate3d(${-nextIndex * 100}%, 0, 0)`;
      setNavProgress(nextIndex);

      if (nextIndex !== activeIndex) {
        haptic("selection");
        onTabChange(TAB_ORDER[nextIndex]);
      }
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      onStart(e.touches[0].clientX, e.touches[0].clientY, e.target);
    };
    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      onMove(e.touches[0].clientX, e.touches[0].clientY, e);
    };
    const handleTouchEnd = () => onEnd();

    viewport.addEventListener("touchstart", handleTouchStart, { passive: true });
    viewport.addEventListener("touchmove", handleTouchMove, { passive: false });
    viewport.addEventListener("touchend", handleTouchEnd, { passive: true });
    viewport.addEventListener("touchcancel", handleTouchEnd, { passive: true });

    return () => {
      if (rafRef.current != null) window.cancelAnimationFrame(rafRef.current);
      viewport.removeEventListener("touchstart", handleTouchStart);
      viewport.removeEventListener("touchmove", handleTouchMove);
      viewport.removeEventListener("touchend", handleTouchEnd);
      viewport.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, [activeIndex, onTabChange]);

  return (
    <div ref={viewportRef} className="tab-pager-viewport">
      <div
        ref={trackRef}
        className="tab-pager-track"
        style={{ transform: `translate3d(${-activeIndex * 100}%, 0, 0)` }}
      >
        {TAB_ORDER.map((tab) => (
          <section
            key={tab}
            className="tab-pager-slide"
            aria-hidden={tab !== activeTab}
          >
            {mounted.has(tab) ? panels[tab]() : null}
          </section>
        ))}
      </div>
    </div>
  );
}
