"use client";

import { useEffect, useState, type CSSProperties } from "react";

export type VisualViewportState = {
  /** Style overrides anchoring a fixed overlay to the visible viewport. */
  style: CSSProperties | undefined;
  /** True when the software keyboard is visibly shrinking the viewport. */
  keyboardOpen: boolean;
};

/**
 * Tracks window.visualViewport so fixed bottom sheets stay anchored flush above
 * the Android/iOS software keyboard with zero gap and no header clipping.
 */
export function useVisualViewport(): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>({
    style: undefined,
    keyboardOpen: false,
  });

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    let rafId: number | null = null;
    const sync = () => {
      rafId = null;
      const height = Math.round(vv.height);
      const top = Math.round(vv.offsetTop);
      const keyboardOpen = window.innerHeight - height > 100;
      setState({
        keyboardOpen,
        style: keyboardOpen
          ? {
              top: `${top}px`,
              bottom: "auto",
              height: `${height}px`,
            }
          : undefined,
      });
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(sync);
    };

    sync();
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("orientationchange", schedule);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("orientationchange", schedule);
    };
  }, []);

  return state;
}
