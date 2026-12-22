export const TASK_TRACKER_LINKS_KEY = "daydesk_task_tracker_links";

export function loadTaskTrackerLinks(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TASK_TRACKER_LINKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

export function getLinkedTrackerId(taskId: string): string {
  return loadTaskTrackerLinks()[taskId] || "";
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
    window.localStorage.setItem(TASK_TRACKER_LINKS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or restriction errors.
  }
}
