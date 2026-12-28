"use client";

import type { CSSProperties } from "react";
import { Check, ChevronRight, Link2 } from "lucide-react";
import { deriveIntervalValue } from "@/lib/action-snapshots";
import type { Action, AppData } from "@/lib/types";
import { TrackerIcon } from "../tracker-icon-picker";
import {
  NUMBER_FMT,
  type TagColors,
  formatClock,
  formatShortDue,
  prioClass,
  prioLabel,
  resolveReferencedMetric,
} from "./chat-formatters";

export function renderCheckBtn(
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


export type ProposalRowBaseProps = {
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

  const subCount = Array.isArray(action.subtasks) ? action.subtasks.length : 0;
  const addSubCount = Array.isArray(action.add_subtasks) ? action.add_subtasks.length : 0;

  return (
    <span className="row-meta tabular">
      {primaryMeta}
      {addSubCount > 0 ? (
        <>
          {" · "}
          +{addSubCount} {addSubCount === 1 ? "subtask" : "subtasks"}
        </>
      ) : subCount > 0 ? (
        <>
          {" · "}
          {subCount} {subCount === 1 ? "subtask" : "subtasks"}
        </>
      ) : null}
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

export function TaskProposalRow({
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
          ...(colors["--tag-hue"] ? { "--tag-hue": colors["--tag-hue"] } : null),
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

export function MetricProposalRow({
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

export function MetricEntryProposalRow({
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

export function JournalProposalRow({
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

export function MemoryProposalRow({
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
          {a.area && (
            <span className="mini-tag">{a.area === "solution" ? "Solution" : "Note"}</span>
          )}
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


export function ReminderProposalRow({
  action: a,
  title,
  checked,
  showCheck,
  isApplying,
  onToggle,
}: ProposalRowBaseProps) {
  return (
    <div className={`plain-row ${!checked ? "is-skipped" : ""}`}>
      <div className="plain-row-head">
        <div className="plain-row-title-wrap">
          {showCheck &&
            renderCheckBtn(checked, `Include ${title}`, onToggle, isApplying)}
          <span className="row-title">{title}</span>
        </div>
        <div className="plain-row-tags">
          {a.section && <span className="mini-tag">{a.section}</span>}
          {a.repeat_rule && a.repeat_rule !== "once" && (
            <span className="mini-tag">{a.repeat_rule}</span>
          )}
        </div>
      </div>
      {a.next_trigger_at && (
        <p className="mem-added-preview">{a.next_trigger_at}</p>
      )}
      {a.notes && <p className="mem-added-preview">{a.notes}</p>}
    </div>
  );
}

export function ProfileProposalRow({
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

export function DefaultProposalRow({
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

