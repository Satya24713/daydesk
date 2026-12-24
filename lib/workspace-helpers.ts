import {
  dayKey,
  fromZonedInput,
  relativeTaskDate,
  safeTimeZone,
  zonedInput,
} from "./dates.ts";
import { priorityRank, tagColors, taskVisibleOnView } from "./task-display.ts";
import type { Journal, Task } from "./types";

export const HORIZONS = ["all", "7days", "unscheduled"] as const;
export type Horizon = (typeof HORIZONS)[number];
export type View = "today" | "upcoming" | "tracker" | "journal";
export type SortMode = string;

export const MAX_ATTACHED_MEMORIES = 20;
export const MAX_ATTACHED_IMAGES = 4;
export const MODEL_STORAGE_KEY = "daydesk:selected-model";

export interface TodayGroup {
  key: string;
  label: string;
  overdue: boolean;
  items: Task[];
}

export interface UpcomingGroup {
  label: string;
  relative: string;
  items: Task[];
}

export function loadSavedModel(): string {
  if (typeof window === "undefined") return "auto";
  try {
    return window.localStorage.getItem(MODEL_STORAGE_KEY) || "auto";
  } catch {
    return "auto";
  }
}

export function createBusyLock() {
  const active = new Set<string>();
  return {
    acquire: (id: string) => {
      if (active.has(id)) return false;
      active.add(id);
      return true;
    },
    release: (id: string) => {
      active.delete(id);
    },
  };
}

export function createLoadedTracker() {
  let populated = false;
  return {
    mark: () => {
      populated = true;
    },
    isPopulated: () => populated,
  };
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      // Fall through to legacy selection copy for restricted WebViews.
      console.debug("Navigator clipboard unavailable; falling back to legacy copy", err);
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function computeTagMeta(tasks: Task[]) {
  const tags = Array.from(
    new Set(tasks.map((t) => t.tag).filter(Boolean)),
  ).sort();
  const tagColorMap = new Map(tags.map((t) => [t, tagColors(t, tags)]));
  const pendingTagCounts = new Map<string, number>();
  for (const task of tasks) {
    if (!task.done && task.tag) {
      pendingTagCounts.set(task.tag, (pendingTagCounts.get(task.tag) || 0) + 1);
    }
  }
  return { tags, tagColorMap, pendingTagCounts };
}

export function filterAndSortTasks({
  tasks,
  view,
  tag,
  sort,
  tz,
  today,
  calendarDate,
}: {
  tasks: Task[];
  view: View;
  tag: string;
  sort: SortMode;
  tz: string;
  today: string;
  calendarDate: string;
}) {
  const todayTasks: Task[] = [];
  const selected: Task[] = [];
  const overdueTasks: Task[] = [];
  let completed = 0;
  let pending = 0;

  for (const task of tasks) {
    const dueDay = task.due_at ? dayKey(task.due_at, tz) : "";
    const isDone = !!task.done;
    if (dueDay === today) {
      todayTasks.push(task);
      if (isDone) completed++;
      else pending++;
    }
    if (taskVisibleOnView(view, dueDay, isDone, today, calendarDate)) {
      selected.push(task);
      if (!isDone && dueDay && dueDay < today) {
        overdueTasks.push(task);
      }
    }
  }
  const progress = todayTasks.length
    ? Math.round((completed / todayTasks.length) * 100)
    : 0;

  const parseDueMs = (dueAt: string | null | undefined) => {
    if (!dueAt) return Number.POSITIVE_INFINITY;
    const ms = Date.parse(dueAt);
    return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
  };
  const parseCreatedMs = (createdAt: string | null | undefined) => {
    if (!createdAt) return 0;
    const ms = Date.parse(createdAt);
    return Number.isFinite(ms) ? ms : 0;
  };
  const dueMs = new Map<string, number>();
  const createdMs = new Map<string, number>();
  const filtered = selected.filter((t) => !tag || t.tag === tag);
  for (const t of filtered) {
    dueMs.set(t.id, parseDueMs(t.due_at));
    createdMs.set(t.id, parseCreatedMs(t.created_at));
  }
  filtered.sort((a, b) => {
    const aDue = dueMs.get(a.id)!;
    const bDue = dueMs.get(b.id)!;
    if (sort === "priority") {
      return (
        priorityRank(a.priority) - priorityRank(b.priority) ||
        aDue - bDue ||
        (a.due_at || "z").localeCompare(b.due_at || "z")
      );
    }
    if (sort === "newest") {
      return (
        createdMs.get(b.id)! - createdMs.get(a.id)! ||
        aDue - bDue ||
        (a.due_at || "z").localeCompare(b.due_at || "z")
      );
    }
    return (
      aDue - bDue ||
      (a.due_at || "z").localeCompare(b.due_at || "z") ||
      priorityRank(a.priority) - priorityRank(b.priority)
    );
  });

  return {
    todayTasks,
    completed,
    pending,
    progress,
    selected,
    filtered,
    overdueTasks,
  };
}

export function groupTodayTasks({
  tasks,
  sort,
  tz,
  today,
  now,
}: {
  tasks: Task[];
  sort: SortMode;
  tz: string;
  today: string;
  now: Date;
}): TodayGroup[] {
  const map = new Map<string, TodayGroup>();
  if (sort === "newest") {
    return tasks.length
      ? [{ key: "__newest__", label: "Newest first", overdue: false, items: tasks }]
      : [];
  }
  if (sort === "priority") {
    const labels: Record<Task["priority"], string> = {
      high: "High priority",
      normal: "Medium priority",
      low: "Low priority",
    };
    for (const task of tasks) {
      const key = task.priority;
      const existing = map.get(key);
      if (existing) existing.items.push(task);
      else map.set(key, { key, label: labels[key], overdue: false, items: [task] });
    }
    return [...map.values()];
  }
  for (const task of tasks) {
    const overdue = !!(
      task.due_at &&
      !task.done &&
      dayKey(task.due_at, tz) < today
    );
    const label = task.due_at
      ? `${overdue ? "Overdue · " : ""}${relativeTaskDate(task.due_at, tz, false, now)}`
      : "";
    const key = label || "__anytime__";
    const existing = map.get(key);
    if (existing) {
      existing.items.push(task);
    } else {
      map.set(key, { key, label, overdue, items: [task] });
    }
  }
  return [...map.values()];
}

export function filterUpcomingTasks({
  tasks,
  view,
  calendarDate,
  horizon,
  tz,
  now,
}: {
  tasks: Task[];
  view: View;
  calendarDate: string;
  horizon: Horizon;
  tz: string;
  now: Date;
}): Task[] {
  if (view !== "upcoming" || calendarDate) return tasks;
  if (horizon === "unscheduled") return tasks.filter((t) => !t.due_at);
  if (horizon === "7days") {
    const limitDate = new Date(now.getTime() + 7 * 86400000);
    const limitKey = dayKey(limitDate, tz);
    return tasks.filter((t) => t.due_at && dayKey(t.due_at, tz) <= limitKey);
  }
  return tasks;
}

export function groupUpcomingTasks({
  tasks,
  tz,
  today,
}: {
  tasks: Task[];
  tz: string;
  today: string;
}): UpcomingGroup[] {
  const map = new Map<string, UpcomingGroup>();
  const safeTz = safeTimeZone(tz);
  const todayYear = today.slice(0, 4);
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const sameYearFmt = new Intl.DateTimeFormat("en", {
    timeZone: safeTz,
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const otherYearFmt = new Intl.DateTimeFormat("en", {
    timeZone: safeTz,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  for (const task of tasks) {
    const dateStr = task.due_at ? dayKey(task.due_at, safeTz) : "";
    const key = dateStr || "__no_date__";
    const label = dateStr && task.due_at
      ? (dateStr.slice(0, 4) === todayYear ? sameYearFmt : otherYearFmt).format(
          new Date(task.due_at),
        )
      : "No date";
    let relative = "";
    if (dateStr) {
      const diff = Math.round(
        (Date.parse(`${dateStr}T00:00:00Z`) - todayMs) / 86400000,
      );
      if (diff === 0) relative = "Today";
      else if (diff === 1) relative = "Tomorrow";
      else if (diff === -1) relative = "Yesterday";
      else if (diff > 1 && diff <= 14) relative = `In ${diff} days`;
    }
    const existing = map.get(key);
    if (existing) existing.items.push(task);
    else map.set(key, { label, relative, items: [task] });
  }
  return Array.from(map.values());
}

export function filterJournalEntries(
  entries: Journal[],
  filter: string,
): Journal[] {
  const q = filter.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter(
    (entry) =>
      entry.body.toLowerCase().includes(q) ||
      (entry.summary || "").toLowerCase().includes(q),
  );
}

export function computeSnoozeTarget(
  task: Task,
  today: string,
  tz: string,
): { nextDueAt: string; toastLabel: string } | null {
  const [y, m, d] = today.split("-").map(Number);
  const tmr = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1));
  const tmrYmd = `${String(tmr.getUTCFullYear()).padStart(4, "0")}-${String(tmr.getUTCMonth() + 1).padStart(2, "0")}-${String(tmr.getUTCDate()).padStart(2, "0")}`;
  const existingLocal = task.due_at ? zonedInput(task.due_at, tz) : "";
  const existingDay = existingLocal.length >= 10 ? existingLocal.slice(0, 10) : "";
  const hhmm =
    existingLocal.length >= 16 ? existingLocal.slice(11, 16) : "09:00";

  let targetYmd = tmrYmd;
  let pushedForward = false;
  if (existingDay && existingDay >= tmrYmd) {
    const [ey, em, ed] = existingDay.split("-").map(Number);
    const plusOne = new Date(Date.UTC(ey, (em || 1) - 1, (ed || 1) + 1));
    targetYmd = `${String(plusOne.getUTCFullYear()).padStart(4, "0")}-${String(plusOne.getUTCMonth() + 1).padStart(2, "0")}-${String(plusOne.getUTCDate()).padStart(2, "0")}`;
    pushedForward = true;
  }

  const nextDueAt = fromZonedInput(`${targetYmd}T${hhmm}`, tz);
  if (!nextDueAt) return null;

  const formattedTarget = new Date(`${targetYmd}T12:00:00Z`).toLocaleDateString(
    "en-US",
    { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" },
  );
  return {
    nextDueAt,
    toastLabel: pushedForward
      ? `Moved to ${formattedTarget}`
      : "Moved to Tomorrow",
  };
}

export function computeOverdueTriageUpdates(
  overdueTasks: Task[],
  today: string,
  tz: string,
): { id: string; due_at: string }[] {
  return overdueTasks
    .map((task) => {
      const existingLocal = task.due_at ? zonedInput(task.due_at, tz) : "";
      const hhmm =
        existingLocal.length >= 16 ? existingLocal.slice(11, 16) : "09:00";
      const nextDueAt = fromZonedInput(`${today}T${hhmm}`, tz);
      return nextDueAt ? { id: task.id, due_at: nextDueAt } : null;
    })
    .filter((item): item is { id: string; due_at: string } => item !== null);
}
