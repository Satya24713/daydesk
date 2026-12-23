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
import { smoothRevealIndex, type StreamChannel } from "@/lib/stream-channel";
import {
  buildActionSnapshots,
  groupAppliedSnapshots,
  type AppliedActionSnapshot,
} from "@/lib/action-snapshots";
import { hasUnbackedMutationClaim } from "@/lib/assistant-contract";
import type { Action, AppData, Message } from "@/lib/types";
import { SheetSelect } from "@/components/ui/native-pickers";
import { TrackerIcon } from "./tracker-icon-picker";

const MAX_ATTACHED_MEMORIES = 20;
const MAX_ATTACHED_IMAGES = 4;

export type AttachedImage = ChatImagePayload & {
  id: string;
  name: string;
  previewUrl: string;
};

type View = "today" | "upcoming" | "tracker" | "journal";
type TagColors = { "--tag-color": string; "--tag-bg": string; "--tag-border": string };

function renderInlineMarkdown(line: string) {
  const tokens = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return <strong key={idx}>{token.slice(2, -2)}</strong>;
    }
    if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      return <em key={idx}>{token.slice(1, -1)}</em>;
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return <code key={idx}>{token.slice(1, -1)}</code>;
    }
    return token;
  });
}

function renderFormattedMessage(text: string, showCursor = false) {
  const rawLines = text.replace(/\r\n/g, "\n").split("\n");
  type Block =
    | { kind: "heading"; level: 3 | 4; text: string }
    | { kind: "ul"; items: string[] }
    | { kind: "ol"; items: string[] }
    | { kind: "quote"; lines: string[] }
    | { kind: "p"; lines: string[] };

  const blocks: Block[] = [];
  for (const raw of rawLines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      blocks.push({ kind: "p", lines: [] });
      continue;
    }
    const headingMatch = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        kind: "heading",
        level: headingMatch[1].length >= 4 ? 4 : 3,
        text: headingMatch[2].trim(),
      });
      continue;
    }
    const quoteMatch = line.match(/^\s*>\s?(.*)$/);
    if (quoteMatch) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "quote") prev.lines.push(quoteMatch[1]);
      else blocks.push({ kind: "quote", lines: [quoteMatch[1]] });
      continue;
    }
    const ulMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    if (ulMatch) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "ul") prev.items.push(ulMatch[1]);
      else blocks.push({ kind: "ul", items: [ulMatch[1]] });
      continue;
    }
    const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (olMatch) {
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "ol") prev.items.push(olMatch[1]);
      else blocks.push({ kind: "ol", items: [olMatch[1]] });
      continue;
    }
    const prev = blocks[blocks.length - 1];
    if (prev && prev.kind === "p" && prev.lines.length > 0) {
      prev.lines.push(line);
    } else {
      blocks.push({ kind: "p", lines: [line] });
    }
  }

  const nonEmpty = blocks.filter((b) => !(b.kind === "p" && b.lines.length === 0));
  return nonEmpty.map((block, bIdx) => {
    const isLast = bIdx === nonEmpty.length - 1;
    const cursor = showCursor && isLast ? (
      <span className="stream-cursor" aria-hidden="true" />
    ) : null;

    if (block.kind === "heading") {
      return block.level === 4 ? (
        <h4 key={bIdx}>
          {renderInlineMarkdown(block.text)}
          {cursor}
        </h4>
      ) : (
        <h3 key={bIdx}>
          {renderInlineMarkdown(block.text)}
          {cursor}
        </h3>
      );
    }
    if (block.kind === "ul") {
      return (
        <ul key={bIdx}>
          {block.items.map((item, idx) => (
            <li key={idx}>
              {renderInlineMarkdown(item)}
              {idx === block.items.length - 1 ? cursor : null}
            </li>
          ))}
        </ul>
      );
    }
    if (block.kind === "ol") {
      return (
        <ol key={bIdx}>
          {block.items.map((item, idx) => (
            <li key={idx}>
              {renderInlineMarkdown(item)}
              {idx === block.items.length - 1 ? cursor : null}
            </li>
          ))}
        </ol>
      );
    }
    if (block.kind === "quote") {
      return (
        <blockquote key={bIdx}>
          {block.lines.map((l, idx) => (
            <span key={idx}>
              {idx > 0 && <br />}
              {renderInlineMarkdown(l)}
            </span>
          ))}
          {cursor}
        </blockquote>
      );
    }
    return (
      <p key={bIdx}>
        {block.lines.map((l, idx) => (
          <span key={idx}>
            {idx > 0 && <br />}
            {renderInlineMarkdown(l)}
          </span>
        ))}
        {cursor}
      </p>
    );
  });
}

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
  const type = actions[0].type;
  if (type === "task") return "Add task";
  if (type === "task_update") return actions[0].due_at !== undefined ? "Reschedule" : "Update";
  if (type === "journal") return "Save entry";
  if (type === "metric_entry") return "Log entry";
  if (type.endsWith("_update") || type === "profile") return "Update";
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
    <div className="receipt-stack">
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
        const { item, action: a } = entry;
        if (a.type === "metric_entry") {
          const liveMetric = data?.metrics.find((m) => m.id === a.metric_id);
          const unit = liveMetric?.unit || a.unit || "";
          const rawTs = a.end_at || a.recorded_at;
          const loggedDateObj = rawTs ? new Date(rawTs) : null;
          const loggedDate =
            loggedDateObj && Number.isFinite(loggedDateObj.getTime())
              ? formatShortDate(loggedDateObj, tz)
              : item.timestampText || "";
          const valueLabel =
            a.value !== undefined
              ? liveMetric?.type === "yes_no"
                ? a.value
                  ? "Yes"
                  : "No"
                : `${NUMBER_FMT.format(a.value)}${unit ? ` ${unit}` : ""}`
              : item.valueText || "";
          const meta =
            [loggedDate, valueLabel].filter(Boolean).join(" · ") ||
            item.detailText ||
            "";
          return (
            <div className="receipt" key={entry.key} aria-label="Applied tracker log">
              <div className="receipt-main">
                <span className="receipt-dot">
                  <Check size={11.5} strokeWidth={2.7} aria-hidden="true" />
                </span>
                <div className="receipt-text">
                  <span>
                    <strong>{item.title}</strong>
                  </span>
                  {meta && <span className="receipt-meta tabular">{meta}</span>}
                </div>
              </div>
            </div>
          );
        }
        const meta = [item.valueText, item.timestampText, item.detailText]
          .filter(Boolean)
          .join(" · ");
        return (
          <div
            className="receipt"
            key={entry.key}
            aria-label={item.isDelete ? "Deleted item" : "Applied change"}
          >
            <span className={`receipt-dot ${item.isDelete ? "is-deleted" : ""}`}>
              {item.isDelete ? (
                <Trash2 size={11} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Check size={11.5} strokeWidth={2.7} aria-hidden="true" />
              )}
            </span>
            <div className="receipt-text">
              <span>
                {item.verb}{" "}
                <strong className={item.isDelete || item.verb === "Completed" ? "is-strike" : undefined}>
                  {item.title}
                </strong>
              </span>
              {meta && <span className="receipt-meta tabular">{meta}</span>}
            </div>
          </div>
        );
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
        {actions.map((a, i) => {
          const checked = !deselectedIndices?.has(i);
          const title = actionTitle(a, data, actions);
          const showCheck = total > 1;
          const isTask = a.type === "task" || a.type === "task_update" || a.type === "task_delete";
          const existingTask =
            a.type === "task_update" || a.type === "task_delete"
              ? data?.tasks.find((t) => t.id === a.id)
              : undefined;
          const taskTag = a.tag ?? existingTask?.tag ?? "";
          const colors = taskTag ? tagColorMap.get(taskTag) : undefined;
          const hasStripe = isTask && !!taskTag;
          const isDel = a.type.endsWith("_delete");

          if (isTask) {
            const oldDue =
              a.type === "task_update" && existingTask?.due_at && a.due_at !== undefined
                ? formatShortDue(existingTask.due_at, tz, todayIso)
                : "";
            const newDue = a.due_at
              ? formatShortDue(a.due_at, tz, todayIso)
              : a.type === "task_update" && a.due_at === null
                ? "Unscheduled"
                : existingTask?.due_at
                  ? formatShortDue(existingTask.due_at, tz, todayIso)
                  : "Unscheduled";
            const prio = a.priority ?? existingTask?.priority ?? "normal";
            const linkedMetric = a.metric_id
              ? data?.metrics?.find((m) => m.id === a.metric_id)
              : undefined;
            return (
              <div
                key={i}
                className={`native-row ${isDel ? "is-danger" : hasStripe ? "has-stripe" : ""} ${showCheck ? "is-clickable" : ""} ${!checked ? "is-skipped" : ""}`}
                style={
                  !isDel && colors
                    ? ({
                        "--tag-color": colors["--tag-color"],
                        "--tag-bg": colors["--tag-bg"],
                      } as CSSProperties)
                    : undefined
                }
                onClick={showCheck && !isApplying ? () => onToggleIndex(messageId, i) : undefined}
              >
                {showCheck &&
                  renderCheckBtn(
                    checked,
                    `Include ${title}`,
                    () => onToggleIndex(messageId, i),
                    isApplying,
                  )}
                <div className="row-body">
                  <span className="row-title">{title}</span>
                  <span className="row-meta tabular">
                    {oldDue ? (
                      <>
                        <span className="diff-old">{oldDue}</span>
                        <span className="diff-arrow" aria-hidden="true">→</span>
                        {newDue}
                      </>
                    ) : a.type === "task_update" && a.done !== undefined ? (
                      a.done ? "Mark complete" : "Reopen task"
                    ) : (
                      `${newDue}${isDel && taskTag ? ` · ${taskTag}` : ""}`
                    )}
                    {linkedMetric ? (
                      <>
                        {" · "}
                        <Link2 size={11} strokeWidth={2.2} style={{ display: "inline", verticalAlign: "-1px" }} aria-hidden="true" />{" "}
                        {linkedMetric.title}
                      </>
                    ) : a.type === "task_update" && a.metric_id === "" ? (
                      <>{" · Unlink tracker"}</>
                    ) : null}
                  </span>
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

          if (a.type === "metric" || a.type === "metric_update") {
            const existingMetric = data?.metrics.find((m) => m.id === a.id);
            const unit = a.unit ?? existingMetric?.unit ?? "";
            const isLinkedParent = referencedMetricIndices.has(i);
            const hasDiffs =
              a.type === "metric_update" &&
              (a.goal !== undefined || a.icon !== undefined || a.unit !== undefined || a.frequency !== undefined);
            const fallbackMetric = {
              type: a.metric_type || existingMetric?.type || "quantity",
              title: a.title || existingMetric?.title || "",
              unit,
              aggregation: a.aggregation || existingMetric?.aggregation || "sum",
              category: a.category || existingMetric?.category || "",
            };
            const showPinned = a.pinned ?? existingMetric?.pinned;
            if (isLinkedParent) {
              return (
                <div
                  key={i}
                  className={`native-row ${showCheck ? "is-clickable" : ""} ${!checked ? "is-skipped" : ""}`}
                  onClick={showCheck && !isApplying ? () => onToggleIndex(messageId, i) : undefined}
                >
                  <div className="link-gutter has-out">
                    {showCheck &&
                      renderCheckBtn(
                        checked,
                        `Create ${title} tracker`,
                        () => onToggleIndex(messageId, i),
                        isApplying,
                        brokenTargets.has(i),
                      )}
                  </div>
                  <div className="row-body">
                    <span className="row-title">{title}</span>
                    <span className="row-meta tabular">
                      New tracker
                      {a.goal ? ` · ${a.goal}${unit ? ` ${unit}` : ""}` : ""}
                      {a.frequency ? ` ${a.frequency}` : ""}
                      {a.aggregation ? ` · ${a.aggregation}` : ""}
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
            return (
              <div
                key={i}
                className={`plain-row ${!checked ? "is-skipped" : ""}`}
                onClick={showCheck && !isApplying ? () => onToggleIndex(messageId, i) : undefined}
                style={showCheck ? { cursor: "pointer" } : undefined}
              >
                <div className="plain-row-head">
                  <div className="plain-row-title-wrap">
                    {showCheck &&
                      renderCheckBtn(
                        checked,
                        `Include ${title}`,
                        () => onToggleIndex(messageId, i),
                        isApplying,
                      )}
                    <span className="row-title">{title}</span>
                  </div>
                  {a.pinned !== undefined ? (
                    <span className={`mini-tag ${a.pinned ? "" : "is-muted"}`}>
                      {a.pinned ? "Pinned" : "Unpin"}
                    </span>
                  ) : showPinned ? (
                    <span className="mini-tag">Pinned</span>
                  ) : null}
                </div>
                {hasDiffs ? (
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
                ) : (
                  <span className="row-meta tabular">
                    {a.type === "metric" ? "New tracker" : "Update tracker"}
                    {a.metric_type ? ` · ${a.metric_type.replaceAll("_", " ")}` : ""}
                    {a.goal ? ` · ${a.goal}${unit ? ` ${unit}` : ""}` : ""}
                    {a.frequency ? ` · ${a.frequency}` : ""}
                  </span>
                )}
              </div>
            );
          }

          if (
            a.type === "metric_entry" ||
            a.type === "metric_entry_update" ||
            a.type === "metric_entry_delete"
          ) {
            const existingEntry = data?.metricEntries.find((e) => e.id === a.id);
            const refMetric = resolveReferencedMetric(a, actions);
            const metric = data?.metrics.find(
              (m) => m.id === (a.metric_id || existingEntry?.metric_id),
            );
            const unit = a.unit || refMetric?.unit || metric?.unit || "";
            const rawVal = a.value ?? existingEntry?.value;
            const valueLabel =
              rawVal !== undefined
                ? metric?.type === "yes_no"
                  ? rawVal
                    ? "Yes"
                    : "No"
                  : `${rawVal}${unit ? ` ${unit}` : ""}`
                : "";
            const startIso = a.recorded_at ?? existingEntry?.recorded_at;
            const endIso = a.end_at ?? existingEntry?.end_at;
            const entryNotes = a.notes ?? existingEntry?.notes;
            const isLinkedChild = typeof a.metric_ref === "number";
            const isBroken = brokenRefs.has(i);
            return (
              <div
                key={i}
                className={`native-row ${isDel ? "is-danger" : ""} ${isBroken ? "is-broken" : ""} ${showCheck ? "is-clickable" : ""} ${!checked ? "is-skipped" : ""}`}
                onClick={showCheck && !isApplying ? () => onToggleIndex(messageId, i) : undefined}
              >
                <div className={isLinkedChild ? "link-gutter has-in" : undefined}>
                  {showCheck &&
                    renderCheckBtn(
                      checked,
                      isDel
                        ? `Delete ${title}${valueLabel ? ` ${valueLabel}` : ""}`
                        : `Log ${valueLabel} ${title}`,
                      () => onToggleIndex(messageId, i),
                      isApplying,
                    )}
                </div>
                <div className="row-body">
                  <span className="row-title">
                    {a.type === "metric_entry" && valueLabel
                      ? `Log ${valueLabel} · `
                      : isDel && valueLabel
                        ? `${title} · ${valueLabel}`
                        : ""}
                    {!(isDel && valueLabel) && title}
                  </span>
                  <span className="row-meta tabular">
                    {isDel ? "Delete entry" : ""}
                    {isDel && (endIso || startIso) ? " · " : ""}
                    {startIso ? formatShortDue(startIso, tz, todayIso) : ""}
                    {endIso ? ` → ${formatClock(endIso, tz)}` : ""}
                    {entryNotes ? ` · ${entryNotes}` : ""}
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

          if (a.type === "journal" || a.type === "journal_update") {
            const body = a.body || "";
            const preview = body.length > 88 ? `${body.slice(0, 88)}…` : body;
            return (
              <div
                key={i}
                className={`plain-row ${!checked ? "is-skipped" : ""}`}
              >
                <div className="plain-row-head">
                  <div className="plain-row-title-wrap">
                    {showCheck &&
                      renderCheckBtn(
                        checked,
                        `Include journal entry`,
                        () => onToggleIndex(messageId, i),
                        isApplying,
                      )}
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

          if (a.type === "memory" || a.type === "memory_update") {
            const firstLine = (a.content || "")
              .split("\n")
              .map((l) => l.trim())
              .find(Boolean);
            return (
              <div
                key={i}
                className={`plain-row ${!checked ? "is-skipped" : ""}`}
              >
                <div className="plain-row-head">
                  <div className="plain-row-title-wrap">
                    {showCheck &&
                      renderCheckBtn(
                        checked,
                        `Include ${title}`,
                        () => onToggleIndex(messageId, i),
                        isApplying,
                      )}
                    <span className="row-title">{title}</span>
                  </div>
                  {a.filename && <span className="mini-tag is-mono">{a.filename}</span>}
                </div>
                {firstLine && <p className="mem-added-preview">+ {firstLine}</p>}
                {a.content && (
                  <details className="inline-disclosure">
                    <summary>
                      <ChevronRight size={13} strokeWidth={2.3} aria-hidden="true" />
                      <span>View full file</span>
                    </summary>
                    <div className="disclosure-panel">{a.content}</div>
                  </details>
                )}
              </div>
            );
          }

          return (
            <div
              key={i}
              className={`native-row ${isDel ? "is-danger" : ""} ${!checked ? "is-skipped" : ""}`}
            >
              {showCheck &&
                renderCheckBtn(
                  checked,
                  `Include ${title}`,
                  () => onToggleIndex(messageId, i),
                  isApplying,
                )}
              <div className="row-body">
                <span className="row-title">{title}</span>
                <span className="row-meta">
                  {String(a.type || "change").replaceAll("_", " ")}
                </span>
              </div>
            </div>
          );
        })}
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

const ChatMessageItem = memo(function ChatMessageItem({
  message: m,
  previousUserContent,
  previousUserId,
  data,
  tagColorMap,
  tz,
  todayIso,
  isStreaming,
  isApplying,
  isLastAssistant,
  aiBusy,
  aiConfigured,
  animateEnter,
  animateProposal,
  isCopied,
  isRegenerating,
  isDismissed,
  deselectedIndices,
  actionSnapshots,
  onCopy,
  onRegenerate,
  onEditMessage,
  onApplyProposal,
  onToggleActionIndex,
  onToggleDismissProposal,
}: ChatMessageItemProps) {
  const formattedContent = useMemo(
    () => (m.content ? renderFormattedMessage(m.content, isStreaming) : null),
    [m.content, isStreaming],
  );
  const timeLabel = formatClock(m.created_at, tz) || formatDue(m.created_at, tz);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(m.content);

  if (m.role === "user") {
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
          <div className="msg-edit-box">
            <textarea
              className="msg-edit-input"
              value={editDraft}
              rows={Math.min(6, Math.max(2, editDraft.split("\n").length))}
              autoFocus
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setIsEditing(false);
                  setEditDraft(m.content);
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  const next = editDraft.trim();
                  if (!next || aiBusy) return;
                  setIsEditing(false);
                  onEditMessage(m.id, next);
                }
              }}
            />
            <div className="msg-edit-actions">
              <button
                type="button"
                className="msg-edit-cancel"
                onClick={() => {
                  setIsEditing(false);
                  setEditDraft(m.content);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="msg-edit-save"
                disabled={aiBusy || !editDraft.trim()}
                onClick={() => {
                  const next = editDraft.trim();
                  if (!next || aiBusy) return;
                  setIsEditing(false);
                  onEditMessage(m.id, next);
                }}
              >
                Send
              </button>
            </div>
          </div>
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

  const canShowActions = !isStreaming && !!m.content;
  const showRegenerate =
    canShowActions && !!previousUserContent && aiConfigured;

  return (
    <article className={`turn ${animateEnter ? "ai-msg-enter" : ""}`}>
      <div className="msg-assistant">
        {formattedContent ? (
          <div className="prose">{formattedContent}</div>
        ) : (
          <div className="prose">
            <p>Reply interrupted. Send again to retry.</p>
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

        {!m.proposal_error && hasUnbackedMutationClaim(m.content, m.proposal) && (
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

        {m.proposal?.length ? (
          m.applied ? (
            <AppliedReceiptList
              actions={m.proposal}
              snapshots={actionSnapshots}
              data={data}
              tz={tz}
              todayIso={todayIso}
            />
          ) : isDismissed ? (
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
          ) : (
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
          )
        ) : null}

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
});

const ChatThreadRow = memo(function ChatThreadRow(
  props: ChatMessageItemProps & { thinkingText?: string },
) {
  const { thinkingText, ...itemProps } = props;
  return (
    <div className="msg-group-wrap">
      {thinkingText && <ThinkingBlock text={thinkingText} />}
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
  models: AiModelOption[];
  selectedModel: string;
  thinkingEnabled: boolean;
  thinkingByMessageId: Record<string, string>;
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
  text,
  streaming = false,
  defaultOpen = false,
}: {
  text: string;
  streaming?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const formattedText = useMemo(
    () => (text ? renderFormattedMessage(text.replace(/\\n/g, "\n")) : null),
    [text],
  );

  useEffect(() => {
    if (streaming && open && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [text, streaming, open]);

  if (!text) return null;
  return (
    <div className={`thinking-card ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="thinking-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="thinking-toggle-left">
          {streaming ? (
            <span className="thinking-dot" aria-hidden="true" />
          ) : (
            <Brain size={13} strokeWidth={2} aria-hidden="true" />
          )}
          <span>{streaming ? "Thinking…" : "Thought process"}</span>
        </span>
        <ChevronRight
          size={14}
          strokeWidth={2}
          className="thinking-chevron"
          aria-hidden="true"
        />
      </button>
      <div className="thinking-collapse" aria-hidden={!open}>
        <div className="thinking-collapse-inner">
          <div ref={bodyRef} className="thinking-body">
            {formattedText}
          </div>
        </div>
      </div>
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
  const [shown, setShown] = useState(0);
  const targetRef = useRef(text);
  const shownRef = useRef(0);
  const lastFrameRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const [prevTailStart, setPrevTailStart] = useState(0);

  useEffect(() => {
    targetRef.current = text;
    if (text.length < shownRef.current) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      shownRef.current = text.length;
      setShown(text.length);
      setPrevTailStart(text.length);
      return;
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
        const wholePrev = Math.floor(current);
        const wholeNext = Math.floor(next);
        shownRef.current = next;
        if (wholeNext > wholePrev) {
          setPrevTailStart(Math.max(0, wholePrev));
          setShown(wholeNext);
        }
        rafRef.current = requestAnimationFrame(tick);
      } else {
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

  const visible = text.slice(0, shown);
  const stablePart = visible.slice(0, Math.min(prevTailStart, visible.length));
  const freshPart = visible.slice(Math.min(prevTailStart, visible.length));

  return (
    <div className="msg-prose">
      <p style={{ whiteSpace: "pre-wrap" }}>
        {stablePart}
        {freshPart && (
          <span key={prevTailStart} className="stream-fade-chunk">
            {freshPart}
          </span>
        )}
        {showCursor && <span className="stream-cursor" aria-hidden="true" />}
      </p>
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

  if (!hasContent && !hasThinking) {
    return (
      <AiThinkingIndicator
        label={snap.hasProgress ? "Working through your request…" : fallbackLabel}
      />
    );
  }

  return (
    <div className="msg msg-assistant is-streaming">
      {hasThinking && (
        <ThinkingBlock text={snap.thinking} streaming={!hasContent} defaultOpen={!hasContent} />
      )}
      {hasContent ? (
        <FluidStreamingText text={snap.reply} showCursor={true} />
      ) : (
        !hasThinking && <AiThinkingIndicator label="Thinking…" />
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
  models,
  selectedModel,
  thinkingEnabled,
  thinkingByMessageId,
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
  voiceState = "idle",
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

  const activeModel = useMemo(
    () => models.find((m) => m.id === selectedModel),
    [models, selectedModel],
  );
  const isAutoModel = selectedModel === "auto" || !activeModel;
  const activeModelLabel = isAutoModel ? "Auto" : activeModel.name;
  const supportsImages = useMemo(
    () =>
      isAutoModel
        ? models.length === 0 || models.some((m) => m.supportsImages)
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
  const handleToggleModelPicker = useCallback(
    () => setModelPicker((open) => !open),
    [],
  );
  const handleCloseModelPicker = useCallback(() => setModelPicker(false), []);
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
  const handleComposerFocus = useCallback(() => setMemoryPicker(false), []);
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
        if (aiBusy) return;
        onSendPrompt();
      }
    },
    [aiBusy, onSendPrompt],
  );
  const handleImageInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      if (e.target.files?.length) onAddImages(e.target.files);
      e.target.value = "";
    },
    [onAddImages],
  );
  const handleStopPrompt = useCallback(() => onStopPrompt?.(), [onStopPrompt]);

  useEffect(() => {
    if (!modelPicker) return;
    const onOutside = (e: MouseEvent) => {
      if (modelWrapRef.current && !modelWrapRef.current.contains(e.target as Node)) {
        setModelPicker(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setModelPicker(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [modelPicker]);

  useEffect(() => {
    if (!memoryPicker) return;
    const onOutside = (e: MouseEvent) => {
      if (shellRef.current && !shellRef.current.contains(e.target as Node)) {
        setMemoryPicker(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMemoryPicker(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [memoryPicker]);

  useEffect(() => {
    const el = promptRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(120, el.scrollHeight)}px`;
  }, [prompt, promptRef]);

  const todayIso = useMemo(() => dayKey(now, tz), [now, tz]);
  const viewLabel =
    view === "today"
      ? "Today"
      : view === "upcoming"
        ? "Upcoming"
        : view === "tracker"
          ? "Tracker"
          : "Journal";
  const trackerCount = data?.metrics?.length || 0;
  const memoryCount = data?.memories?.length || 0;
  const openCountLabel = useMemo(() => {
    if (view !== "upcoming") return `${pending} open`;
    const openTasks = (data?.tasks || []).filter((t) => !t.done);
    const unscheduledOpenCount = openTasks.filter((t) => !t.due_at).length;
    const datedUpcomingCount = openTasks.filter((t) => {
      if (!t.due_at) return false;
      const d = dayKey(t.due_at, tz);
      return calendarDate ? d === calendarDate : d >= todayIso;
    }).length;
    return unscheduledOpenCount > 0
      ? `${datedUpcomingCount} dated · ${unscheduledOpenCount} unscheduled`
      : `${datedUpcomingCount} open`;
  }, [view, pending, data?.tasks, tz, calendarDate, todayIso]);
  const sessionDateLabel = useMemo(() => formatSessionDate(now, tz), [now, tz]);

  const threadRows = useMemo(() => {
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
  }, [chatMessages, aiBusy, streamingReplyId]);

  const starterItems = useMemo(
    () =>
      view === "upcoming"
        ? [
            {
              icon: CalendarDays,
              label: "Prepare for upcoming exam",
              prompt: "I have a test coming up. Help me make a preparation plan.",
            },
            {
              icon: Sun,
              label: "Spot schedule conflicts",
              prompt: "Review my upcoming tasks with their times and flag any overlaps or busy days.",
            },
            {
              icon: BookOpen,
              label: "Sort unscheduled tasks",
              prompt: "Look at my unscheduled tasks and suggest realistic times for the next few days.",
            },
          ]
        : view === "tracker"
          ? [
              {
                icon: ChartNoAxesCombined,
                label: "How are my trackers doing?",
                prompt: "Summarize my water, sleep, focus, and habit progress for today and this week.",
              },
              {
                icon: Sparkles,
                label: "Log 500 ml water",
                prompt: "Log 500 ml of water right now.",
              },
              {
                icon: Plus,
                label: "Create a daily habit tracker",
                prompt: "Help me set up a new daily habit tracker with a fitting icon and pin it to Today.",
              },
            ]
          : view === "journal"
            ? [
                {
                  icon: BookOpen,
                  label: "Untangle a brain dump",
                  prompt: "I have a lot on my mind. Help me sort through it, one question at a time.",
                },
                {
                  icon: Sparkles,
                  label: "Reflect on recent entries",
                  prompt: "Look at my recent journal entries and highlight one pattern and one small next step.",
                },
                {
                  icon: Check,
                  label: "Turn notes into tasks",
                  prompt: "Review my latest journal entry and propose actionable tasks without duplicating existing ones.",
                },
              ]
            : [
                {
                  icon: Sun,
                  label: "Plan today realistically",
                  prompt: "Help me choose a realistic plan for today using my current tasks and their times.",
                },
                {
                  icon: ChartNoAxesCombined,
                  label: "Check today's progress",
                  prompt: "Give me a quick snapshot of today's tasks, overdue items, and pinned habits.",
                },
                {
                  icon: BookOpen,
                  label: "Untangle a brain dump",
                  prompt: "I have a lot on my mind. Help me sort through it, one question at a time.",
                },
              ],
    [view],
  );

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
        <header className="chat-header">
          <div className="header-identity">
            <span className="brand-mark" aria-hidden="true">
              <Sparkles size={17} strokeWidth={1.95} />
            </span>
            <div className="header-copy" ref={modelWrapRef}>
              <button
                type="button"
                id="aiDrawerTitle"
                className="model-trigger"
                aria-haspopup="listbox"
                aria-expanded={modelPicker}
                aria-label={`Choose AI model. Current: ${activeModelLabel}`}
                onClick={handleToggleModelPicker}
              >
                <span className="model-trigger-label">{activeModelLabel}</span>
                <ChevronDown size={14} strokeWidth={2.2} className="model-trigger-chevron" aria-hidden="true" />
              </button>
              {modelPicker && (
                <div className="model-popover" role="listbox" aria-label="AI models">
                  <div className="model-pop-head">AI model</div>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isAutoModel}
                    className={`model-pop-item ${isAutoModel ? "is-selected" : ""}`}
                    onClick={handleSelectAutoModel}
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
                      onClick={handleCloseModelPicker}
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
                  <button
                    type="button"
                    className="model-pop-item"
                    onClick={handleOpenAllModels}
                  >
                    <span className="model-pop-copy">
                      <span className="model-pop-name">All models…</span>
                      <span className="model-pop-meta">Search and pick any model</span>
                    </span>
                  </button>
                </div>
              )}
              <SheetSelect
                hideTrigger
                open={allModelsSheetOpen}
                onOpenChange={setAllModelsSheetOpen}
                title="AI Model"
                aria-label="AI Model"
                searchable={true}
                searchPlaceholder="Search models…"
                value={selectedModel}
                onChange={handleSelectModelChange}
                options={allModelsOptions}
              />
              <p className="header-context tabular">
                <strong>{viewLabel}</strong>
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
                <span className="sep">·</span>
                {openCountLabel}
                <span className="sep">·</span>
                {trackerCount} {trackerCount === 1 ? "tracker" : "trackers"}
                {memoryCount > 0 && (
                  <>
                    <span className="sep">·</span>
                    {memoryCount} {memoryCount === 1 ? "memory" : "memories"}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="header-actions">
            {!recovery && !!data?.messages?.length &&
              (confirmClear ? (
                <div className="clear-confirm" role="group" aria-label="Confirm clear conversation">
                  <button
                    type="button"
                    className="header-btn is-confirm"
                    disabled={aiBusy || clearingAi}
                    onClick={onClearConfirm}
                  >
                    {clearingAi ? "Clearing…" : "Clear"}
                  </button>
                  <button
                    type="button"
                    className="header-btn"
                    disabled={clearingAi}
                    onClick={onClearCancel}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="header-btn"
                  disabled={aiBusy || clearingAi}
                  aria-label="Clear conversation"
                  onClick={onClearAsk}
                >
                  <RotateCcw size={13.5} strokeWidth={2} aria-hidden="true" />
                  <span>Clear</span>
                </button>
              ))}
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

        <div
          className="chat-main"
          ref={chatScrollRef}
          onScroll={handleChatScroll}
        >
          {!chatMessages.length ? (
            <section className="empty-state" aria-label="Start conversation">
              <span className="empty-mark" aria-hidden="true">
                <Sparkles size={20} strokeWidth={1.9} />
              </span>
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
          ) : (
            <>
              <div className="session-divider tabular">
                {sessionDateLabel} · {tz}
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
                    aiConfigured={!!data?.aiConfigured}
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
            {!data?.aiConfigured && (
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
                {!aiBusy && prompt.trim() && data?.aiConfigured && (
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
              <div className="mem-popover" role="menu" aria-label="Attach photo or memory">
                {supportsImages ? (
                  <>
                    <button
                      type="button"
                      className="mem-pop-photo-btn"
                      role="menuitem"
                      disabled={attachedImages.length >= MAX_ATTACHED_IMAGES}
                      onClick={() => {
                        setMemoryPicker(false);
                        imageInputRef.current?.click();
                      }}
                    >
                      <ImagePlus size={15} strokeWidth={2.1} aria-hidden="true" />
                      <span>
                        {attachedImages.length >= MAX_ATTACHED_IMAGES
                          ? `Max ${MAX_ATTACHED_IMAGES} photos attached`
                          : "Add photo"}
                      </span>
                    </button>
                    <div className="mem-pop-divider" role="separator" />
                  </>
                ) : (
                  <>
                    <p className="mem-pop-hint">
                      {activeModelLabel} is text-only. Switch model to attach photos.
                    </p>
                    <div className="mem-pop-divider" role="separator" />
                  </>
                )}
                <div className="mem-pop-head">
                  <span>Attach memory (max {MAX_ATTACHED_MEMORIES})</span>
                  <button
                    type="button"
                    className="mem-pop-manage"
                    onClick={handleOpenMemoriesSettings}
                  >
                    Manage
                  </button>
                </div>
                {data?.memories?.length ? (
                  data.memories.map((memory) => {
                    const checked = attachedMemoryIdSet.has(memory.id);
                    const disabled =
                      !checked && attachedMemories.length >= MAX_ATTACHED_MEMORIES;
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

            {voiceSurface === "inline" ? (
              <InlineVoiceBar
                transcript={voiceTranscript}
                rms={voiceRms}
                onCancel={onStopVoice}
                onDone={onVoiceDone}
                onSend={onVoiceSend}
              />
            ) : (
            <div className="composer" role="group" aria-label="Message composer">
              {(!!attachedMemories.length || !!attachedImages.length) && (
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
                onFocus={handleComposerFocus}
                onChange={handleComposerChange}
                maxLength={6000}
                rows={1}
                placeholder="Message AI companion…"
                aria-label="Message AI companion"
                onKeyDown={handleComposerKeyDown}
              />

              <div className="composer-row">
                <div className="composer-tools">
                  <button
                    type="button"
                    className="attach-btn"
                    aria-label="Attach memory"
                    aria-expanded={memoryPicker}
                    onClick={handleToggleMemoryPicker}
                  >
                    <Plus size={16} strokeWidth={2} aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    className={`think-toggle-btn ${thinkingEnabled ? "is-on" : ""}`}
                    aria-pressed={thinkingEnabled}
                    aria-label="Toggle thinking"
                    title={thinkingEnabled ? "Thinking mode on" : "Thinking mode off"}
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
                </div>

                {aiBusy ? (
                  <button
                    key="stop"
                    type="button"
                    className="send-btn"
                    onClick={handleStopPrompt}
                    aria-label="Stop generating"
                  >
                    <Square size={11} fill="currentColor" strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    key="send"
                    type="submit"
                    className="send-btn"
                    disabled={
                      (!prompt.trim() && !attachedImages.length) ||
                      imagesBlocked ||
                      clearingAi ||
                      !data?.aiConfigured
                    }
                    aria-label="Send message"
                  >
                    <ArrowUp size={15} strokeWidth={2.3} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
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
