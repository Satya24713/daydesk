import { readStorage, writeStorage } from "./storage";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "daydesk.theme";

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#e8dfd2",
  dark: "#14100d",
};

export function readThemePreference(): ThemePreference {
  const raw = readStorage(THEME_STORAGE_KEY);
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "light";
}

export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === "dark") return "dark";
  if (pref === "light") return "light";
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "light";
}

export function applyTheme(pref: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(pref);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.theme = resolved;
    root.dataset.themePref = pref;
    root.classList.toggle("dark", resolved === "dark");
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    meta.content = THEME_COLORS[resolved];
    if (typeof window !== "undefined") {
      window.AndroidBridge?.setSystemTheme?.(resolved);
    }
  }
  return resolved;
}

export function saveThemePreference(pref: ThemePreference): ResolvedTheme {
  writeStorage(THEME_STORAGE_KEY, pref);
  const resolved = applyTheme(pref);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("daydesk:themechange", { detail: { pref, resolved } }),
    );
  }
  return resolved;
}
