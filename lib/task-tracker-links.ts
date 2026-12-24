export const TASK_TRACKER_LINKS_KEY = "daydesk_task_tracker_links";

let cachedLinks: Record<string, string> | null = null;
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

export function loadTaskTrackerLinks(): Record<string, string> {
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
  if (typeof window === "undefined" || !taskId) return;
  try {
    const map = loadTaskTrackerLinks();
    if (metricId) {
      map[taskId] = metricId;
    } else {
      delete map[taskId];
    }
    const serialized = JSON.stringify(map);
    window.localStorage.setItem(TASK_TRACKER_LINKS_KEY, serialized);
    cachedRaw = serialized;
    cachedLinks = { ...map };
  } catch {
    // Ignore storage quota or restriction errors.
  }
}

export function replaceTaskTrackerLinks(links: unknown): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeTaskTrackerLinks(links);
    const serialized = JSON.stringify(clean);
    window.localStorage.setItem(TASK_TRACKER_LINKS_KEY, serialized);
    cachedRaw = serialized;
    cachedLinks = { ...clean };
  } catch {
    // Ignore storage quota or restriction errors.
  }
}
