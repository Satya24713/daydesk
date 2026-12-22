export type HapticStyle =
  | "light"
  | "tap"
  | "selection"
  | "medium"
  | "success"
  | "warning";

const INTERACTIVE_SELECTOR =
  'button, [role="button"], [role="tab"], [role="option"], input[type="checkbox"], a';
const GLOBAL_HAPTIC_DEBOUNCE_MS = 150;
const SELECTION_MIN_INTERVAL_MS = 22;

let lastHapticAt = 0;
let lastSelectionAt = 0;

export function haptic(style: HapticStyle = "light"): void {
  if (typeof window === "undefined") return;
  const now = Date.now();
  if (style === "selection") {
    if (now - lastSelectionAt < SELECTION_MIN_INTERVAL_MS) return;
    lastSelectionAt = now;
  }
  lastHapticAt = now;
  try {
    window.AndroidBridge?.haptic?.(style);
  } catch {
    // Ignore bridge errors when running outside Android WebView.
  }
}

export function initGlobalHaptics(): () => void {
  if (typeof document === "undefined") return () => {};

  const onPointerDown = (e: PointerEvent) => {
    const target = e.target as Element | null;
    if (!target || typeof target.closest !== "function") return;
    const interactive = target.closest(INTERACTIVE_SELECTOR);
    if (!interactive) return;
    if (
      interactive.hasAttribute("disabled") ||
      interactive.getAttribute("aria-disabled") === "true"
    ) {
      return;
    }
    if (
      interactive.closest("[data-no-haptic]") ||
      interactive.closest('[data-haptic="custom"]')
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastHapticAt < GLOBAL_HAPTIC_DEBOUNCE_MS) return;
    haptic("light");
  };

  document.addEventListener("pointerdown", onPointerDown, { passive: true });
  return () => {
    document.removeEventListener("pointerdown", onPointerDown);
  };
}
