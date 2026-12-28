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
const HAPTICS_STORAGE_KEY = "daydesk_haptics_enabled";

let lastHapticAt = 0;
let lastSelectionAt = 0;
let cachedHapticsEnabled: boolean | null = null;

export function readHapticsEnabled(): boolean {
  if (cachedHapticsEnabled !== null) return cachedHapticsEnabled;
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(HAPTICS_STORAGE_KEY);
    cachedHapticsEnabled = raw !== "0" && raw !== "false";
    return cachedHapticsEnabled;
  } catch {
    return true;
  }
}

export function saveHapticsEnabled(enabled: boolean): void {
  cachedHapticsEnabled = enabled;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HAPTICS_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function haptic(style: HapticStyle = "light"): void {
  if (typeof window === "undefined") return;
  if (!readHapticsEnabled()) return;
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
