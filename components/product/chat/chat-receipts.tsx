"use client";

import { memo, useMemo, useState } from "react";
import { Check, ChevronRight, RotateCcw, Trash2 } from "lucide-react";
import {
  buildActionSnapshots,
  deriveIntervalValue,
  groupAppliedSnapshots,
  sanitizeReceiptDetail,
  type AppliedActionSnapshot,
} from "@/lib/action-snapshots";
import type { Action, AppData } from "@/lib/types";
import { NUMBER_FMT, formatShortDate, resolveReferencedMetric } from "./chat-formatters";

type AppliedReceiptListProps = {
  messageId?: string;
  actions: Action[];
  snapshots?: AppliedActionSnapshot[];
  data: AppData | null;
  tz: string;
  todayIso: string;
  isAutoApplied?: boolean;
  canUndo?: boolean;
  isUndoing?: boolean;
  onUndo?: (id: string) => void;
};

export const AiThinkingIndicator = memo(function AiThinkingIndicator({ label }: { label: string }) {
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

export const AppliedReceiptList = memo(function AppliedReceiptList({
  messageId,
  actions,
  snapshots,
  data,
  tz,
  todayIso,
  isAutoApplied = false,
  canUndo = false,
  isUndoing = false,
  onUndo,
}: AppliedReceiptListProps) {
  const [diffExpanded, setDiffExpanded] = useState(false);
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

  if (isAutoApplied) {
    const showUndo = Boolean(canUndo && messageId && onUndo);
    const label =
      resolved.length === 1
        ? "Auto-applied · 1 change"
        : `Auto-applied · ${resolved.length} changes`;
    return (
      <div className={`receipt-card is-auto-applied ${diffExpanded ? "is-expanded" : ""}`}>
        <div className="receipt-auto-bar">
          <button
            type="button"
            className="receipt-auto-toggle"
            aria-expanded={diffExpanded}
            onClick={() => setDiffExpanded((open) => !open)}
          >
            <span className="receipt-dot">
              <Check size={11} strokeWidth={2.7} aria-hidden="true" />
            </span>
            <span className="receipt-auto-label">{label}</span>
            <ChevronRight
              size={13.5}
              strokeWidth={2.2}
              className="receipt-group-chevron"
              aria-hidden="true"
            />
          </button>
          {showUndo && (
            <button
              type="button"
              className="receipt-undo-btn"
              disabled={isUndoing}
              onClick={() => onUndo!(messageId!)}
            >
              <RotateCcw size={11.5} strokeWidth={2.2} aria-hidden="true" />
              <span>{isUndoing ? "Undoing…" : "Undo"}</span>
            </button>
          )}
        </div>
        {diffExpanded && (
          <ul className="receipt-tree" aria-label={label}>
            {resolved.map((item, idx) => {
              const meta = [item.verb, item.timestampText, item.detailText]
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
  }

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
