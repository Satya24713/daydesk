import { formatShortDue } from "./dates.ts";
import { readStorage, removeStorage, writeStorage } from "./storage.ts";
import type { Action, AppData } from "./types";

export type AppliedActionSnapshot = {
  actionType: Action["type"];
  title: string;
  valueText?: string;
  timestampText?: string;
  detailText?: string;
  isDelete: boolean;
  verb: string;
};

export type AppliedReceiptEntry =
  | {
      key: string;
      kind: "single";
      item: AppliedActionSnapshot;
      action: Action;
    }
  | {
      key: string;
      kind: "group";
      groupLabel: string;
      sharedTitle?: string;
      isDelete: boolean;
      items: AppliedActionSnapshot[];
    };

const STORAGE_KEY = "second-brain:action-snapshots";

function formatNum(value: number) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(
    value,
  );
}

function resolveRefMetric(action: Action, proposal?: Action[] | null) {
  if (typeof action.metric_ref !== "number") return undefined;
  const target = proposal?.[action.metric_ref];
  return target?.type === "metric" ? target : undefined;
}

function actionVerb(action: Action): string {
  if (action.type.endsWith("_delete")) return "Deleted";
  if (action.type === "task") return "Added";
  if (action.type === "task_update" && action.done) return "Completed";
  if (action.type === "journal") return "Saved";
  if (action.type === "metric" || action.type === "memory" || action.type === "reminder") return "Created";
  if (action.type === "metric_entry") return "Logged";
  return "Updated";
}

function truncateExcerpt(text?: string | null, max = 90): string | undefined {
  if (!text) return undefined;
  const clean = text.trim();
  if (!clean) return undefined;
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** Drops a redundant trailing unit/detail when valueText already ends with it (handles cached snapshots). */
export function sanitizeReceiptDetail(
  valueText?: string,
  detailText?: string,
): string | undefined {
  if (!detailText) return undefined;
  const cleanDetail = detailText.trim();
  if (!cleanDetail) return undefined;
  if (valueText) {
    const cleanVal = valueText.trim().toLowerCase();
    const lowerDetail = cleanDetail.toLowerCase();
    if (cleanVal === lowerDetail || cleanVal.endsWith(` ${lowerDetail}`)) {
      return undefined;
    }
  }
  return cleanDetail;
}

/** Derives duration between two ISO timestamps in the metric's unit (defaults to hours). */
export function deriveIntervalValue(
  startIso?: string | null,
  endIso?: string | null,
  unit?: string | null,
): number | undefined {
  if (!startIso || !endIso) return undefined;
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return undefined;
  }
  const u = (unit || "").trim().toLowerCase();
  let divisor = 3_600_000;
  if (u.startsWith("sec") || u === "s") {
    divisor = 1_000;
  } else if (u.startsWith("min") || u === "m") {
    divisor = 60_000;
  }
  return Math.round(((endMs - startMs) / divisor) * 100) / 100;
}

/** Captures a static display snapshot of an action before any mutation removes the live record. */
function snapshotMetricEntryAction(
  action: Action,
  data: AppData | null,
  proposal: Action[] | null | undefined,
  tz: string,
  todayIso: string,
  verb: string,
  isDelete: boolean,
): AppliedActionSnapshot {
  const existingEntry = data?.metricEntries?.find((e) => e.id === action.id);
  const refMetric = resolveRefMetric(action, proposal);
  const metric = data?.metrics?.find(
    (m) => m.id === (action.metric_id || existingEntry?.metric_id),
  );
  const title =
    action.title ||
    metric?.title ||
    refMetric?.title ||
    "Tracker entry";
  const unit = action.unit || metric?.unit || refMetric?.unit || "";
  const metricType = metric?.type || refMetric?.metric_type;
  const startIso = action.recorded_at ?? existingEntry?.recorded_at;
  const endIso = action.end_at ?? existingEntry?.end_at;
  const rawVal = action.value ?? existingEntry?.value;
  const derivedVal =
    (metricType === "time_interval" || Boolean(endIso)) &&
    (rawVal === undefined || rawVal === 0)
      ? deriveIntervalValue(startIso, endIso, unit)
      : undefined;
  const effectiveVal = derivedVal ?? rawVal;
  const valueText =
    effectiveVal !== undefined
      ? metricType === "yes_no"
        ? effectiveVal
          ? "Yes"
          : "No"
        : `${action.type === "metric_entry" ? "+" : ""}${formatNum(effectiveVal)}${unit ? ` ${unit}` : ""}`
      : undefined;
  const rawTs = endIso || startIso;
  const timestampText = rawTs
    ? formatShortDue(rawTs, tz, todayIso)
    : undefined;
  const detailText =
    truncateExcerpt(action.notes ?? existingEntry?.notes, 72) || undefined;

  return {
    actionType: action.type,
    title,
    valueText,
    timestampText,
    detailText,
    isDelete,
    verb,
  };
}

function snapshotTaskAction(
  action: Action,
  data: AppData | null,
  tz: string,
  todayIso: string,
  verb: string,
  isDelete: boolean,
): AppliedActionSnapshot {
  const task = data?.tasks?.find((t) => t.id === action.id);
  const title = action.title || task?.title || "Task";
  const rawDue =
    action.due_at !== undefined ? action.due_at : (task?.due_at ?? null);
  const timestampText = rawDue
    ? formatShortDue(rawDue, tz, todayIso)
    : action.type === "task_update" && action.due_at === null
      ? "Unscheduled"
      : undefined;
  const tag = action.tag ?? task?.tag;
  const detailText =
    action.type === "task_update" && action.done !== undefined
      ? action.done
        ? "Marked complete"
        : "Reopened"
      : tag || undefined;

  return {
    actionType: action.type,
    title,
    timestampText,
    detailText,
    isDelete,
    verb,
  };
}

function snapshotMetricAction(
  action: Action,
  data: AppData | null,
  verb: string,
  isDelete: boolean,
): AppliedActionSnapshot {
  const metric = data?.metrics?.find((m) => m.id === action.id);
  const title = action.title || metric?.title || "Tracker";
  const unit = action.unit ?? metric?.unit ?? "";
  const goal = action.goal !== undefined ? action.goal : metric?.goal;
  const valueText =
    goal !== null && goal !== undefined
      ? `Goal ${formatNum(goal)}${unit ? ` ${unit}` : ""}`
      : undefined;
  const detailText =
    action.pinned !== undefined
      ? action.pinned
        ? "Pinned"
        : "Unpinned"
      : valueText
        ? undefined
        : unit || undefined;

  return {
    actionType: action.type,
    title,
    valueText,
    detailText,
    isDelete,
    verb,
  };
}

function snapshotJournalAction(
  action: Action,
  data: AppData | null,
  tz: string,
  todayIso: string,
  verb: string,
  isDelete: boolean,
): AppliedActionSnapshot {
  const journal = data?.journal?.find((j) => j.id === action.id);
  const title =
    action.summary ||
    truncateExcerpt(action.body ?? journal?.body, 90) ||
    "Journal entry";
  const timestampText = journal?.created_at
    ? formatShortDue(journal.created_at, tz, todayIso)
    : undefined;

  return {
    actionType: action.type,
    title,
    timestampText,
    isDelete,
    verb,
  };
}

function snapshotMemoryAction(
  action: Action,
  data: AppData | null,
  verb: string,
  isDelete: boolean,
): AppliedActionSnapshot {
  const memory = data?.memories?.find((m) => m.id === action.id);
  const title =
    action.title || memory?.title || action.filename || memory?.filename || "Memory";
  const detailText = action.filename || memory?.filename || undefined;

  return {
    actionType: action.type,
    title,
    detailText,
    isDelete,
    verb,
  };
}

function buildActionSnapshot(
  action: Action,
  data: AppData | null,
  proposal: Action[] | null | undefined,
  tz: string,
  todayIso: string,
): AppliedActionSnapshot {
  const isDelete = action.type.endsWith("_delete");
  const verb = actionVerb(action);

  switch (action.type) {
    case "metric_entry":
    case "metric_entry_update":
    case "metric_entry_delete":
      return snapshotMetricEntryAction(action, data, proposal, tz, todayIso, verb, isDelete);
    case "task":
    case "task_update":
    case "task_delete":
      return snapshotTaskAction(action, data, tz, todayIso, verb, isDelete);
    case "metric":
    case "metric_update":
    case "metric_delete":
      return snapshotMetricAction(action, data, verb, isDelete);
    case "journal":
    case "journal_update":
    case "journal_delete":
      return snapshotJournalAction(action, data, tz, todayIso, verb, isDelete);
    case "memory":
    case "memory_update":
    case "memory_delete":
      return snapshotMemoryAction(action, data, verb, isDelete);
    case "reminder":
    case "reminder_update":
    case "reminder_delete": {
      const rem = data?.reminders?.find((r) => r.id === action.id);
      const title = action.title || rem?.title || "Reminder";
      const section = action.section || rem?.section;
      const repeat = action.repeat_rule || rem?.repeat_rule;
      const detailParts = [section, repeat && repeat !== "once" ? repeat : undefined].filter(Boolean);
      return {
        actionType: action.type,
        title,
        detailText: detailParts.length ? detailParts.join(" · ") : undefined,
        isDelete,
        verb,
      };
    }
    case "automation":
    case "automation_update":
    case "automation_delete":
      return {
        actionType: action.type,
        title: action.name || "Automation",
        detailText: action.time_hhmm
          ? `${action.time_hhmm}${action.days?.length ? ` · ${action.days.join(", ")}` : ""}`
          : undefined,
        isDelete,
        verb,
      };
    case "profile": {
      const mode = action.mode;
      const detail =
        mode === "append_section" && action.section
          ? `+ under ## ${action.section.replace(/^#{1,6}\s+/, "")}`
          : mode === "patch"
            ? "Patched Profile.md"
            : mode === "replace" || action.profile_md !== undefined
              ? "Saved Profile.md"
              : action.timezone
                ? `Timezone · ${action.timezone}`
                : undefined;
      return {
        actionType: action.type,
        title: action.name || "Profile.md",
        detailText: detail,
        isDelete: false,
        verb,
      };
    }
    default:
      return {
        actionType: action.type,
        title: action.name || "Your profile",
        isDelete: false,
        verb,
      };
  }
}

export function buildActionSnapshots(
  actions: Action[],
  data: AppData | null,
  tz: string,
  todayIso: string,
  sourceProposal?: Action[] | null,
): AppliedActionSnapshot[] {
  const refProposal = sourceProposal ?? actions;
  return actions.map((a) => buildActionSnapshot(a, data, refProposal, tz, todayIso));
}

function groupTitleForType(
  type: Action["type"],
  items: AppliedActionSnapshot[],
): string {
  const n = items.length;
  switch (type) {
    case "metric_entry_delete":
      return `Deleted ${n} entries`;
    case "metric_entry":
      return `Logged ${n} entries`;
    case "metric_entry_update":
      return `Updated ${n} entries`;
    case "task_delete":
      return `Deleted ${n} tasks`;
    case "task":
      return `Added ${n} tasks`;
    case "task_update":
      return items.every((i) => i.verb === "Completed")
        ? `Completed ${n} tasks`
        : `Updated ${n} tasks`;
    case "metric_delete":
      return `Deleted ${n} trackers`;
    case "metric":
      return `Created ${n} trackers`;
    case "metric_update":
      return `Updated ${n} trackers`;
    case "journal_delete":
      return `Deleted ${n} journal entries`;
    case "journal":
      return `Saved ${n} journal entries`;
    case "journal_update":
      return `Updated ${n} journal entries`;
    case "memory_delete":
      return `Deleted ${n} memories`;
    case "memory":
      return `Created ${n} memories`;
    case "memory_update":
      return `Updated ${n} memories`;
    case "reminder_delete":
      return `Deleted ${n} reminders`;
    case "reminder":
      return `Created ${n} reminders`;
    case "reminder_update":
      return `Updated ${n} reminders`;
    case "automation_delete":
      return `Deleted ${n} automations`;
    case "automation":
      return `Created ${n} automations`;
    case "automation_update":
      return `Updated ${n} automations`;
    default:
      return `${items[0]?.verb || "Updated"} ${n} items`;
  }
}

/**
 * Groups multiple homogeneous applied actions (count >= 2) into collapsible
 * batch summary entries while preserving singletons and first-seen order.
 */
export function groupAppliedSnapshots(
  items: AppliedActionSnapshot[],
  actions: Action[],
): AppliedReceiptEntry[] {
  const buckets = new Map<
    Action["type"],
    { items: AppliedActionSnapshot[]; actions: Action[]; firstIdx: number }
  >();
  items.forEach((item, idx) => {
    const type = item.actionType;
    const existing = buckets.get(type);
    if (existing) {
      existing.items.push(item);
      existing.actions.push(actions[idx]);
    } else {
      buckets.set(type, { items: [item], actions: [actions[idx]], firstIdx: idx });
    }
  });

  const ordered = [...buckets.entries()].sort((a, b) => a[1].firstIdx - b[1].firstIdx);
  return ordered.map(([type, bucket]) => {
    if (bucket.items.length === 1) {
      return {
        key: `${type}-${bucket.firstIdx}`,
        kind: "single",
        item: bucket.items[0],
        action: bucket.actions[0],
      };
    }
    const firstTitle = bucket.items[0].title;
    const allSameTitle = bucket.items.every((i) => i.title === firstTitle);
    return {
      key: `group-${type}-${bucket.firstIdx}`,
      kind: "group",
      groupLabel: groupTitleForType(type, bucket.items),
      sharedTitle: allSameTitle ? firstTitle : undefined,
      isDelete: bucket.items[0].isDelete,
      items: bucket.items,
    };
  });
}

const MAX_SNAPSHOT_MESSAGES = 200;

const UNSAFE_SNAPSHOT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function loadSnapshotStore(): Record<string, AppliedActionSnapshot[]> {
  const raw = readStorage(STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, AppliedActionSnapshot[]> = Object.create(null);
    for (const [k, v] of Object.entries(parsed)) {
      if (UNSAFE_SNAPSHOT_KEYS.has(k)) continue;
      if (Array.isArray(v)) clean[k] = v as AppliedActionSnapshot[];
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveSnapshotStore(store: Record<string, AppliedActionSnapshot[]>) {
  if (typeof window === "undefined") return;
  let keys = Object.keys(store).filter((k) => !UNSAFE_SNAPSHOT_KEYS.has(k));
  if (keys.length > MAX_SNAPSHOT_MESSAGES) {
    keys = keys.slice(keys.length - MAX_SNAPSHOT_MESSAGES);
  }
  while (keys.length >= 0) {
    const trimmed = Object.fromEntries(keys.map((k) => [k, store[k]]));
    if (writeStorage(STORAGE_KEY, JSON.stringify(trimmed))) return;
    if (keys.length <= 1) return;
    // Drop oldest quarter of snapshots and retry on QuotaExceededError.
    keys = keys.slice(Math.max(1, Math.floor(keys.length / 4)));
  }
}

export function clearSnapshotStore() {
  removeStorage(STORAGE_KEY);
}
