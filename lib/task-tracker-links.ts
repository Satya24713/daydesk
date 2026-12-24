export const TASK_TRACKER_LINKS_KEY = "daydesk_task_tracker_links";

let cachedLinks: Record<string, string> | null = null;

let hydratedLinks: Record<string, string> | null = null;
let cachedRaw: string | null = null;

function sanitizeTaskTrackerLinks(input: unknown): Record<string, string> {
  const clean: Record<string, string> = Object.create(null);
  if (input && typeof input === "object" && !Array.isArray(input)) {
    for (const [k, v] of Object.entries(input)) {
      if (typeof v === "string" && v) clean[k] = v;
    }
  }
  return clean;
}


export function hydrateTaskTrackerLinks(links: unknown): Record<string, string> {
  const clean = sanitizeTaskTrackerLinks(links);
  hydratedLinks = clean;
  return { ...clean };
}

export function readLegacyLocalStorageTaskTrackerLinks(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TASK_TRACKER_LINKS_KEY);
    if (!raw) return {};
    return { ...sanitizeTaskTrackerLinks(JSON.parse(raw)) };
  } catch {
    return {};
  }
}

export function clearLegacyLocalStorageTaskTrackerLinks(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TASK_TRACKER_LINKS_KEY);
    cachedRaw = null;
    cachedLinks = null;
  } catch {
    // Ignore storage restriction errors.
  }
}

export function loadTaskTrackerLinks(): Record<string, string> {
  if (hydratedLinks !== null) {
    return { ...hydratedLinks };
  }
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TASK_TRACKER_LINKS_KEY);
    if (!raw) {
      cachedRaw = null;
      cachedLinks = {};
      return {};
    }
    if (cachedLinks && raw === cachedRaw) {
      return { ...cachedLinks };
    }
    const clean = sanitizeTaskTrackerLinks(JSON.parse(raw));
    cachedRaw = raw;
    cachedLinks = clean;
    return { ...clean };
  } catch {
    return {};
  }
}

export function getLinkedTrackerId(taskId: string): string {
  if (!taskId) return "";
  const map = loadTaskTrackerLinks();
  return Object.prototype.hasOwnProperty.call(map, taskId) ? map[taskId] : "";
}

export function setLinkedTrackerId(taskId: string, metricId: string): void {
  if (!taskId) return;
  const map = loadTaskTrackerLinks();
  if (metricId) {
    map[taskId] = metricId;
  } else {
    delete map[taskId];
  }
  if (hydratedLinks !== null) {
    hydratedLinks = { ...map };
    return;
  }
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(map);
    window.localStorage.setItem(TASK_TRACKER_LINKS_KEY, serialized);
    cachedRaw = serialized;
    cachedLinks = { ...map };
  } catch {
    // Ignore storage quota or restriction errors.
  }
}

export function replaceTaskTrackerLinks(links: unknown): void {
  const clean = sanitizeTaskTrackerLinks(links);
  if (hydratedLinks !== null) {
    hydratedLinks = { ...clean };
    return;
  }
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(clean);
    window.localStorage.setItem(TASK_TRACKER_LINKS_KEY, serialized);
    cachedRaw = serialized;
    cachedLinks = { ...clean };
  } catch {
    // Ignore storage quota or restriction errors.
  }
}
