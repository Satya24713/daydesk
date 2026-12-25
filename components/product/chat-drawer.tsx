"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type RefObject,
  type UIEvent,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Brain,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  ImagePlus,
  Link2,
  Mic,
  PanelRightClose,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Sun,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { dayKey, formatDue, safeTimeZone } from "@/lib/dates";
import { staggerStyle } from "@/lib/motion";
import type { AiModelOption, ChatImagePayload } from "@/lib/client";
import { smoothRevealIndex, type StreamChannel, type ToolActivityEvent } from "@/lib/stream-channel";
import {
  buildActionSnapshots,
  deriveIntervalValue,
  groupAppliedSnapshots,
  sanitizeReceiptDetail,
  type AppliedActionSnapshot,
} from "@/lib/action-snapshots";
import { hasUnbackedMutationClaim } from "@/lib/assistant-contract";
import {
  DOCUMENT_FILE_ACCEPT,
  MAX_ATTACHED_FILES,
  estimateComposerContextUsage,
  type AttachedFileItem,
  type ComposerContextEstimate,
} from "@/lib/attachments";
import type { Action, AppData, Message } from "@/lib/types";
import { SheetSelect } from "@/components/ui/native-pickers";
import { TrackerIcon } from "./tracker-icon-picker";
import { AssistantMarkdown } from "./assistant-markdown";

const MAX_ATTACHED_MEMORIES = 20;
const MAX_ATTACHED_IMAGES = 4;

export type AttachedImage = ChatImagePayload & {
  id: string;
  name: string;
  previewUrl: string;
};

type View = "today" | "upcoming" | "tracker" | "journal";
type TagColors = { "--tag-color": string; "--tag-bg": string; "--tag-border": string };



function resolveReferencedMetric(action: Action, proposal?: Action[] | null) {
  if (typeof action.metric_ref !== "number") return undefined;
  const target = proposal?.[action.metric_ref];
  return target?.type === "metric" ? target : undefined;
}

function actionTitle(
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

function prioClass(priority?: "high" | "normal" | "low") {
  if (priority === "high") return "is-high";
  if (priority === "low") return "is-low";
  return "is-med";
}

function prioLabel(priority?: "high" | "normal" | "low") {
  if (priority === "high") return "High priority";
  if (priority === "low") return "Low priority";
  return "Medium priority";
}

const NUMBER_FMT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const clockFormatters = new Map<string, Intl.DateTimeFormat>();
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

function formatClock(iso: string, tz: string) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return getCachedFormatter(clockFormatters, tz, {
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

function formatShortDate(d: Date, tz: string) {
  return getCachedFormatter(shortDateFormatters, tz, {
    month: "short",
    day: "numeric",
  }).format(d);
}

function formatSessionDate(d: Date, tz: string) {
  return getCachedFormatter(sessionDateFormatters, tz, {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(d);
}

function formatShortDue(iso: string, tz: string, todayIso: string) {
  const day = dayKey(iso, tz);
  const clock = formatClock(iso, tz);
  if (!day) return formatDue(iso, tz);
  if (day === todayIso) return `Today · ${clock}`;
  return formatDue(iso, tz);
}

function primaryCtaLabel(actions: Action[], selectedCount: number, total: number) {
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

function stubSummary(actions: Action[], data: AppData | null) {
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

function renderCheckBtn(
  checked: boolean,
  label: string,
  onToggle: () => void,
  disabled: boolean,
  warn = false,
) {
  return (
    <button
      type="button"
      className={`check-btn ${checked ? "is-checked" : warn ? "is-warn-ring" : ""}`}
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {checked && <Check size={11.5} strokeWidth={3} aria-hidden="true" />}
    </button>
  );
}

type AppliedReceiptListProps = {
  actions: Action[];
  snapshots?: AppliedActionSnapshot[];
  data: AppData | null;
  tz: string;
  todayIso: string;
};

const AiThinkingIndicator = memo(function AiThinkingIndicator({ label }: { label: string }) {
  return (
    <div className="typing-row" role="status" aria-live="polite">
      <span className="typing-dot" aria-hidden="true" />
      <span className="typing-dot" aria-hidden="true" />
      <span className="typing-dot" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
});

const ReceiptGroupCard = memo(function ReceiptGroupCard({
  groupLabel,
  sharedTitle,
  isDelete,
  items,
}: {
  groupLabel: string;
  sharedTitle?: string;
  isDelete: boolean;
  items: AppliedActionSnapshot[];
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className={`receipt-group ${isDelete ? "is-deleted" : ""} ${expanded ? "is-expanded" : ""}`}>
      <button
        type="button"
        className="receipt-group-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        <span className={`receipt-dot ${isDelete ? "is-deleted" : ""}`}>
          {isDelete ? (
            <Trash2 size={11} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Check size={11.5} strokeWidth={2.7} aria-hidden="true" />
          )}
        </span>
        <span className="receipt-group-heading">
          <strong>{groupLabel}</strong>
          {sharedTitle && <span className="receipt-group-sub">{sharedTitle}</span>}
        </span>
        <ChevronRight
          size={14}
          strokeWidth={2.2}
          className="receipt-group-chevron"
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <ul className="receipt-tree" aria-label={groupLabel}>
          {items.map((item, idx) => {
            const meta = [item.timestampText, item.detailText]
              .filter(Boolean)
              .join(" · ");
            return (
              <li className="receipt-tree-item" key={idx}>
                <div className="receipt-tree-main">
                  <span className={item.isDelete || item.verb === "Completed" ? "is-strike" : undefined}>
                    <strong>{item.title}</strong>
                    {item.valueText ? ` · ${item.valueText}` : ""}
                  </span>
                  {meta && <span className="receipt-tree-meta tabular">{meta}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});

function formatReceiptMetricValue(
  value: number | undefined,
  isYesNo: boolean,
  unit: string,
  fallback?: string,
): string {
  if (value === undefined) return fallback || "";
  if (isYesNo) return value ? "Yes" : "No";
  return `${NUMBER_FMT.format(value)}${unit ? ` ${unit}` : ""}`;
}

function MetricEntryReceiptRow({
  item,
  action,
  actions,
  data,
  tz,
}: {
  item: AppliedActionSnapshot;
  action: Action;
  actions: Action[];
  data: AppData | null;
  tz: string;
}) {
  const liveMetric = data?.metrics.find((m) => m.id === action.metric_id);
  const refMetric = resolveReferencedMetric(action, actions);
  const unit = liveMetric?.unit || action.unit || refMetric?.unit || "";
  const metricType = liveMetric?.type || refMetric?.metric_type;
  const rawTs = action.end_at || action.recorded_at;
  const loggedDateObj = rawTs ? new Date(rawTs) : null;
  const loggedDate =
    loggedDateObj && Number.isFinite(loggedDateObj.getTime())
      ? formatShortDate(loggedDateObj, tz)
      : item.timestampText || "";
  const derivedVal =
    (metricType === "time_interval" || Boolean(action.end_at)) &&
    (action.value === undefined || action.value === 0)
      ? deriveIntervalValue(action.recorded_at, action.end_at, unit)
      : undefined;
  const effectiveVal = derivedVal ?? action.value;
  const valueLabel = formatReceiptMetricValue(
    effectiveVal,
    metricType === "yes_no",
    unit,
    item.valueText,
  );
  const sub = [loggedDate, sanitizeReceiptDetail(valueLabel, item.detailText)]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="receipt-row" aria-label="Applied tracker log">
      <span className="receipt-dot">
        <Check size={11} strokeWidth={2.7} aria-hidden="true" />
      </span>
      <div className="receipt-body">
        <span className="receipt-title">
          {item.verb || "Logged"} <strong>{item.title}</strong>
        </span>
        {sub && <span className="receipt-sub tabular">{sub}</span>}
      </div>
      {valueLabel && <span className="receipt-value tabular">{valueLabel}</span>}
    </div>
  );
}

function GenericReceiptRow({ item }: { item: AppliedActionSnapshot }) {
  const cleanDetail = sanitizeReceiptDetail(item.valueText, item.detailText);
  const rightValue = item.valueText || (!cleanDetail ? item.timestampText : undefined);
  const subParts = item.valueText
    ? [item.timestampText, cleanDetail]
    : cleanDetail
      ? [item.timestampText, cleanDetail]
      : [];
  const sub = subParts.filter(Boolean).join(" · ");
  const isStruck = item.isDelete || item.verb === "Completed";
  return (
    <div
      className="receipt-row"
      aria-label={item.isDelete ? "Deleted item" : "Applied change"}
    >
      <span className={`receipt-dot ${item.isDelete ? "is-deleted" : ""}`}>
        {item.isDelete ? (
          <Trash2 size={10.5} strokeWidth={2} aria-hidden="true" />
        ) : (
          <Check size={11} strokeWidth={2.7} aria-hidden="true" />
        )}
      </span>
      <div className="receipt-body">
        <span className="receipt-title">
          {item.verb}{" "}
          <strong className={isStruck ? "is-strike" : undefined}>
            {item.title}
          </strong>
        </span>
        {sub && <span className="receipt-sub tabular">{sub}</span>}
      </div>
      {rightValue && <span className="receipt-value tabular">{rightValue}</span>}
    </div>
  );
}

const AppliedReceiptList = memo(function AppliedReceiptList({
  actions,
  snapshots,
  data,
  tz,
  todayIso,
}: AppliedReceiptListProps) {
  const resolved = useMemo(
    () =>
      snapshots && snapshots.length === actions.length
        ? snapshots
        : buildActionSnapshots(actions, data, tz, todayIso),
    [snapshots, actions, data, tz, todayIso],
  );
  const grouped = useMemo(
    () => groupAppliedSnapshots(resolved, actions),
    [resolved, actions],
  );

  return (
    <div className="receipt-card">
      {grouped.map((entry) => {
        if (entry.kind === "group") {
          return (
            <ReceiptGroupCard
              key={entry.key}
              groupLabel={entry.groupLabel}
              sharedTitle={entry.sharedTitle}
              isDelete={entry.isDelete}
              items={entry.items}
            />
          );
        }
        if (entry.action.type === "metric_entry") {
          return (
            <MetricEntryReceiptRow
              key={entry.key}
              item={entry.item}
              action={entry.action}
              actions={actions}
              data={data}
              tz={tz}
            />
          );
        }
        return <GenericReceiptRow key={entry.key} item={entry.item} />;
      })}
    </div>
  );
});

type PendingProposalCardProps = {
  messageId: string;
  actions: Action[];
  data: AppData | null;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  todayIso: string;
  animateProposal: boolean;
  isApplying: boolean;
  deselectedIndices: Set<number> | undefined;
  onApply: (id: string, selectedIndices?: number[]) => void;
  onToggleIndex: (messageId: string, idx: number) => void;
  onDismiss: (id: string) => void;
};

type ProposalRowBaseProps = {
  action: Action;
  title: string;
  checked: boolean;
  showCheck: boolean;
  isApplying: boolean;
  onToggle: () => void;
};

type FallbackMetricSummary = Pick<AppData["metrics"][number], "type" | "title" | "unit" | "aggregation" | "category">;

function resolveTaskProposalDue(
  action: Action,
  existingTask: AppData["tasks"][number] | undefined,
  tz: string,
  todayIso: string,
): { oldDue: string; newDue: string } {
  const oldDue =
    action.type === "task_update" && existingTask?.due_at && action.due_at !== undefined
      ? formatShortDue(existingTask.due_at, tz, todayIso)
      : "";
  let newDue = "Unscheduled";
  if (action.due_at) {
    newDue = formatShortDue(action.due_at, tz, todayIso);
  } else if (!(action.type === "task_update" && action.due_at === null) && existingTask?.due_at) {
    newDue = formatShortDue(existingTask.due_at, tz, todayIso);
  }
  return { oldDue, newDue };
}

function TaskProposalMeta({
  action,
  oldDue,
  newDue,
  isDel,
  taskTag,
  linkedMetric,
}: {
  action: Action;
  oldDue: string;
  newDue: string;
  isDel: boolean;
  taskTag: string;
  linkedMetric: AppData["metrics"][number] | undefined;
}) {
  const primaryMeta = oldDue ? (
    <>
      <span className="diff-old">{oldDue}</span>
      <span className="diff-arrow" aria-hidden="true">→</span>
      {newDue}
    </>
  ) : action.type === "task_update" && action.done !== undefined ? (
    action.done ? "Mark complete" : "Reopen task"
  ) : (
    `${newDue}${isDel && taskTag ? ` · ${taskTag}` : ""}`
  );

  return (
    <span className="row-meta tabular">
      {primaryMeta}
      {linkedMetric ? (
        <>
          {" · "}
          <Link2 size={11} strokeWidth={2.2} style={{ display: "inline", verticalAlign: "-1px" }} aria-hidden="true" />{" "}
          {linkedMetric.title}
        </>
      ) : action.type === "task_update" && action.metric_id === "" ? (
        <>{" · Unlink tracker"}</>
      ) : null}
    </span>
  );
}

function TaskProposalRow({
  action: a,
  title,
  checked,
  showCheck,
  isApplying,
  onToggle,
  data,
  tagColorMap,
  tz,
  todayIso,
}: ProposalRowBaseProps & {
  data: AppData | null;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  todayIso: string;
}) {
  const existingTask =
    a.type === "task_update" || a.type === "task_delete"
      ? data?.tasks.find((t) => t.id === a.id)
      : undefined;
  const taskTag = a.tag ?? existingTask?.tag ?? "";
  const colors = taskTag ? tagColorMap.get(taskTag) : undefined;
  const isDel = a.type.endsWith("_delete");
  const { oldDue, newDue } = resolveTaskProposalDue(a, existingTask, tz, todayIso);
  const prio = a.priority ?? existingTask?.priority ?? "normal";
  const linkedMetric = a.metric_id
    ? data?.metrics?.find((m) => m.id === a.metric_id)
    : undefined;
  const rowTone = isDel ? "is-danger" : taskTag ? "has-stripe" : "";
  const tagStyle =
    !isDel && colors
      ? ({
          "--tag-color": colors["--tag-color"],
          "--tag-bg": colors["--tag-bg"],
        } as CSSProperties)
      : undefined;

  return (
    <div
      className={`native-row ${rowTone} ${showCheck ? "is-clickable" : ""} ${!checked ? "is-skipped" : ""}`}
      style={tagStyle}
      onClick={showCheck && !isApplying ? onToggle : undefined}
    >
      {showCheck &&
        renderCheckBtn(checked, `Include ${title}`, onToggle, isApplying)}
      <div className="row-body">
        <span className="row-title">{title}</span>
        <TaskProposalMeta
          action={a}
          oldDue={oldDue}
          newDue={newDue}
          isDel={isDel}
          taskTag={taskTag}
          linkedMetric={linkedMetric}
        />
      </div>
      <div className="row-right">
        {!isDel && taskTag && <span className="cat-label">{taskTag}</span>}
        <span
          className={`prio-dot ${prioClass(prio)}`}
          title={prioLabel(prio)}
          aria-label={prioLabel(prio)}
        />
      </div>
    </div>
  );
}

function MetricUpdateDiffs({
  action: a,
  existingMetric,
  unit,
  fallbackMetric,
}: {
  action: Action;
  existingMetric: AppData["metrics"][number] | undefined;
  unit: string;
  fallbackMetric: FallbackMetricSummary;
}) {
  return (
    <div className="inline-diffs tabular">
      {a.goal !== undefined && (
        <span className="diff-item">
          <span className="diff-item-key">Goal</span>
          {existingMetric?.goal != null && (
            <>
              <span className="diff-old">
                {existingMetric.goal.toLocaleString()} {existingMetric.unit}
              </span>
              <span className="diff-arrow" aria-hidden="true">→</span>
            </>
          )}
          <strong>
            {a.goal === null ? "None" : `${a.goal.toLocaleString()} ${unit}`.trim()}
          </strong>
        </span>
      )}
      {a.icon !== undefined && (
        <span className="diff-item">
          <span className="diff-item-key">Icon</span>
          <span className="inline-icon-pair">
            {existingMetric?.icon && (
              <>
                <TrackerIcon icon={existingMetric.icon} metric={fallbackMetric} size={12} />
                <span>{existingMetric.icon}</span>
                <span className="diff-arrow" aria-hidden="true">→</span>
              </>
            )}
            <span className="is-new">
              {a.icon ? (
                <>
                  <TrackerIcon icon={a.icon} metric={fallbackMetric} size={12} />
                  <span>{a.icon}</span>
                </>
              ) : (
                "Default"
              )}
            </span>
          </span>
        </span>
      )}
      {a.unit !== undefined && a.goal === undefined && (
        <span className="diff-item">
          <span className="diff-item-key">Unit</span>
          <strong>{a.unit || "none"}</strong>
        </span>
      )}
      {a.frequency && (
        <span className="diff-item">
          <span className="diff-item-key">Cadence</span>
          <strong>{a.frequency}</strong>
        </span>
      )}
    </div>
  );
}

function MetricPinnedBadge({
  actionPinned,
  showPinned,
}: {
  actionPinned: boolean | undefined;
  showPinned: number | boolean | undefined;
}) {
  if (actionPinned !== undefined) {
    return (
      <span className={`mini-tag ${actionPinned ? "" : "is-muted"}`}>
        {actionPinned ? "Pinned" : "Unpin"}
      </span>
    );
  }
  return showPinned ? <span className="mini-tag">Pinned</span> : null;
}

function LinkedParentMetricRow({
  action: a,
  title,
  checked,
  showCheck,
  isApplying,
  onToggle,
  isBrokenTarget,
  unit,
  fallbackMetric,
  showPinned,
}: ProposalRowBaseProps & {
  isBrokenTarget: boolean;
  unit: string;
  fallbackMetric: FallbackMetricSummary;
  showPinned: number | boolean | undefined;
}) {
  const goalPart = a.goal ? ` · ${a.goal}${unit ? ` ${unit}` : ""}` : "";
  const freqPart = a.frequency ? ` ${a.frequency}` : "";
  const aggPart = a.aggregation ? ` · ${a.aggregation}` : "";
  return (
    <div
      className={`native-row ${showCheck ? "is-clickable" : ""} ${!checked ? "is-skipped" : ""}`}
      onClick={showCheck && !isApplying ? onToggle : undefined}
    >
      <div className="link-gutter has-out">
        {showCheck &&
          renderCheckBtn(
            checked,
            `Create ${title} tracker`,
            onToggle,
            isApplying,
            isBrokenTarget,
          )}
      </div>
      <div className="row-body">
        <span className="row-title">{title}</span>
        <span className="row-meta tabular">
          {`New tracker${goalPart}${freqPart}${aggPart}`}
        </span>
      </div>
      <div className="row-right">
        {a.icon && (
          <TrackerIcon icon={a.icon} metric={fallbackMetric} size={14} />
        )}
        {showPinned && <span className="mini-tag">Pinned</span>}
      </div>
    </div>
  );
}

function MetricProposalRow({
  action: a,
  title,
  checked,
  showCheck,
  isApplying,
  onToggle,
  data,
  isLinkedParent,
  isBrokenTarget,
}: ProposalRowBaseProps & {
  data: AppData | null;
  isLinkedParent: boolean;
  isBrokenTarget: boolean;
}) {
  const existingMetric = data?.metrics.find((m) => m.id === a.id);
  const unit = a.unit ?? existingMetric?.unit ?? "";
  const hasDiffs =
    a.type === "metric_update" &&
    [a.goal, a.icon, a.unit, a.frequency].some((v) => v !== undefined);
  const fallbackMetric: FallbackMetricSummary = {
    type: a.metric_type || existingMetric?.type || "quantity",
    title: a.title || existingMetric?.title || "",
    unit,
    aggregation: a.aggregation || existingMetric?.aggregation || "sum",
    category: a.category || existingMetric?.category || "",
  };
  const showPinned = a.pinned ?? existingMetric?.pinned;

  if (isLinkedParent) {
    return (
      <LinkedParentMetricRow
        action={a}
        title={title}
        checked={checked}
        showCheck={showCheck}
        isApplying={isApplying}
        onToggle={onToggle}
        isBrokenTarget={isBrokenTarget}
        unit={unit}
        fallbackMetric={fallbackMetric}
        showPinned={showPinned}
      />
    );
  }

  const summaryParts = [
    a.type === "metric" ? "New tracker" : "Update tracker",
    a.metric_type ? a.metric_type.replaceAll("_", " ") : "",
    a.goal ? `${a.goal}${unit ? ` ${unit}` : ""}` : "",
  ].filter(Boolean);
  const summaryText = `${summaryParts.join(" · ")}${a.frequency ? ` ${a.frequency}` : ""}`;

  return (
    <div
      className={`plain-row ${!checked ? "is-skipped" : ""}`}
      onClick={showCheck && !isApplying ? onToggle : undefined}
      style={showCheck ? { cursor: "pointer" } : undefined}
    >
      <div className="plain-row-head">
        <div className="plain-row-title-wrap">
          {showCheck &&
            renderCheckBtn(checked, `Include ${title}`, onToggle, isApplying)}
          <span className="row-title">{title}</span>
        </div>
        <MetricPinnedBadge actionPinned={a.pinned} showPinned={showPinned} />
      </div>
      {hasDiffs ? (
        <MetricUpdateDiffs
          action={a}
          existingMetric={existingMetric}
          unit={unit}
          fallbackMetric={fallbackMetric}
        />
      ) : (
        <span className="row-meta tabular">{summaryText}</span>
      )}
    </div>
  );
}

function formatEntryProposalTitle(
  actionType: Action["type"],
  isDel: boolean,
  title: string,
  valueLabel: string,
): string {
  if (actionType === "metric_entry" && valueLabel) {
    return `Log ${valueLabel} · ${title}`;
  }
  if (isDel && valueLabel) {
    return `${title} · ${valueLabel}`;
  }
  return title;
}

function formatEntryProposalMeta(
  isDel: boolean,
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  entryNotes: string | null | undefined,
  tz: string,
  todayIso: string,
): string {
  const parts: string[] = [];
  if (isDel) parts.push("Delete entry");
  const timePart = [
    startIso ? formatShortDue(startIso, tz, todayIso) : "",
    endIso ? `→ ${formatClock(endIso, tz)}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (timePart) parts.push(timePart);
  if (entryNotes) parts.push(entryNotes);
  return parts.join(" · ");
}

function MetricEntryProposalRow({
  action: a,
  title,
  checked,
  showCheck,
  isApplying,
  onToggle,
  actions,
  data,
  tz,
  todayIso,
  isBroken,
}: ProposalRowBaseProps & {
  actions: Action[];
  data: AppData | null;
  tz: string;
  todayIso: string;
  isBroken: boolean;
}) {
  const isDel = a.type.endsWith("_delete");
  const existingEntry = data?.metricEntries.find((e) => e.id === a.id);
  const refMetric = resolveReferencedMetric(a, actions);
  const metric = data?.metrics.find(
    (m) => m.id === (a.metric_id || existingEntry?.metric_id),
  );
  const unit = a.unit || refMetric?.unit || metric?.unit || "";
  const startIso = a.recorded_at ?? existingEntry?.recorded_at;
  const endIso = a.end_at ?? existingEntry?.end_at;
  const metricType = metric?.type ?? refMetric?.metric_type;
  const rawVal = a.value ?? existingEntry?.value;
  const derivedVal =
    (metricType === "time_interval" || Boolean(endIso)) &&
    (rawVal === undefined || rawVal === 0)
      ? deriveIntervalValue(startIso, endIso, unit)
      : undefined;
  const effectiveVal = derivedVal ?? rawVal;
  const isYesNo = metricType === "yes_no";
  const valueLabel =
    effectiveVal === undefined
      ? ""
      : isYesNo
        ? effectiveVal
          ? "Yes"
          : "No"
        : `${NUMBER_FMT.format(effectiveVal)}${unit ? ` ${unit}` : ""}`;
  const entryNotes = a.notes ?? existingEntry?.notes;
  const isLinkedChild = typeof a.metric_ref === "number";
  const checkLabel = isDel
    ? `Delete ${title}${valueLabel ? ` ${valueLabel}` : ""}`
    : `Log ${valueLabel} ${title}`;

  return (
    <div
      className={`native-row ${isDel ? "is-danger" : ""} ${isBroken ? "is-broken" : ""} ${showCheck ? "is-clickable" : ""} ${!checked ? "is-skipped" : ""}`}
      onClick={showCheck && !isApplying ? onToggle : undefined}
    >
      <div className={isLinkedChild ? "link-gutter has-in" : undefined}>
        {showCheck && renderCheckBtn(checked, checkLabel, onToggle, isApplying)}
      </div>
      <div className="row-body">
        <span className="row-title">
          {formatEntryProposalTitle(a.type, isDel, title, valueLabel)}
        </span>
        <span className="row-meta tabular">
          {formatEntryProposalMeta(isDel, startIso, endIso, entryNotes, tz, todayIso)}
        </span>
      </div>
      <div className="row-right">
        {isBroken ? (
          <span className="mini-tag is-warn">Needs tracker</span>
        ) : isLinkedChild && checked ? (
          <span className="row-meta">Linked</span>
        ) : null}
      </div>
    </div>
  );
}

function JournalProposalRow({
  action: a,
  checked,
  showCheck,
  isApplying,
  onToggle,
}: Omit<ProposalRowBaseProps, "title">) {
  const body = a.body || "";
  const preview = body.length > 88 ? `${body.slice(0, 88)}…` : body;
  return (
    <div className={`plain-row ${!checked ? "is-skipped" : ""}`}>
      <div className="plain-row-head">
        <div className="plain-row-title-wrap">
          {showCheck &&
            renderCheckBtn(checked, `Include journal entry`, onToggle, isApplying)}
          <span className="row-title">
            {a.summary || (a.type === "journal" ? "New journal entry" : "Update journal entry")}
          </span>
        </div>
      </div>
      {body && (
        <details className="inline-disclosure">
          <summary>
            <ChevronRight size={13} strokeWidth={2.3} aria-hidden="true" />
            <span>Full entry</span>
          </summary>
          <div className="disclosure-panel">{body}</div>
        </details>
      )}
      {preview && <p className="excerpt-line">“{preview}”</p>}
    </div>
  );
}

function MemoryProposalRow({
  action: a,
  title,
  checked,
  showCheck,
  isApplying,
  onToggle,
}: ProposalRowBaseProps) {
  const mode = a.type === "memory_update" ? a.mode || "replace" : "replace";
  const firstLine = (a.content || "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  const oldPreview = (a.old_string || "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  const newPreview = (a.new_string || "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  const modeBadge =
    mode === "patch" ? "Patch" : mode === "append" ? "Append" : null;

  return (
    <div className={`plain-row ${!checked ? "is-skipped" : ""}`}>
      <div className="plain-row-head">
        <div className="plain-row-title-wrap">
          {showCheck &&
            renderCheckBtn(checked, `Include ${title}`, onToggle, isApplying)}
          <span className="row-title">{title}</span>
        </div>
        <div className="plain-row-tags">
          {modeBadge && <span className="mini-tag">{modeBadge}</span>}
          {a.pinned && <span className="mini-tag">Pinned</span>}
          {a.filename && <span className="mini-tag is-mono">{a.filename}</span>}
        </div>
      </div>
      {mode === "patch" ? (
        <>
          {oldPreview && <p className="mem-removed-preview">- {oldPreview}</p>}
          {newPreview ? (
            <p className="mem-added-preview">+ {newPreview}</p>
          ) : (
            a.old_string && <p className="mem-added-preview">+ (remove matched text)</p>
          )}
          {(a.old_string || a.new_string) && (
            <details className="inline-disclosure">
              <summary>
                <ChevronRight size={13} strokeWidth={2.3} aria-hidden="true" />
                <span>View patch diff</span>
              </summary>
              <div className="disclosure-panel">
                {`- ${a.old_string || ""}\n+ ${a.new_string || ""}`}
              </div>
            </details>
          )}
        </>
      ) : (
        <>
          {firstLine && <p className="mem-added-preview">+ {firstLine}</p>}
          {a.content && (
            <details className="inline-disclosure">
              <summary>
                <ChevronRight size={13} strokeWidth={2.3} aria-hidden="true" />
                <span>{mode === "append" ? "View appended text" : "View full file"}</span>
              </summary>
              <div className="disclosure-panel">{a.content}</div>
            </details>
          )}
        </>
      )}
    </div>
  );
}


function ProfileProposalRow({
  action: a,
  checked,
  showCheck,
  isApplying,
  onToggle,
}: ProposalRowBaseProps) {
  const mode =
    a.mode ||
    (a.profile_md !== undefined ? "replace" : undefined);
  const cleanSection = (a.section || "").replace(/^#{1,6}\s+/, "").trim();
  const oldPreview = (a.old_text || "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  const newPreview = (a.new_text || "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean);
  const appendPreview = (a.content || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const modeBadge =
    mode === "patch"
      ? "Patch"
      : mode === "append_section"
        ? cleanSection
          ? `+ under ## ${cleanSection}`
          : "Append"
        : mode === "replace"
          ? "Full draft"
          : null;

  return (
    <div className={`plain-row ${!checked ? "is-skipped" : ""}`}>
      <div className="plain-row-head">
        <div className="plain-row-title-wrap">
          {showCheck &&
            renderCheckBtn(checked, "Include Profile.md update", onToggle, isApplying)}
          <span className="row-title">Profile.md</span>
        </div>
        <div className="plain-row-tags">
          {modeBadge && <span className="mini-tag">{modeBadge}</span>}
          {a.name && <span className="mini-tag">{a.name}</span>}
          {a.timezone && <span className="mini-tag is-mono">{a.timezone}</span>}
        </div>
      </div>

      {mode === "patch" && (
        <>
          {oldPreview && <p className="mem-removed-preview">- {oldPreview}</p>}
          {newPreview ? (
            <p className="mem-added-preview">+ {newPreview}</p>
          ) : (
            a.old_text && <p className="mem-added-preview">+ (remove matched text)</p>
          )}
          {((a.old_text && a.old_text.includes("\n")) ||
            (a.new_text && a.new_text.includes("\n"))) && (
            <details className="inline-disclosure">
              <summary>
                <ChevronRight size={13} strokeWidth={2.3} aria-hidden="true" />
                <span>View full diff</span>
              </summary>
              <div className="disclosure-panel">
                {`- ${a.old_text || ""}\n+ ${a.new_text || ""}`}
              </div>
            </details>
          )}
        </>
      )}

      {mode === "append_section" && (
        <>
          {appendPreview.map((line, idx) => (
            <p key={idx} className="mem-added-preview">
              + {line.replace(/^[-*+]\s+/, "")}
            </p>
          ))}
        </>
      )}

      {mode === "replace" && a.profile_md !== undefined && (
        <pre className="profile-draft-preview">{a.profile_md}</pre>
      )}
    </div>
  );
}

function DefaultProposalRow({
  action: a,
  title,
  checked,
  showCheck,
  isApplying,
  onToggle,
}: ProposalRowBaseProps) {
  const isDel = a.type.endsWith("_delete");
  return (
    <div
      className={`native-row ${isDel ? "is-danger" : ""} ${!checked ? "is-skipped" : ""}`}
    >
      {showCheck &&
        renderCheckBtn(checked, `Include ${title}`, onToggle, isApplying)}
      <div className="row-body">
        <span className="row-title">{title}</span>
        <span className="row-meta">
          {String(a.type || "change").replaceAll("_", " ")}
        </span>
      </div>
    </div>
  );
}

function PendingProposalRow({
  action: a,
  actions,
  data,
  tagColorMap,
  tz,
  todayIso,
  checked,
  showCheck,
  isApplying,
  isLinkedParent,
  isBrokenTarget,
  isBrokenRef,
  onToggle,
}: {
  action: Action;
  actions: Action[];
  data: AppData | null;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  todayIso: string;
  checked: boolean;
  showCheck: boolean;
  isApplying: boolean;
  isLinkedParent: boolean;
  isBrokenTarget: boolean;
  isBrokenRef: boolean;
  onToggle: () => void;
}) {
  const title = actionTitle(a, data, actions);
  const baseProps: ProposalRowBaseProps = {
    action: a,
    title,
    checked,
    showCheck,
    isApplying,
    onToggle,
  };

  if (a.type === "task" || a.type === "task_update" || a.type === "task_delete") {
    return (
      <TaskProposalRow
        {...baseProps}
        data={data}
        tagColorMap={tagColorMap}
        tz={tz}
        todayIso={todayIso}
      />
    );
  }
  if (a.type === "metric" || a.type === "metric_update") {
    return (
      <MetricProposalRow
        {...baseProps}
        data={data}
        isLinkedParent={isLinkedParent}
        isBrokenTarget={isBrokenTarget}
      />
    );
  }
  if (
    a.type === "metric_entry" ||
    a.type === "metric_entry_update" ||
    a.type === "metric_entry_delete"
  ) {
    return (
      <MetricEntryProposalRow
        {...baseProps}
        actions={actions}
        data={data}
        tz={tz}
        todayIso={todayIso}
        isBroken={isBrokenRef}
      />
    );
  }
  if (a.type === "journal" || a.type === "journal_update") {
    return (
      <JournalProposalRow
        action={a}
        checked={checked}
        showCheck={showCheck}
        isApplying={isApplying}
        onToggle={onToggle}
      />
    );
  }
  if (a.type === "memory" || a.type === "memory_update") {
    return <MemoryProposalRow {...baseProps} />;
  }
  if (a.type === "profile") {
    return <ProfileProposalRow {...baseProps} />;
  }
  return <DefaultProposalRow {...baseProps} />;
}

const PendingProposalCard = memo(function PendingProposalCard({
  messageId,
  actions,
  data,
  tagColorMap,
  tz,
  todayIso,
  animateProposal,
  isApplying,
  deselectedIndices,
  onApply,
  onToggleIndex,
  onDismiss,
}: PendingProposalCardProps) {
  const total = actions.length;
  const {
    selectedIndices,
    hasAnyDelete,
    brokenRefs,
    brokenTargets,
    referencedMetricIndices,
  } = useMemo(() => {
    const selected: number[] = [];
    const broken = new Set<number>();
    const targets = new Set<number>();
    const referenced = new Set<number>();
    let anyDelete = false;
    actions.forEach((a, i) => {
      const isSelected = !deselectedIndices?.has(i);
      if (isSelected) selected.push(i);
      if (a.type.endsWith("_delete")) anyDelete = true;
      if (a.type === "metric_entry" && typeof a.metric_ref === "number") {
        referenced.add(a.metric_ref);
        if (isSelected && deselectedIndices?.has(a.metric_ref)) {
          broken.add(i);
          targets.add(a.metric_ref);
        }
      }
    });
    return {
      selectedIndices: selected,
      hasAnyDelete: anyDelete,
      brokenRefs: broken,
      brokenTargets: targets,
      referencedMetricIndices: referenced,
    };
  }, [actions, deselectedIndices]);
  const selectedCount = selectedIndices.length;
  const isSingleDelete = total === 1 && actions[0].type.endsWith("_delete");
  const hasBrokenLink = brokenRefs.size > 0;
  const canApply = !isApplying && selectedCount > 0 && !hasBrokenLink;
  const railColor = hasBrokenLink ? "#d97706" : "#93c5fd";

  return (
    <section
      className={`action-card ${isSingleDelete || hasAnyDelete ? "is-destructive" : ""} ${animateProposal ? "ai-proposal-enter" : ""}`}
      aria-label={total === 1 ? "Suggested change" : `${total} suggested changes`}
    >
      <div className="row-stack" style={{ "--link-rail": railColor } as CSSProperties}>
        {actions.map((a, i) => (
          <PendingProposalRow
            key={i}
            action={a}
            actions={actions}
            data={data}
            tagColorMap={tagColorMap}
            tz={tz}
            todayIso={todayIso}
            checked={!deselectedIndices?.has(i)}
            showCheck={total > 1}
            isApplying={isApplying}
            isLinkedParent={referencedMetricIndices.has(i)}
            isBrokenTarget={brokenTargets.has(i)}
            isBrokenRef={brokenRefs.has(i)}
            onToggle={() => onToggleIndex(messageId, i)}
          />
        ))}
      </div>

      {hasBrokenLink && (
        <div className="inline-note is-warn" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>Select the new tracker together with its entry to apply.</span>
        </div>
      )}

      {isSingleDelete && (
        <div className="inline-note is-danger">
          <AlertCircle size={14} aria-hidden="true" />
          <span>Permanently removes this item from your workspace.</span>
        </div>
      )}

      <div className="card-footer">
        {isSingleDelete ? (
          <>
            <button
              type="button"
              className="btn btn-delete-soft"
              disabled={!canApply}
              onClick={() => onApply(messageId)}
            >
              <Trash2 size={13.5} aria-hidden="true" />
              <span>{isApplying ? "Deleting…" : "Delete"}</span>
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={isApplying}
              onClick={() => onDismiss(messageId)}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            {total > 1 ? (
              <span className="card-footer-status tabular">
                {selectedCount} of {total} selected
              </span>
            ) : actions[0].type === "journal" ? (
              <span className="card-footer-status">Verbatim kept</span>
            ) : (
              <span />
            )}
            <div className="card-footer-btns">
              <button
                type="button"
                className="btn btn-quiet"
                disabled={isApplying}
                onClick={() => onDismiss(messageId)}
              >
                Dismiss
              </button>
              <button
                type="button"
                className="btn btn-ink tabular"
                disabled={!canApply}
                onClick={() =>
                  onApply(messageId, selectedCount < total ? selectedIndices : undefined)
                }
              >
                {isApplying ? "Saving…" : primaryCtaLabel(actions, selectedCount, total)}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
});

type ChatMessageItemProps = {
  message: Message;
  previousUserContent: string | null;
  previousUserId: string | null;
  data: AppData | null;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  todayIso: string;
  isStreaming: boolean;
  isApplying: boolean;
  isLastAssistant: boolean;
  aiBusy: boolean;
  aiConfigured: boolean;
  animateEnter: boolean;
  animateProposal: boolean;
  isCopied: boolean;
  isRegenerating: boolean;
  isDismissed: boolean;
  deselectedIndices: Set<number> | undefined;
  actionSnapshots: AppliedActionSnapshot[] | undefined;
  onCopy: (id: string, text: string) => void;
  onRegenerate: (id: string, userText: string, userMessageId?: string | null) => void;
  onEditMessage: (id: string, nextText: string) => void;
  onApplyProposal: (id: string, selectedIndices?: number[]) => void;
  onToggleActionIndex: (messageId: string, idx: number) => void;
  onToggleDismissProposal: (id: string) => void;
};

function UserMessageEditor({
  draft,
  aiBusy,
  onChange,
  onCancel,
  onSubmit,
}: {
  draft: string;
  aiBusy: boolean;
  onChange: (next: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="msg-edit-box">
      <textarea
        className="msg-edit-input"
        value={draft}
        rows={Math.min(6, Math.max(2, draft.split("\n").length))}
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onCancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
      <div className="msg-edit-actions">
        <button type="button" className="msg-edit-cancel" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="msg-edit-save"
          disabled={aiBusy || !draft.trim()}
          onClick={onSubmit}
        >
          Send
        </button>
      </div>
    </div>
  );
}

function UserMessageItem({
  message: m,
  timeLabel,
  aiBusy,
  aiConfigured,
  animateEnter,
  isCopied,
  onCopy,
  onEditMessage,
}: {
  message: Message;
  timeLabel: string;
  aiBusy: boolean;
  aiConfigured: boolean;
  animateEnter: boolean;
  isCopied: boolean;
  onCopy: (id: string, content: string) => void;
  onEditMessage: (id: string, nextContent: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(m.content);

  const cancelEdit = () => {
    setIsEditing(false);
    setEditDraft(m.content);
  };

  const submitEdit = () => {
    const next = editDraft.trim();
    if (!next || aiBusy) return;
    setIsEditing(false);
    onEditMessage(m.id, next);
  };

  return (
    <div className={`msg-user-group ${animateEnter ? "ai-msg-enter" : ""}`}>
      {!!m.images?.length && (
        <div className="msg-user-images">
          {m.images.map((img, idx) => (
            <img
              key={`${m.id}-img-${idx}`}
              src={img.previewUrl}
              alt={img.name}
              className="msg-user-thumb"
            />
          ))}
        </div>
      )}
      {!!m.documents?.length && (
        <div className="msg-user-memories">
          {m.documents.map((doc, idx) => (
            <span key={`${m.id}-doc-${idx}`} className="msg-user-memory msg-user-file">
              <Paperclip size={14} strokeWidth={2} aria-hidden="true" />
              <span className="msg-user-memory-label">
                {doc.name}
                {doc.kind === "pdf" && doc.pageCount ? ` · ${doc.pageCount}p` : ""}
              </span>
            </span>
          ))}
        </div>
      )}
      {!!m.memories?.length && (
        <div className="msg-user-memories">
          {m.memories.map((mem) => (
            <span key={`${m.id}-mem-${mem.id}`} className="msg-user-memory">
              <FileText size={16} strokeWidth={2} aria-hidden="true" />
              <span className="msg-user-memory-label">{mem.title}</span>
            </span>
          ))}
        </div>
      )}
      {isEditing ? (
        <UserMessageEditor
          draft={editDraft}
          aiBusy={aiBusy}
          onChange={setEditDraft}
          onCancel={cancelEdit}
          onSubmit={submitEdit}
        />
      ) : (
        <div className="msg-user">{m.content}</div>
      )}
      {!isEditing && (
        <div className="msg-footer msg-footer-user">
          {!!m.content && (
            <div
              className={`msg-actions ${isCopied ? "is-visible" : ""}`}
              role="group"
              aria-label="Message actions"
            >
              {aiConfigured && (
                <button
                  type="button"
                  className="icon-action"
                  disabled={aiBusy}
                  aria-label="Edit message"
                  title="Edit message"
                  onClick={() => {
                    setEditDraft(m.content);
                    setIsEditing(true);
                  }}
                >
                  <Pencil size={13.5} strokeWidth={1.9} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className={`icon-action ${isCopied ? "is-done" : ""}`}
                aria-label={isCopied ? "Copied" : "Copy message"}
                title={isCopied ? "Copied" : "Copy message"}
                onClick={() => onCopy(m.id, m.content)}
              >
                {isCopied ? (
                  <Check size={13.5} strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <Copy size={14} strokeWidth={1.9} aria-hidden="true" />
                )}
              </button>
            </div>
          )}
          <time className="msg-time tabular" dateTime={m.created_at}>
            {timeLabel}
          </time>
        </div>
      )}
    </div>
  );
}

function AssistantProposalSection({
  message: m,
  data,
  tagColorMap,
  tz,
  todayIso,
  animateProposal,
  isApplying,
  isDismissed,
  deselectedIndices,
  actionSnapshots,
  onApplyProposal,
  onToggleActionIndex,
  onToggleDismissProposal,
}: Pick<
  ChatMessageItemProps,
  | "message"
  | "data"
  | "tagColorMap"
  | "tz"
  | "todayIso"
  | "animateProposal"
  | "isApplying"
  | "isDismissed"
  | "deselectedIndices"
  | "actionSnapshots"
  | "onApplyProposal"
  | "onToggleActionIndex"
  | "onToggleDismissProposal"
>) {
  if (!m.proposal?.length) return null;
  if (m.applied) {
    return (
      <AppliedReceiptList
        actions={m.proposal}
        snapshots={actionSnapshots}
        data={data}
        tz={tz}
        todayIso={todayIso}
      />
    );
  }
  if (isDismissed) {
    return (
      <div className="dismissed-stub">
        <div className="dismissed-stub-text">
          <XCircle size={13.5} aria-hidden="true" />
          <span>Hidden · {stubSummary(m.proposal, data)}</span>
        </div>
        <button
          type="button"
          className="stub-restore"
          onClick={() => onToggleDismissProposal(m.id)}
        >
          Restore
        </button>
      </div>
    );
  }
  return (
    <PendingProposalCard
      messageId={m.id}
      actions={m.proposal}
      data={data}
      tagColorMap={tagColorMap}
      tz={tz}
      todayIso={todayIso}
      animateProposal={animateProposal}
      isApplying={isApplying}
      deselectedIndices={deselectedIndices}
      onApply={onApplyProposal}
      onToggleIndex={onToggleActionIndex}
      onDismiss={onToggleDismissProposal}
    />
  );
}

function AssistantMessageItem(props: ChatMessageItemProps & { timeLabel: string }) {
  const {
    message: m,
    timeLabel,
    previousUserContent,
    previousUserId,
    isStreaming,
    aiBusy,
    aiConfigured,
    animateEnter,
    isCopied,
    isRegenerating,
    onCopy,
    onRegenerate,
  } = props;
  const isInterrupted = !isStreaming && (m.status === "stopped" || m.status === "error");
  const showInterruptedRow = isInterrupted || (!isStreaming && !m.content);
  const formattedContent = m.content ? (
    <AssistantMarkdown content={m.content} streaming={isStreaming} />
  ) : null;
  const canShowActions = !isStreaming && !!m.content;
  const canRetry = !isStreaming && !!previousUserContent && aiConfigured;
  const showRegenerate = canShowActions && canRetry;
  const showClaimGuard =
    !showInterruptedRow && !m.proposal_error && hasUnbackedMutationClaim(m.content, m.proposal);

  return (
    <article className={`turn ${animateEnter ? "ai-msg-enter" : ""}`}>
      <div className="msg-assistant">
        <div className="prose">
          {formattedContent ?? <p>Reply interrupted. Tap Retry to try again.</p>}
        </div>

        {showInterruptedRow && (
          <div className="msg-interrupted-row" role="status">
            <span className="msg-interrupted-badge">
              <AlertCircle size={12} aria-hidden="true" />
              <span>{m.status === "error" ? "Interrupted (error)" : "Interrupted"}</span>
            </span>
            {canRetry && (
              <button
                type="button"
                className="stub-restore"
                disabled={aiBusy}
                onClick={() => onRegenerate(m.id, previousUserContent, previousUserId)}
              >
                <RotateCcw size={11.5} strokeWidth={2.2} aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {m.proposal_error && (
          <div className="error-row" role="alert">
            <div className="error-row-msg">
              <AlertCircle size={14} aria-hidden="true" />
              <span>{m.proposal_error}</span>
            </div>
          </div>
        )}

        {showClaimGuard && (
          <div className="claim-guard-notice" role="status">
            <div className="claim-guard-notice-msg">
              <AlertTriangle size={13} aria-hidden="true" />
              <span>No changes were queued — tap Retry or ask to apply</span>
            </div>
            {showRegenerate && (
              <button
                type="button"
                className="stub-restore"
                disabled={aiBusy}
                onClick={() => onRegenerate(m.id, previousUserContent, previousUserId)}
              >
                Retry
              </button>
            )}
          </div>
        )}

        <AssistantProposalSection {...props} />

        <div className="msg-footer">
          <time className="msg-time tabular" dateTime={m.created_at}>
            {timeLabel}
          </time>
          {canShowActions && (
            <div
              className={`msg-actions ${showRegenerate || isCopied ? "is-visible" : ""}`}
              role="group"
              aria-label="Reply actions"
            >
              <button
                type="button"
                className={`icon-action ${isCopied ? "is-done" : ""}`}
                aria-label={isCopied ? "Copied" : "Copy response"}
                title={isCopied ? "Copied" : "Copy response"}
                onClick={() => onCopy(m.id, m.content)}
              >
                {isCopied ? (
                  <Check size={13.5} strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <Copy size={14} strokeWidth={1.9} aria-hidden="true" />
                )}
              </button>
              {showRegenerate && (
                <button
                  type="button"
                  className="icon-action"
                  disabled={aiBusy}
                  aria-label="Regenerate response"
                  title="Regenerate response"
                  onClick={() => onRegenerate(m.id, previousUserContent, previousUserId)}
                >
                  <RefreshCw
                    size={13.5}
                    strokeWidth={1.9}
                    className={isRegenerating ? "ai-icon-spin-once" : undefined}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

const ChatMessageItem = memo(function ChatMessageItem(props: ChatMessageItemProps) {
  const timeLabel =
    formatClock(props.message.created_at, props.tz) ||
    formatDue(props.message.created_at, props.tz);

  if (props.message.role === "user") {
    return (
      <UserMessageItem
        message={props.message}
        timeLabel={timeLabel}
        aiBusy={props.aiBusy}
        aiConfigured={props.aiConfigured}
        animateEnter={props.animateEnter}
        isCopied={props.isCopied}
        onCopy={props.onCopy}
        onEditMessage={props.onEditMessage}
      />
    );
  }
  return <AssistantMessageItem {...props} timeLabel={timeLabel} />;
});

const ChatThreadRow = memo(function ChatThreadRow(
  props: ChatMessageItemProps & {
    thinkingText?: string;
    toolEvents?: ToolActivityEvent[];
    thinkingDurationSec?: number;
  },
) {
  const { thinkingText, toolEvents, thinkingDurationSec, ...itemProps } = props;
  const hasActivity = Boolean(thinkingText) || Boolean(toolEvents && toolEvents.length > 0);
  return (
    <div className="msg-group-wrap">
      {hasActivity && (
        <ThinkingBlock
          text={thinkingText}
          toolEvents={toolEvents}
          durationSec={thinkingDurationSec}
        />
      )}
      <ChatMessageItem {...itemProps} />
    </div>
  );
});

export type ChatDrawerProps = {
  closing: boolean;
  data: AppData | null;
  view: View;
  tag: string;
  calendarDate: string;
  pending: number;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  now: Date;
  recovery: boolean;
  chatMessages: Message[];
  pendingChat: Message[];
  lastAssistantId: string | null;
  streamingReplyId: string | null;
  aiBusy: boolean;
  aiProgress: boolean;
  aiError: string;
  clearingAi: boolean;
  confirmClear: boolean;
  prompt: string;
  attachedMemories: string[];
  attachedImages: AttachedImage[];
  attachedFiles?: AttachedFileItem[];
  models: AiModelOption[];
  selectedModel: string;
  thinkingEnabled: boolean;
  thinkingByMessageId: Record<string, string>;
  toolEventsByMessageId?: Record<string, ToolActivityEvent[]>;
  thinkingDurationByMessageId?: Record<string, number>;
  streamChannel: StreamChannel;
  busyIds: Set<string>;
  liveMessageIds: Set<string>;
  liveProposalIds: Set<string>;
  copiedId: string | null;
  regenId: string | null;
  dismissedProposals: Set<string>;
  deselectedActions: Record<string, Set<number>>;
  appliedSnapshots: Record<string, AppliedActionSnapshot[]>;
  followChatRef: MutableRefObject<boolean>;
  chatScrollRef: RefObject<HTMLDivElement | null>;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  bottomRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onOpenSettings: (tab?: "memories" | "profile" | "model" | "app") => void;
  onPromptChange: (value: string) => void;
  onSendPrompt: (e?: FormEvent) => void;
  onStopPrompt?: () => void;
  voiceState?: "idle" | "listening" | "permission_needed";
  voiceSurface?: "orb" | "inline" | null;
  voiceTranscript?: string;
  voiceRms?: number;
  onStartVoice?: () => void;
  onStopVoice?: () => void;
  onVoiceDone?: () => void;
  onVoiceSend?: () => void;
  onRetryPrompt: () => void;
  onStartPrompt: (value: string) => void;
  onClearAsk: () => void;
  onClearCancel: () => void;
  onClearConfirm: () => void;
  onToggleMemory: (id: string) => void;
  onDetachMemory: (id: string) => void;
  onAddImages: (files: FileList) => void;
  onDetachImage: (id: string) => void;
  onAddFiles?: (files: FileList) => void;
  onDetachFile?: (id: string) => void;
  onSelectModel: (modelId: string) => void;
  onToggleThinking: () => void;
  onCopy: (id: string, text: string) => void;
  onRegenerate: (id: string, userText: string, userMessageId?: string | null) => void;
  onEditMessage: (id: string, nextText: string) => void;
  onApplyProposal: (id: string, selectedIndices?: number[]) => void;
  onToggleActionIndex: (messageId: string, idx: number) => void;
  onToggleDismissProposal: (id: string) => void;
};

const ThinkingBlock = memo(function ThinkingBlock({
  text = "",
  toolEvents = [],
  streaming = false,
  defaultOpen = false,
  startedAt = null,
  endedAt = null,
  durationSec,
}: {
  text?: string;
  toolEvents?: ToolActivityEvent[];
  streaming?: boolean;
  defaultOpen?: boolean;
  startedAt?: number | null;
  endedAt?: number | null;
  durationSec?: number;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [elapsedSec, setElapsedSec] = useState(() => {
    if (durationSec && durationSec > 0) return durationSec;
    if (startedAt != null) {
      const end = endedAt ?? Date.now();
      return Math.max(1, Math.round((end - startedAt) / 1000));
    }
    return 0;
  });
  const [throttledText, setThrottledText] = useState(text);
  const startedAtRef = useRef<number | null>(startedAt);
  const userToggledRef = useRef(false);
  const prevStreamingRef = useRef(streaming);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const hasText = text.length > 0;
  const hasTools = toolEvents.length > 0;
  const activeTool = hasTools
    ? [...toolEvents].reverse().find((ev) => ev.status === "running")
    : undefined;
  const isActive = streaming || Boolean(activeTool);
  const hasError = toolEvents.some((ev) => ev.status === "error");
  const isExpandable = hasText || toolEvents.length > 1;
  const isOpen = isExpandable && open;

  useEffect(() => {
    const delay = isActive ? 140 : 0;
    const timer = window.setTimeout(() => setThrottledText(text), delay);
    return () => window.clearTimeout(timer);
  }, [text, isActive]);

  const effectiveText = isActive ? throttledText || text : text;
  const cleanedThought = useMemo(
    () =>
      effectiveText
        ? effectiveText
            .replace(/\\n/g, "\n")
            .replace(
              /\b\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}):\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g,
              "$1",
            )
        : "",
    [effectiveText],
  );
  const formattedText = cleanedThought ? (
    <AssistantMarkdown content={cleanedThought} compact />
  ) : null;

  useEffect(() => {
    if (prevStreamingRef.current && !isActive && !userToggledRef.current) {
      const timer = window.setTimeout(() => setOpen(false), 0);
      prevStreamingRef.current = isActive;
      return () => window.clearTimeout(timer);
    }
    prevStreamingRef.current = isActive;
  }, [isActive]);

  useEffect(() => {
    if (startedAt != null) {
      startedAtRef.current = startedAt;
    }
  }, [startedAt]);

  useEffect(() => {
    if (!isActive) return;
    if (startedAtRef.current === null) {
      startedAtRef.current = startedAt ?? Date.now();
    }
    const tick = () => {
      const anchor = startedAt ?? startedAtRef.current;
      if (anchor !== null) {
        setElapsedSec(Math.max(1, Math.round((Date.now() - anchor) / 1000)));
      }
    };
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [isActive, startedAt]);

  useEffect(() => {
    if (isActive && isOpen && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [effectiveText, isActive, isOpen]);

  if (!hasText && !hasTools) return null;

  const displaySec =
    durationSec && durationSec > 0
      ? durationSec
      : startedAt != null && endedAt != null
        ? Math.max(1, Math.round((endedAt - startedAt) / 1000))
        : elapsedSec;

  const primaryLabel = activeTool
    ? activeTool.label
    : isActive
      ? displaySec > 0
        ? `Thinking… ${displaySec}s`
        : "Thinking…"
      : hasText
        ? displaySec > 0
          ? `Thought for ${displaySec}s`
          : "Thought process"
        : toolEvents.length > 1
          ? `${toolEvents.length} workspace checks`
          : toolEvents[0].label;

  const metaText =
    hasText && hasTools && !activeTool
      ? `${toolEvents.length} ${toolEvents.length === 1 ? "tool" : "tools"}`
      : !hasText && !activeTool && toolEvents.length === 1
        ? toolEvents[0].detail
        : undefined;

  return (
    <div
      className={`thinking-card ${isOpen ? "is-open" : ""} ${!hasText && hasError ? "is-error" : ""} ${isExpandable ? "" : "is-static"}`}
    >
      <button
        type="button"
        className="thinking-toggle"
        aria-expanded={isExpandable ? isOpen : undefined}
        disabled={!isExpandable}
        onClick={
          isExpandable
            ? () => {
                userToggledRef.current = true;
                setOpen((v) => !v);
              }
            : undefined
        }
      >
        <span className="thinking-toggle-left">
          {isActive ? (
            <span className="thinking-dot" aria-hidden="true" />
          ) : !hasText && hasError ? (
            <AlertCircle size={13} strokeWidth={2.2} className="thinking-icon is-error" aria-hidden="true" />
          ) : !hasText ? (
            <Check size={13} strokeWidth={2.4} className="thinking-icon is-done" aria-hidden="true" />
          ) : (
            <Brain size={13} strokeWidth={2} className="thinking-icon" aria-hidden="true" />
          )}
          <span className="thinking-title">{primaryLabel}</span>
          {metaText ? (
            <span className="thinking-meta">
              {hasText ? "· " : ""}
              {metaText}
            </span>
          ) : null}
        </span>
        {isExpandable && (
          <ChevronRight
            size={14}
            strokeWidth={2}
            className="thinking-chevron"
            aria-hidden="true"
          />
        )}
      </button>
      {isExpandable && (
        <div className="thinking-collapse" aria-hidden={!isOpen}>
          <div className="thinking-collapse-inner">
            {hasTools && (
              <div className="thinking-tools">
                {toolEvents.map((ev) => (
                  <div key={ev.id} className={`thinking-tool-row is-${ev.status}`}>
                    <span className="thinking-tool-icon" aria-hidden="true">
                      {ev.status === "running" ? (
                        <span className="thinking-dot" />
                      ) : ev.status === "error" ? (
                        <AlertCircle size={12} strokeWidth={2.2} />
                      ) : (
                        <Check size={12} strokeWidth={2.4} />
                      )}
                    </span>
                    <span className="thinking-tool-label">{ev.label}</span>
                    {ev.detail ? (
                      <span className="thinking-tool-detail">{ev.detail}</span>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            {hasText && (
              <div ref={bodyRef} className="thinking-body">
                <div className="thinking-body-rail">{formattedText}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

// Smoothly reveals incoming text at ~100 chars/sec with adaptive catch-up and subtle fade-in.
function FluidStreamingText({
  text,
  showCursor,
}: {
  text: string;
  showCursor: boolean;
}) {
  const [shown, setShown] = useState(text.length);
  const targetRef = useRef(text);
  const shownRef = useRef(text.length);
  const lastFrameRef = useRef(0);
  const lastCommitRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    targetRef.current = text;
    if (text.length < shownRef.current) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      shownRef.current = text.length;
      const resetTimer = window.setTimeout(() => setShown(text.length), 0);
      return () => window.clearTimeout(resetTimer);
    }
    if (rafRef.current !== null) return;
    lastFrameRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(8, now - lastFrameRef.current));
      lastFrameRef.current = now;
      const target = targetRef.current;
      const current = shownRef.current;
      if (current < target.length) {
        const next = smoothRevealIndex(current, target.length, dt, target, 100);
        const wholeNext = Math.floor(next);
        shownRef.current = next;
        if (wholeNext >= target.length || now - lastCommitRef.current >= 50) {
          lastCommitRef.current = now;
          setShown(wholeNext);
        }
        rafRef.current = requestAnimationFrame(tick);
      } else {
        setShown(target.length);
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [text]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const visible = text.slice(0, Math.min(shown, text.length));

  return (
    <div className="prose">
      <AssistantMarkdown content={visible} streaming={showCursor} />
    </div>
  );
}

// Isolated subscriber so token updates NEVER re-render Workspace or sibling messages.
const LiveStreamingMessage = memo(function LiveStreamingMessage({
  channel,
  fallbackLabel,
}: {
  channel: StreamChannel;
  fallbackLabel: string;
}) {
  const snap = useSyncExternalStore(
    channel.subscribe,
    () => channel.getSnapshot(),
    () => channel.getSnapshot(),
  );

  if (!snap.active) return null;

  const hasContent = snap.reply.length > 0;
  const hasThinking = snap.thinking.length > 0;
  const hasTools = snap.toolEvents.length > 0;
  const hasRunningTool = snap.toolEvents.some((ev) => ev.status === "running");
  const retryLabel = snap.retrying
    ? `Retrying (${snap.retrying.attempt}/${snap.retrying.maxAttempts})…`
    : null;
  // Stay active across multi-round tool calls until final reply tokens begin streaming.
  const isThinkingActive =
    !hasContent &&
    (snap.phase === "thinking" ||
      snap.phase === "tool_running" ||
      hasRunningTool ||
      hasThinking ||
      hasTools);

  if (!hasContent && !hasThinking && !hasTools) {
    return (
      <AiThinkingIndicator
        label={retryLabel ?? (snap.hasProgress ? "Working through your request…" : fallbackLabel)}
      />
    );
  }

  return (
    <div className="msg msg-assistant is-streaming">
      {(hasThinking || hasTools) && (
        <ThinkingBlock
          text={snap.thinking}
          toolEvents={snap.toolEvents}
          streaming={isThinkingActive}
          defaultOpen={isThinkingActive}
          startedAt={snap.thinkingStartedAt}
          endedAt={snap.thinkingEndedAt}
        />
      )}
      {retryLabel && <AiThinkingIndicator label={retryLabel} />}
      {hasContent ? (
        <FluidStreamingText text={snap.reply} showCursor={true} />
      ) : (
        !retryLabel && !isThinkingActive && !hasTools && <AiThinkingIndicator label="Thinking…" />
      )}
    </div>
  );
});

const INLINE_WAVE_BARS = 48;

function InlineVoiceBar({
  transcript,
  rms,
  onCancel,
  onDone,
  onSend,
}: {
  transcript: string;
  rms: number;
  onCancel?: () => void;
  onDone?: () => void;
  onSend?: () => void;
}) {
  const [bars, setBars] = useState<number[]>(() => Array(INLINE_WAVE_BARS).fill(0));
  const rmsRef = useRef(0);

  useEffect(() => {
    rmsRef.current = Number.isFinite(rms) ? Math.max(0, Math.min(1, rms)) : 0;
  }, [rms]);

  useEffect(() => {
    const id = setInterval(() => {
      const nextVal = rmsRef.current;
      setBars((prev) => [...prev.slice(1), nextVal]);
    }, 70);
    return () => clearInterval(id);
  }, []);

  const hasTranscript = transcript.trim().length > 0;

  return (
    <div className="voice-inline-wrap" role="group" aria-label="Inline voice dictation">
      {hasTranscript && (
        <p className="voice-inline-preview" role="status" aria-live="polite">
          {transcript}
        </p>
      )}
      <div className="voice-inline-bar">
        <button
          type="button"
          className="voice-inline-btn is-cancel"
          aria-label="Cancel voice input"
          onClick={onCancel}
        >
          <X size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>

        <div className="voice-inline-wave" aria-hidden="true">
          {bars.map((val, idx) => (
            <span
              key={idx}
              className="voice-inline-wave-bar"
              style={{ transform: `scaleY(${Math.max(0.125, (3 + val * 21) / 24).toFixed(3)})` }}
            />
          ))}
        </div>

        <div className="voice-inline-actions">
          <button
            type="button"
            className="voice-inline-btn is-done"
            aria-label="Done and edit in chat"
            onClick={onDone}
          >
            <Check size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="voice-inline-btn is-send"
            aria-label="Send voice message"
            disabled={!hasTranscript}
            onClick={onSend}
          >
            <ArrowUp size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

const VIEW_LABELS: Record<ChatDrawerProps["view"], string> = {
  today: "Today",
  upcoming: "Upcoming",
  tracker: "Tracker",
  journal: "Journal",
};

const STARTER_ITEMS_BY_VIEW: Record<
  ChatDrawerProps["view"],
  { icon: typeof Sun; label: string; prompt: string }[]
> = {
  upcoming: [
    {
      icon: CalendarDays,
      label: "Prepare for upcoming exam",
      prompt: "I have a test coming up. Help me make a preparation plan.",
    },
    {
      icon: Sun,
      label: "Spot schedule conflicts",
      prompt:
        "Review my upcoming tasks with their times and flag any overlaps or busy days.",
    },
    {
      icon: BookOpen,
      label: "Sort unscheduled tasks",
      prompt:
        "Look at my unscheduled tasks and suggest realistic times for the next few days.",
    },
  ],
  tracker: [
    {
      icon: ChartNoAxesCombined,
      label: "How are my trackers doing?",
      prompt:
        "Summarize my water, sleep, focus, and habit progress for today and this week.",
    },
    {
      icon: Sparkles,
      label: "Log 500 ml water",
      prompt: "Log 500 ml of water right now.",
    },
    {
      icon: Plus,
      label: "Create a daily habit tracker",
      prompt:
        "Help me set up a new daily habit tracker with a fitting icon and pin it to Today.",
    },
  ],
  journal: [
    {
      icon: BookOpen,
      label: "Untangle a brain dump",
      prompt:
        "I have a lot on my mind. Help me sort through it, one question at a time.",
    },
    {
      icon: Sparkles,
      label: "Reflect on recent entries",
      prompt:
        "Look at my recent journal entries and highlight one pattern and one small next step.",
    },
    {
      icon: Check,
      label: "Turn notes into tasks",
      prompt:
        "Review my latest journal entry and propose actionable tasks without duplicating existing ones.",
    },
  ],
  today: [
    {
      icon: Sun,
      label: "Plan today realistically",
      prompt:
        "Help me choose a realistic plan for today using my current tasks and their times.",
    },
    {
      icon: ChartNoAxesCombined,
      label: "Check today's progress",
      prompt:
        "Give me a quick snapshot of today's tasks, overdue items, and pinned habits.",
    },
    {
      icon: BookOpen,
      label: "Untangle a brain dump",
      prompt:
        "I have a lot on my mind. Help me sort through it, one question at a time.",
    },
  ],
};

function useDismissOnOutsideOrEscape(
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

function computeOpenCountLabel(
  view: ChatDrawerProps["view"],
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

function buildThreadRows(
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

function ModelPickerPopover({
  isAutoModel,
  activeModel,
  selectedModel,
  onSelectAuto,
  onClose,
  onOpenAllModels,
}: {
  isAutoModel: boolean;
  activeModel: AiModelOption | undefined;
  selectedModel: string;
  onSelectAuto: () => void;
  onClose: () => void;
  onOpenAllModels: () => void;
}) {
  return (
    <div className="model-popover" role="listbox" aria-label="AI models">
      <div className="model-pop-head">AI model</div>
      <button
        type="button"
        role="option"
        aria-selected={isAutoModel}
        className={`model-pop-item ${isAutoModel ? "is-selected" : ""}`}
        onClick={onSelectAuto}
      >
        <span className="model-pop-copy">
          <span className="model-pop-name">Auto (Recommended)</span>
          <span className="model-pop-meta">Best available model + fallback</span>
        </span>
        <span className="model-pop-right">
          <span className="model-pop-badge is-vision">Vision</span>
          {isAutoModel && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
        </span>
      </button>
      {!isAutoModel && (
        <button
          type="button"
          role="option"
          aria-selected={true}
          className="model-pop-item is-selected"
          onClick={onClose}
        >
          <span className="model-pop-copy">
            <span className="model-pop-name">
              {activeModel ? activeModel.name : selectedModel}
            </span>
            <span className="model-pop-meta">{selectedModel}</span>
          </span>
          <span className="model-pop-right">
            {activeModel && (
              <span className={`model-pop-badge ${activeModel.supportsImages ? "is-vision" : ""}`}>
                {activeModel.supportsImages ? "Vision" : "Text"}
              </span>
            )}
            <Check size={14} strokeWidth={2.5} aria-hidden="true" />
          </span>
        </button>
      )}
      <button type="button" className="model-pop-item" onClick={onOpenAllModels}>
        <span className="model-pop-copy">
          <span className="model-pop-name">All models…</span>
          <span className="model-pop-meta">Search and pick any model</span>
        </span>
      </button>
    </div>
  );
}

function ChatDrawerHeader({
  modelWrapRef,
  activeModelLabel,
  modelPicker,
  isAutoModel,
  activeModel,
  selectedModel,
  allModelsSheetOpen,
  allModelsOptions,
  tag,
  calendarDate,
  openCountLabel,
  trackerCount,
  memoryCount,
  canClear,
  confirmClear,
  aiBusy,
  clearingAi,
  onToggleModelPicker,
  onSelectAutoModel,
  onCloseModelPicker,
  onOpenAllModels,
  onAllModelsSheetChange,
  onSelectModelChange,
  onClearConfirm,
  onClearCancel,
  onClearAsk,
  onClose,
}: {
  modelWrapRef: { current: HTMLDivElement | null };
  activeModelLabel: string;
  modelPicker: boolean;
  isAutoModel: boolean;
  activeModel: AiModelOption | undefined;
  selectedModel: string;
  allModelsSheetOpen: boolean;
  allModelsOptions: { value: string; label: string; description?: string }[];
  tag: string | null;
  calendarDate: string | null;
  openCountLabel: string;
  trackerCount: number;
  memoryCount: number;
  canClear: boolean;
  confirmClear: boolean;
  aiBusy: boolean;
  clearingAi: boolean;
  onToggleModelPicker: () => void;
  onSelectAutoModel: () => void;
  onCloseModelPicker: () => void;
  onOpenAllModels: () => void;
  onAllModelsSheetChange: (open: boolean) => void;
  onSelectModelChange: (val: string) => void;
  onClearConfirm: () => void;
  onClearCancel: () => void;
  onClearAsk: () => void;
  onClose: () => void;
}) {
  return (
    <>
    <header className="chat-header">
      <div className="header-identity">
        <div className="header-copy" ref={modelWrapRef}>
          <button
            type="button"
            id="aiDrawerTitle"
            className="model-trigger"
            disabled={aiBusy}
            aria-disabled={aiBusy}
            aria-haspopup="listbox"
            aria-expanded={modelPicker && !aiBusy}
            aria-label={`Choose AI model. Current: ${activeModelLabel}`}
            style={aiBusy ? { opacity: 0.6, cursor: "not-allowed" } : undefined}
            onClick={onToggleModelPicker}
          >
            <span className="model-trigger-label">{activeModelLabel}</span>
            <ChevronDown size={14} strokeWidth={2.2} className="model-trigger-chevron" aria-hidden="true" />
          </button>
          {modelPicker && !aiBusy && (
            <ModelPickerPopover
              isAutoModel={isAutoModel}
              activeModel={activeModel}
              selectedModel={selectedModel}
              onSelectAuto={onSelectAutoModel}
              onClose={onCloseModelPicker}
              onOpenAllModels={onOpenAllModels}
            />
          )}
          <SheetSelect
            hideTrigger
            open={allModelsSheetOpen}
            onOpenChange={onAllModelsSheetChange}
            title="AI Model"
            aria-label="AI Model"
            searchable={true}
            searchPlaceholder="Search models…"
            value={selectedModel}
            onChange={onSelectModelChange}
            options={allModelsOptions}
          />
          <p className="header-context tabular">
            {openCountLabel}
            <span className="sep">·</span>
            {trackerCount} {trackerCount === 1 ? "tracker" : "trackers"}
            {memoryCount > 0 && (
              <>
                <span className="sep">·</span>
                {memoryCount} {memoryCount === 1 ? "memory" : "memories"}
              </>
            )}
            {tag && (
              <>
                <span className="sep">·</span>#{tag}
              </>
            )}
            {calendarDate && (
              <>
                <span className="sep">·</span>
                {calendarDate}
              </>
            )}
          </p>
        </div>
      </div>

      <div className="header-actions">
        {canClear && (
          <button
            type="button"
            className={`header-btn ${confirmClear ? "is-confirm" : ""}`}
            disabled={aiBusy || clearingAi}
            aria-label="Clear conversation"
            aria-expanded={confirmClear}
            onClick={confirmClear ? onClearCancel : onClearAsk}
          >
            <RotateCcw size={13.5} strokeWidth={2} aria-hidden="true" />
            <span>Clear</span>
          </button>
        )}
        <button
          type="button"
          className="header-btn is-icon"
          aria-label="Close AI companion"
          onClick={onClose}
        >
          <PanelRightClose size={16} aria-hidden="true" />
        </button>
      </div>
    </header>
    {canClear && confirmClear && (
      <div className="clear-confirm-bar" role="region" aria-label="Confirm clear conversation">
        <span className="clear-confirm-copy">Clear this conversation?</span>
        <div className="clear-confirm">
          <button
            type="button"
            className="header-btn"
            disabled={clearingAi}
            onClick={onClearCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="header-btn is-confirm"
            disabled={aiBusy || clearingAi}
            onClick={onClearConfirm}
          >
            {clearingAi ? "Clearing…" : "Clear chat"}
          </button>
        </div>
      </div>
    )}
    </>
  );
}

function ChatEmptyState({
  viewLabel,
  trackerCount,
  memoryCount,
  starterItems,
  onStartPrompt,
}: {
  viewLabel: string;
  trackerCount: number;
  memoryCount: number;
  starterItems: { icon: typeof Sun; label: string; prompt: string }[];
  onStartPrompt: (prompt: string) => void;
}) {
  return (
    <section className="empty-state" aria-label="Start conversation">
      <h3>Ready for {viewLabel.toLowerCase()}</h3>
      <p>
        First message sends your full current task list with local times,{" "}
        {trackerCount} {trackerCount === 1 ? "tracker" : "trackers"}, recent
        journal, and {memoryCount}{" "}
        {memoryCount === 1 ? "memory" : "memories"}.
      </p>
      <div className="empty-starters">
        {starterItems.map((item, idx) => (
          <button
            key={item.label}
            type="button"
            className="empty-starter-btn"
            style={staggerStyle(idx)}
            onClick={() => onStartPrompt(item.prompt)}
          >
            <item.icon size={16} aria-hidden="true" />
            <span className="empty-starter-label">{item.label}</span>
            <span className="empty-starter-arrow" aria-hidden="true">
              ↗
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function MemoryAttachPopover({
  supportsImages,
  activeModelLabel,
  attachedImagesCount,
  attachedFilesCount,
  memories,
  attachedMemoryIdSet,
  attachedMemoriesCount,
  onAddPhotoClick,
  onAddFileClick,
  onOpenMemoriesSettings,
  onToggleMemory,
}: {
  supportsImages: boolean;
  activeModelLabel: string;
  attachedImagesCount: number;
  attachedFilesCount: number;
  memories: AppData["memories"] | undefined;
  attachedMemoryIdSet: Set<string>;
  attachedMemoriesCount: number;
  onAddPhotoClick: () => void;
  onAddFileClick?: () => void;
  onOpenMemoriesSettings: () => void;
  onToggleMemory: (id: string) => void;
}) {
  return (
    <div className="mem-popover" role="menu" aria-label="Attach photo, file, or memory">
      {supportsImages ? (
        <button
          type="button"
          className="mem-pop-photo-btn"
          role="menuitem"
          disabled={attachedImagesCount >= MAX_ATTACHED_IMAGES}
          onClick={onAddPhotoClick}
        >
          <ImagePlus size={15} strokeWidth={2.1} aria-hidden="true" />
          <span>
            {attachedImagesCount >= MAX_ATTACHED_IMAGES
              ? `Max ${MAX_ATTACHED_IMAGES} photos attached`
              : "Add photo"}
          </span>
        </button>
      ) : (
        <p className="mem-pop-hint">
          {activeModelLabel} is text-only. Switch model to attach photos.
        </p>
      )}
      {onAddFileClick && (
        <button
          type="button"
          className="mem-pop-photo-btn"
          role="menuitem"
          disabled={attachedFilesCount >= MAX_ATTACHED_FILES}
          onClick={onAddFileClick}
        >
          <Paperclip size={15} strokeWidth={2.1} aria-hidden="true" />
          <span>
            {attachedFilesCount >= MAX_ATTACHED_FILES
              ? `Max ${MAX_ATTACHED_FILES} files attached`
              : "Add file or PDF"}
          </span>
        </button>
      )}
      <div className="mem-pop-divider" role="separator" />
      <div className="mem-pop-head">
        <span>Attach memory (max {MAX_ATTACHED_MEMORIES})</span>
        <button
          type="button"
          className="mem-pop-manage"
          onClick={onOpenMemoriesSettings}
        >
          Manage
        </button>
      </div>
      {memories?.length ? (
        memories.map((memory) => {
          const checked = attachedMemoryIdSet.has(memory.id);
          const disabled =
            !checked && attachedMemoriesCount >= MAX_ATTACHED_MEMORIES;
          return (
            <button
              key={memory.id}
              type="button"
              className="mem-pop-item"
              role="menuitemcheckbox"
              aria-checked={checked}
              disabled={disabled}
              onClick={() => onToggleMemory(memory.id)}
            >
              <span className="mem-pop-copy">
                <span className="mem-pop-title">{memory.title}</span>
                <span className="mem-pop-file">{memory.filename}</span>
              </span>
              <span className={`mem-pop-check ${checked ? "is-on" : ""}`}>
                {checked && <Check size={11} strokeWidth={3} aria-hidden="true" />}
              </span>
            </button>
          );
        })
      ) : (
        <p className="mem-pop-empty">
          Create a memory in Settings to attach it here.
        </p>
      )}
    </div>
  );
}

function ChatComposer({
  attachedImages,
  attachedFiles,
  attachedMemoryItems,
  contextUsage,
  promptRef,
  prompt,
  memoryPicker,
  thinkingEnabled,
  activeModel,
  aiBusy,
  imagesBlocked,
  clearingAi,
  aiConfigured,
  onDetachImage,
  onDetachFile,
  onDetachMemory,
  onFocus,
  onChange,
  onKeyDown,
  onToggleMemoryPicker,
  onToggleThinking,
  onStartVoice,
  onStopPrompt,
}: {
  attachedImages: ChatDrawerProps["attachedImages"];
  attachedFiles: AttachedFileItem[];
  attachedMemoryItems: NonNullable<AppData["memories"]>;
  contextUsage: ComposerContextEstimate;
  promptRef: ChatDrawerProps["promptRef"];
  prompt: string;
  memoryPicker: boolean;
  thinkingEnabled: boolean;
  activeModel: AiModelOption | undefined;
  aiBusy: boolean;
  imagesBlocked: boolean;
  clearingAi: boolean;
  aiConfigured: boolean;
  onDetachImage: (id: string) => void;
  onDetachFile?: (id: string) => void;
  onDetachMemory: (id: string) => void;
  onFocus: () => void;
  onChange: (e: ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
  onToggleMemoryPicker: () => void;
  onToggleThinking: () => void;
  onStartVoice?: () => void;
  onStopPrompt: () => void;
}) {
  const thinkingUnsupported = Boolean(activeModel && activeModel.supportsThinking === false);
  const thinkingOn = thinkingEnabled && !thinkingUnsupported;
  const thinkingTitle = thinkingUnsupported
    ? "Thinking is not supported by the selected model"
    : thinkingEnabled
      ? "Thinking mode on"
      : "Thinking mode off";
  const sendDisabled =
    (!prompt.trim() && !attachedImages.length && !attachedFiles.length) ||
    imagesBlocked ||
    clearingAi ||
    !aiConfigured;

  return (
    <div className="composer" role="group" aria-label="Message composer">
      {(!!attachedMemoryItems.length || !!attachedImages.length || !!attachedFiles.length) && (
        <div className="composer-chips">
          {attachedImages.map((img) => (
            <span key={img.id} className="img-chip" title={img.name}>
              <img src={img.previewUrl} alt={img.name} className="img-chip-thumb" />
              <button
                type="button"
                className="mem-chip-x"
                aria-label={`Remove ${img.name}`}
                onClick={() => onDetachImage(img.id)}
              >
                <X size={11} strokeWidth={2.5} aria-hidden="true" />
              </button>
            </span>
          ))}
          {attachedFiles.map((file) => (
            <span key={file.id} className="mem-chip file-chip" title={file.name}>
              <Paperclip size={14} strokeWidth={2} aria-hidden="true" />
              <span className="mem-chip-label">
                {file.name}
                {file.kind === "pdf" && file.pageCount ? ` · ${file.pageCount}p` : ""}
              </span>
              {onDetachFile && (
                <button
                  type="button"
                  className="mem-chip-x"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => onDetachFile(file.id)}
                >
                  <X size={11} strokeWidth={2.4} aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
          {attachedMemoryItems.map((memory) => (
            <span key={memory.id} className="mem-chip" title={memory.filename}>
              <FileText size={15} strokeWidth={2} aria-hidden="true" />
              <span className="mem-chip-label">{memory.title}</span>
              <button
                type="button"
                className="mem-chip-x"
                aria-label={`Remove ${memory.title}`}
                onClick={() => onDetachMemory(memory.id)}
              >
                <X size={11} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      <textarea
        ref={promptRef}
        className="composer-input"
        value={prompt}
        onFocus={onFocus}
        onChange={onChange}
        maxLength={6000}
        rows={1}
        placeholder="Message AI companion…"
        aria-label="Message AI companion"
        onKeyDown={onKeyDown}
      />

      <div className="composer-row">
        <div className="composer-tools">
          <button
            type="button"
            className="attach-btn"
            aria-label="Attach file, photo, or memory"
            aria-expanded={memoryPicker}
            onClick={onToggleMemoryPicker}
          >
            <Plus size={16} strokeWidth={2} aria-hidden="true" />
          </button>

          <button
            type="button"
            className={`think-toggle-btn ${thinkingOn ? "is-on" : ""}`}
            aria-pressed={thinkingOn}
            aria-label="Toggle thinking"
            disabled={thinkingUnsupported}
            title={thinkingTitle}
            onClick={onToggleThinking}
          >
            <Brain size={15} strokeWidth={2} aria-hidden="true" />
          </button>

          {onStartVoice && (
            <button
              type="button"
              className="attach-btn"
              aria-label="Voice input"
              title="Voice input"
              onClick={onStartVoice}
            >
              <Mic size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          )}

          {contextUsage.showIndicator && (
            <span
              className={`ctx-usage-pill is-${contextUsage.level}`}
              title={`Estimated context usage: ~${Math.round(contextUsage.usedTokens / 1000)}k / ${Math.round(contextUsage.budgetTokens / 1000)}k tokens`}
              aria-label={`Context usage ${contextUsage.percent}%`}
            >
              {contextUsage.percent}% ctx
            </span>
          )}
        </div>

        {aiBusy ? (
          <button
            key="stop"
            type="button"
            className="send-btn"
            onClick={onStopPrompt}
            aria-label="Stop generating"
          >
            <Square size={11} fill="currentColor" strokeWidth={2} aria-hidden="true" />
          </button>
        ) : (
          <button
            key="send"
            type="submit"
            className="send-btn"
            disabled={sendDisabled}
            aria-label="Send message"
          >
            <ArrowUp size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

export function ChatDrawer({
  closing,
  data,
  view,
  tag,
  calendarDate,
  pending,
  tagColorMap,
  tz,
  now,
  recovery,
  chatMessages,
  lastAssistantId,
  streamingReplyId,
  aiBusy,
  aiProgress,
  aiError,
  clearingAi,
  confirmClear,
  prompt,
  attachedMemories,
  attachedImages,
  attachedFiles = [],
  models,
  selectedModel,
  thinkingEnabled,
  thinkingByMessageId,
  toolEventsByMessageId,
  thinkingDurationByMessageId,
  streamChannel,
  busyIds,
  liveMessageIds,
  liveProposalIds,
  copiedId,
  regenId,
  dismissedProposals,
  deselectedActions,
  appliedSnapshots,
  followChatRef,
  chatScrollRef,
  promptRef,
  bottomRef,
  onClose,
  onOpenSettings,
  onPromptChange,
  onSendPrompt,
  onStopPrompt,
  voiceSurface = null,
  voiceTranscript = "",
  voiceRms = 0,
  onStartVoice,
  onStopVoice,
  onVoiceDone,
  onVoiceSend,
  onRetryPrompt,
  onStartPrompt,
  onClearAsk,
  onClearCancel,
  onClearConfirm,
  onToggleMemory,
  onDetachMemory,
  onAddImages,
  onDetachImage,
  onAddFiles,
  onDetachFile,
  onSelectModel,
  onToggleThinking,
  onCopy,
  onRegenerate,
  onEditMessage,
  onApplyProposal,
  onToggleActionIndex,
  onToggleDismissProposal,
}: ChatDrawerProps) {
  const [memoryPicker, setMemoryPicker] = useState(false);
  const [modelPicker, setModelPicker] = useState(false);
  const [allModelsSheetOpen, setAllModelsSheetOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const modelWrapRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeModel = useMemo(
    () => models.find((m) => m.id === selectedModel),
    [models, selectedModel],
  );
  const isAutoRouter = useMemo(() => {
    const lower = (selectedModel || "").trim().toLowerCase();
    return lower === "auto" || lower.startsWith("auto/") || lower.endsWith("/auto");
  }, [selectedModel]);
  const isAutoModel = isAutoRouter || !activeModel;
  const activeModelLabel = selectedModel === "auto" || !activeModel ? "Auto" : activeModel.name;
  const supportsImages = useMemo(
    () =>
      isAutoModel
        ? models.length === 0 ||
          Boolean(activeModel?.supportsImages) ||
          models.some((m) => m.supportsImages)
        : activeModel.supportsImages,
    [isAutoModel, models, activeModel],
  );
  const imagesBlocked = attachedImages.length > 0 && !supportsImages;

  const allModelsOptions = useMemo(
    () => [
      {
        value: "auto",
        label: "Auto (Recommended)",
        description: "Best available model + fallback",
      },
      ...(selectedModel !== "auto" &&
      !models.some((m) => m.id === selectedModel)
        ? [{ value: selectedModel, label: selectedModel }]
        : []),
      ...models.map((m) => ({
        value: m.id,
        label: `${m.name} (${m.supportsImages ? "Vision" : "Text"})`,
        description: m.id,
      })),
    ],
    [models, selectedModel],
  );

  const attachedMemoryIdSet = useMemo(
    () => new Set(attachedMemories),
    [attachedMemories],
  );
  const attachedMemoryItems = useMemo(
    () =>
      data?.memories?.filter((memory) => attachedMemoryIdSet.has(memory.id)) || [],
    [data?.memories, attachedMemoryIdSet],
  );

  const handleBackdropClick = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) onClose();
    },
    [onClose],
  );
  const handleChatScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const node = e.currentTarget;
      followChatRef.current =
        node.scrollHeight - node.scrollTop - node.clientHeight < 90;
    },
    [followChatRef],
  );
  const handleToggleModelPicker = useCallback(() => {
    if (aiBusy) return;
    setModelPicker((open) => !open);
  }, [aiBusy]);
  const handleCloseModelPicker = useCallback(() => setModelPicker(false), []);
  const handleCloseMemoryPicker = useCallback(() => setMemoryPicker(false), []);
  const handleSelectAutoModel = useCallback(() => {
    onSelectModel("auto");
    setModelPicker(false);
  }, [onSelectModel]);
  const handleOpenAllModels = useCallback(() => {
    setModelPicker(false);
    setAllModelsSheetOpen(true);
  }, []);
  const handleSelectModelChange = useCallback(
    (val: string) => onSelectModel(val),
    [onSelectModel],
  );
  const handleOpenModelSettings = useCallback(
    () => onOpenSettings("model"),
    [onOpenSettings],
  );
  const handleOpenMemoriesSettings = useCallback(() => {
    setMemoryPicker(false);
    onOpenSettings("memories");
  }, [onOpenSettings]);
  const handleToggleMemoryPicker = useCallback(
    () => setMemoryPicker((open) => !open),
    [],
  );
  const handleAddPhotoClick = useCallback(() => {
    setMemoryPicker(false);
    imageInputRef.current?.click();
  }, []);
  const handleAddFileClick = useCallback(() => {
    setMemoryPicker(false);
    fileInputRef.current?.click();
  }, []);
  const handleComposerChange = useCallback(
    (e: ChangeEvent<HTMLTextAreaElement>) => {
      setMemoryPicker(false);
      onPromptChange(e.target.value);
    },
    [onPromptChange],
  );
  const handleComposerKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (
        e.key === "Enter" &&
        !e.shiftKey &&
        !e.nativeEvent.isComposing
      ) {
        e.preventDefault();
        if (aiBusy || imagesBlocked) return;
        onSendPrompt();
      }
    },
    [aiBusy, imagesBlocked, onSendPrompt],
  );
  const handleImageInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (e.target.files?.length) onAddImages(e.target.files);
      e.target.value = "";
    },
    [onAddImages],
  );
  const handleFileInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (e.target.files?.length && onAddFiles) onAddFiles(e.target.files);
      e.target.value = "";
    },
    [onAddFiles],
  );
  const contextUsage = useMemo(
    () =>
      estimateComposerContextUsage({
        modelId: activeModel?.id || selectedModel,
        messages: data?.messages,
        prompt,
        attachedImagesCount: attachedImages.length,
        attachedFiles,
        attachedMemoriesCount: attachedMemories.length,
        customInstructions: data?.customInstructions,
      }),
    [
      activeModel?.id,
      selectedModel,
      data?.messages,
      data?.customInstructions,
      prompt,
      attachedImages.length,
      attachedFiles,
      attachedMemories.length,
    ],
  );
  const handleStopPrompt = useCallback(() => onStopPrompt?.(), [onStopPrompt]);

  useDismissOnOutsideOrEscape(modelPicker, modelWrapRef, handleCloseModelPicker);
  useDismissOnOutsideOrEscape(memoryPicker, shellRef, handleCloseMemoryPicker);

  useEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
  }, [prompt, promptRef]);

  const todayIso = useMemo(() => dayKey(now, tz), [now, tz]);
  const viewLabel = VIEW_LABELS[view];
  const trackerCount = data?.metrics?.length || 0;
  const memoryCount = data?.memories?.length || 0;
  const openCountLabel = useMemo(
    () => computeOpenCountLabel(view, pending, data?.tasks, tz, calendarDate, todayIso),
    [view, pending, data?.tasks, tz, calendarDate, todayIso],
  );
  const sessionDateLabel = useMemo(() => formatSessionDate(now, tz), [now, tz]);
  const threadRows = useMemo(
    () => buildThreadRows(chatMessages, aiBusy, streamingReplyId),
    [chatMessages, aiBusy, streamingReplyId],
  );
  const starterItems = STARTER_ITEMS_BY_VIEW[view];
  const aiConfigured = Boolean(data?.aiConfigured);

  return (
    <div
      className={`ai-drawer-backdrop ${closing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="aiDrawerTitle"
      data-closing={closing ? "true" : undefined}
      onClick={handleBackdropClick}
    >
      <aside
        className="ai-drawer"
        aria-label="AI companion"
        data-busy={aiBusy ? "true" : undefined}
      >
        <ChatDrawerHeader
          modelWrapRef={modelWrapRef}
          activeModelLabel={activeModelLabel}
          modelPicker={modelPicker}
          isAutoModel={isAutoModel}
          activeModel={activeModel}
          selectedModel={selectedModel}
          allModelsSheetOpen={allModelsSheetOpen}
          allModelsOptions={allModelsOptions}
          tag={tag}
          calendarDate={calendarDate}
          openCountLabel={openCountLabel}
          trackerCount={trackerCount}
          memoryCount={memoryCount}
          canClear={!recovery && Boolean(data?.messages?.length)}
          confirmClear={confirmClear}
          aiBusy={aiBusy}
          clearingAi={clearingAi}
          onToggleModelPicker={handleToggleModelPicker}
          onSelectAutoModel={handleSelectAutoModel}
          onCloseModelPicker={handleCloseModelPicker}
          onOpenAllModels={handleOpenAllModels}
          onAllModelsSheetChange={setAllModelsSheetOpen}
          onSelectModelChange={handleSelectModelChange}
          onClearConfirm={onClearConfirm}
          onClearCancel={onClearCancel}
          onClearAsk={onClearAsk}
          onClose={onClose}
        />

        <div
          className="chat-main"
          ref={chatScrollRef}
          onScroll={handleChatScroll}
        >
          {!chatMessages.length ? (
            <ChatEmptyState
              viewLabel={viewLabel}
              trackerCount={trackerCount}
              memoryCount={memoryCount}
              starterItems={starterItems}
              onStartPrompt={onStartPrompt}
            />
          ) : (
            <>
              <div className="session-divider tabular">
                {sessionDateLabel}
              </div>
              <div className="thread">
                {threadRows.map(({ message: m, previousUserContent, previousUserId }) => (
                  <ChatThreadRow
                    key={m.id}
                    thinkingText={
                      m.role === "assistant"
                        ? m.thinking || thinkingByMessageId[m.id] || undefined
                        : undefined
                    }
                    toolEvents={
                      m.role === "assistant"
                        ? toolEventsByMessageId?.[m.id]
                        : undefined
                    }
                    thinkingDurationSec={
                      m.role === "assistant"
                        ? thinkingDurationByMessageId?.[m.id]
                        : undefined
                    }
                    message={m}
                    previousUserContent={previousUserContent}
                    previousUserId={previousUserId}
                    data={m.proposal?.length ? data : null}
                    tagColorMap={tagColorMap}
                    tz={tz}
                    todayIso={todayIso}
                    isStreaming={false}
                    isApplying={busyIds.has(m.id)}
                    isLastAssistant={m.id === lastAssistantId}
                    aiBusy={aiBusy}
                    aiConfigured={aiConfigured}
                    animateEnter={liveMessageIds.has(m.id)}
                    animateProposal={liveProposalIds.has(m.id)}
                    isCopied={copiedId === m.id}
                    isRegenerating={regenId === m.id}
                    isDismissed={dismissedProposals.has(m.id)}
                    deselectedIndices={deselectedActions[m.id]}
                    actionSnapshots={appliedSnapshots[m.id]}
                    onCopy={onCopy}
                    onRegenerate={onRegenerate}
                    onEditMessage={onEditMessage}
                    onApplyProposal={onApplyProposal}
                    onToggleActionIndex={onToggleActionIndex}
                    onToggleDismissProposal={onToggleDismissProposal}
                  />
                ))}
              </div>
            </>
          )}
          {aiBusy && (
            <LiveStreamingMessage
              channel={streamChannel}
              fallbackLabel={
                aiProgress ? "Working through your request…" : "Waiting for model…"
              }
            />
          )}
          <div ref={bottomRef} />
        </div>

        <form onSubmit={onSendPrompt} className="chat-footer">
          <div className="composer-shell" ref={shellRef}>
            {!aiConfigured && (
              <button
                type="button"
                className="connect-notice"
                style={{ marginBottom: "4px" }}
                onClick={handleOpenModelSettings}
              >
                <Link2 size={15} />
                <span>Connect Gemini to start planning</span>
                <ChevronRight size={15} />
              </button>
            )}

            {aiError && (
              <div className="error-row" role="alert">
                <div className="error-row-msg">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>{aiError}</span>
                </div>
                {!aiBusy && prompt.trim() && aiConfigured && (
                  <button
                    type="button"
                    className="btn-retry"
                    onClick={onRetryPrompt}
                  >
                    <RotateCcw size={12.5} strokeWidth={2.2} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                )}
              </div>
            )}

            {memoryPicker && (
              <MemoryAttachPopover
                supportsImages={supportsImages}
                activeModelLabel={activeModelLabel}
                attachedImagesCount={attachedImages.length}
                attachedFilesCount={attachedFiles.length}
                memories={data?.memories}
                attachedMemoryIdSet={attachedMemoryIdSet}
                attachedMemoriesCount={attachedMemories.length}
                onAddPhotoClick={handleAddPhotoClick}
                onAddFileClick={onAddFiles ? handleAddFileClick : undefined}
                onOpenMemoriesSettings={handleOpenMemoriesSettings}
                onToggleMemory={onToggleMemory}
              />
            )}

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              aria-label="Choose photos to attach"
              onChange={handleImageInputChange}
            />

            <input
              ref={fileInputRef}
              type="file"
              accept={DOCUMENT_FILE_ACCEPT}
              multiple
              className="sr-only"
              aria-label="Choose documents or PDFs to attach"
              onChange={handleFileInputChange}
            />

            {voiceSurface === "inline" ? (
              <InlineVoiceBar
                transcript={voiceTranscript}
                rms={voiceRms}
                onCancel={onStopVoice}
                onDone={onVoiceDone}
                onSend={onVoiceSend}
              />
            ) : (
              <ChatComposer
                attachedImages={attachedImages}
                attachedFiles={attachedFiles}
                attachedMemoryItems={attachedMemoryItems}
                contextUsage={contextUsage}
                promptRef={promptRef}
                prompt={prompt}
                memoryPicker={memoryPicker}
                thinkingEnabled={thinkingEnabled}
                activeModel={activeModel}
                aiBusy={aiBusy}
                imagesBlocked={imagesBlocked}
                clearingAi={clearingAi}
                aiConfigured={aiConfigured}
                onDetachImage={onDetachImage}
                onDetachFile={onDetachFile}
                onDetachMemory={onDetachMemory}
                onFocus={handleCloseMemoryPicker}
                onChange={handleComposerChange}
                onKeyDown={handleComposerKeyDown}
                onToggleMemoryPicker={handleToggleMemoryPicker}
                onToggleThinking={onToggleThinking}
                onStartVoice={onStartVoice}
                onStopPrompt={handleStopPrompt}
              />
            )}

            <p className="composer-hint">
              {imagesBlocked
                ? "Remove photos or switch to a Vision model to send"
                : "Suggested changes wait for your review before applying"}
            </p>
          </div>
        </form>
      </aside>
    </div>
  );
}
