import { useEffect } from "react";
import { dayKey, formatClock, formatShortDue, safeTimeZone } from "@/lib/dates";
export { formatClock, formatShortDue };
import type { ChatImagePayload } from "@/lib/client";
import type { Action, AppData, Message } from "@/lib/types";

export type AttachedImage = ChatImagePayload & {
  id: string;
  name: string;
  previewUrl: string;
};

export type View = "today" | "upcoming" | "tracker" | "journal";
export type TagColors = { "--tag-hue"?: string; "--tag-color": string; "--tag-bg": string; "--tag-border": string };



export function resolveReferencedMetric(action: Action, proposal?: Action[] | null) {
  if (typeof action.metric_ref !== "number") return undefined;
  const target = proposal?.[action.metric_ref];
  return target?.type === "metric" ? target : undefined;
}

export function actionTitle(
  action: Action,
  data: AppData | null,
  proposal?: Action[] | null,
): string {
  const task = data?.tasks.find((item) => item.id === action.id);
  const referencedMetric = resolveReferencedMetric(action, proposal);
  const metric = data?.metrics?.find(
    (item) => item.id === (action.metric_id || action.id),
  );
  const entry = data?.metricEntries?.find((item) => item.id === action.id);
  const memory = data?.memories?.find((item) => item.id === action.id);
  const journal = data?.journal.find((item) => item.id === action.id);
  const bodyPreview = action.body ?? journal?.body;
  return (
    action.title ||
    task?.title ||
    metric?.title ||
    referencedMetric?.title ||
    memory?.title ||
    (entry &&
      data?.metrics?.find((item) => item.id === entry.metric_id)?.title) ||
    action.name ||
    action.filename ||
    (bodyPreview
      ? bodyPreview.length > 90
        ? `${bodyPreview.slice(0, 90)}…`
        : bodyPreview
      : undefined) ||
    (action.type.startsWith("metric_entry")
      ? "Tracker entry"
      : action.type === "profile"
        ? "Your profile"
        : "Workspace change")
  );
}

export function prioClass(priority?: "high" | "normal" | "low") {
  if (priority === "high") return "is-high";
  if (priority === "low") return "is-low";
  return "is-med";
}

export function prioLabel(priority?: "high" | "normal" | "low") {
  if (priority === "high") return "High priority";
  if (priority === "low") return "Low priority";
  return "Medium priority";
}

export const NUMBER_FMT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const shortDateFormatters = new Map<string, Intl.DateTimeFormat>();
const sessionDateFormatters = new Map<string, Intl.DateTimeFormat>();

function getCachedFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  tz: string,
  options: Intl.DateTimeFormatOptions,
) {
  const safeTz = safeTimeZone(tz);
  let fmt = cache.get(safeTz);
  if (!fmt) {
    if (cache.size > 100) cache.clear();
    fmt = new Intl.DateTimeFormat("en-US", { timeZone: safeTz, ...options });
    cache.set(safeTz, fmt);
  }
  return fmt;
}

export function formatShortDate(d: Date, tz: string) {
  return getCachedFormatter(shortDateFormatters, tz, {
    month: "short",
    day: "numeric",
  }).format(d);
}

export function formatSessionDate(d: Date, tz: string) {
  return getCachedFormatter(sessionDateFormatters, tz, {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(d);
}

export function primaryCtaLabel(actions: Action[], selectedCount: number, total: number) {
  if (selectedCount === 0) return "Select an item";
  if (total > 1) {
    if (selectedCount === 2 && total === 2) return "Apply both";
    return selectedCount < total ? `Apply ${selectedCount} of ${total}` : `Apply ${total}`;
  }
  const first = actions[0];
  const type = first.type;
  if (type === "task") return "Add task";
  if (type === "task_update") return first.due_at !== undefined ? "Reschedule" : "Update";
  if (type === "journal") return "Save entry";
  if (type === "metric_entry") return "Log entry";
  if (type === "profile") {
    if (first.mode === "replace" || (!first.mode && first.profile_md !== undefined)) {
      return "Save to Profile";
    }
    if (first.mode === "patch" || first.mode === "append_section") {
      return "Apply";
    }
    return "Update";
  }
  if (type.endsWith("_update")) return "Update";
  return "Apply";
}

export function stubSummary(actions: Action[], data: AppData | null) {
  if (actions.length === 1) {
    const a = actions[0];
    const title = actionTitle(a, data, actions);
    if (a.type.endsWith("_delete")) return `Delete ${title}`;
    if (a.type === "task") return `Add ${title}`;
    if (a.type === "metric_entry") return `Log ${a.value ?? ""} · ${title}`;
    return `Update ${title}`;
  }
  return `${actions.length} suggested changes`;
}

export const VIEW_LABELS: Record<View, string> = {
  today: "Today",
  upcoming: "Upcoming",
  tracker: "Tracker",
  journal: "Journal",
};

export function useDismissOnOutsideOrEscape(
  open: boolean,
  containerRef: { current: HTMLElement | null },
  onDismiss: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onDismiss();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onDismiss();
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, containerRef, onDismiss]);
}

export function computeOpenCountLabel(
  view: View,
  pending: number,
  tasks: AppData["tasks"] | undefined,
  tz: string,
  calendarDate: string | null,
  todayIso: string,
): string {
  if (view !== "upcoming") return `${pending} open`;
  const openTasks = (tasks || []).filter((t) => !t.done);
  const unscheduledOpenCount = openTasks.filter((t) => !t.due_at).length;
  const datedUpcomingCount = openTasks.filter((t) => {
    if (!t.due_at) return false;
    const d = dayKey(t.due_at, tz);
    return calendarDate ? d === calendarDate : d >= todayIso;
  }).length;
  return unscheduledOpenCount > 0
    ? `${datedUpcomingCount} dated · ${unscheduledOpenCount} unscheduled`
    : `${datedUpcomingCount} open`;
}

export function buildThreadRows(
  chatMessages: Message[],
  aiBusy: boolean,
  streamingReplyId: string | null,
) {
  const rows: {
    message: Message;
    previousUserContent: string | null;
    previousUserId: string | null;
  }[] = [];
  let lastUserContent: string | null = null;
  let lastUserId: string | null = null;
  for (const m of chatMessages) {
    if (m.role === "user") {
      lastUserContent = m.content;
      lastUserId = m.id;
    }
    if (aiBusy && m.id === streamingReplyId) continue;
    rows.push({
      message: m,
      previousUserContent: m.role === "assistant" ? lastUserContent : null,
      previousUserId: m.role === "assistant" ? lastUserId : null,
    });
  }
  return rows;
}

