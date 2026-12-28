"use client";
import {
  Check,
  CalendarDays,
  Link2,
  ListChecks,
  X,
} from "lucide-react";
import { memo, useState, useRef, useEffect, useLayoutEffect, useMemo, type CSSProperties } from "react";
import { tagColors, priorityLabel } from "@/lib/task-display";
import type { Subtask, Task } from "@/lib/types";
import { relativeTaskDate, dayKey, formatClock } from "@/lib/dates";
import { captureMorphOrigin } from "@/lib/shared-transition";
import { prefersReducedMotion } from "@/lib/motion";
import { haptic } from "@/lib/haptics";
import { parseNoteSegments } from "@/lib/note-links";
import { NoteLinkChip } from "./note-link-chip";
import { SwipeableSubtaskRow } from "../ui/swipeable-task-row";

type TaskRowProps = {
  task: Task;
  tags: string[];
  timezone: string;
  busy: boolean;
  hideTime?: boolean;
  hidePriority?: boolean;
  entering?: "completed" | "active" | null;
  linkedTrackerTitle?: string;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onUpdateSubtasks?: (subtasks: Subtask[]) => void;
};

function areTagsEqual(a: string[], b: string[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function taskRowClassName(
  task: Task,
  overdue: boolean,
  phase: "idle" | "completing" | "reopening",
  entering: "completed" | "active" | null,
  expanded: boolean,
) {
  return [
    "task-row",
    task.tag ? "tagged-task" : "",
    overdue ? "is-overdue" : "",
    task.done ? "is-done" : "",
    expanded ? "is-expanded" : "",
    phase === "completing" ? "is-completing" : "",
    phase === "reopening" ? "is-reopening" : "",
    entering === "completed" ? "is-entering-completed" : "",
    entering === "active" ? "is-entering-active" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function TaskRowMeta({
  task,
  timezone,
  overdue,
  showDateLabel,
  showNotes,
  hasSubtasks,
}: {
  task: Task;
  timezone: string;
  overdue: boolean;
  showDateLabel: boolean;
  showNotes: boolean;
  hasSubtasks: boolean;
}) {
  const dateSource = (task.done && task.completed_at) || task.due_at;
  const isSameDay =
    Boolean(dateSource) &&
    dayKey(dateSource!, timezone) === dayKey(new Date(), timezone);
  const showRelativeDay = showDateLabel && Boolean(dateSource) && (!isSameDay || overdue);
  const showNotePreview = showNotes && !hasSubtasks;
  if (!showRelativeDay && !showNotePreview) return null;
  const relativeFull = showRelativeDay && dateSource ? relativeTaskDate(dateSource, timezone, !!task.done) : "";
  const relativeDayOnly = relativeFull.includes(" · ") ? relativeFull.split(" · ")[0] : relativeFull;
  return (
    <span className="task-meta">
      {showRelativeDay && relativeDayOnly && (
        <span className={overdue ? "overdue" : ""}>
          {overdue ? `Overdue · ${relativeDayOnly}` : relativeDayOnly}
        </span>
      )}
      {showNotePreview && <span className="note-preview">{task.notes}</span>}
    </span>
  );
}

export const TaskRow = memo(
  function TaskRow({
    task,
    tags,
    timezone,
    busy,
    hideTime = false,
    hidePriority = false,
    entering = null,
    linkedTrackerTitle,
    expanded: controlledExpanded,
    onToggleExpand,
    onToggle,
    onEdit,
    onUpdateSubtasks,
  }: TaskRowProps) {
    const subtasks = task.subtasks ?? [];
    const overdue = Boolean(
      task.due_at &&
        !task.done &&
        dayKey(task.due_at, timezone) < dayKey(new Date(), timezone),
    );
    const showTime =
      !hideTime && Boolean((task.done && task.completed_at) || task.due_at);
    const showNotes = Boolean(task.notes && !task.due_at);
    const [phase, setPhase] = useState<"idle" | "completing" | "reopening">("idle");
    const [localExpanded, setLocalExpanded] = useState(false);
    const expanded = controlledExpanded !== undefined ? controlledExpanded : localExpanded;
    const phaseTimerRef = useRef<number | null>(null);
    const longPressTimerRef = useRef<number | null>(null);
    const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
    const longPressFiredRef = useRef(false);
    const titleRef = useRef<HTMLSpanElement>(null);
    const subtasksListRef = useRef<HTMLUListElement>(null);
    const prevExpandedRef = useRef(expanded);
    const titleAnimTimerRef = useRef<number | null>(null);
    const firstSubtaskTitle = subtasks[0]?.title;

    useLayoutEffect(() => {
      const ul = subtasksListRef.current;
      if (!ul) return;
      const firstCard = ul.firstElementChild as HTMLElement | null;
      if (firstCard && firstCard.offsetHeight > 0) {
        ul.style.setProperty("--card1-h", `${firstCard.offsetHeight}px`);
      }
    }, [subtasks.length, firstSubtaskTitle]);

    const noteSegments = useMemo(
      () => (task.notes.trim() ? parseNoteSegments(task.notes.trim()) : []),
      [task.notes],
    );

    const cancelLongPress = () => {
      if (longPressTimerRef.current != null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      longPressOriginRef.current = null;
    };

    useEffect(() => {
      return () => {
        if (phaseTimerRef.current != null) {
          window.clearTimeout(phaseTimerRef.current);
          phaseTimerRef.current = null;
        }
        if (titleAnimTimerRef.current != null) {
          window.clearTimeout(titleAnimTimerRef.current);
          titleAnimTimerRef.current = null;
        }
        cancelLongPress();
      };
    }, [task.done]);

    useLayoutEffect(() => {
      if (prevExpandedRef.current === expanded) return;
      prevExpandedRef.current = expanded;

      const el = titleRef.current;
      if (!el || prefersReducedMotion()) return;

      if (titleAnimTimerRef.current != null) {
        window.clearTimeout(titleAnimTimerRef.current);
        titleAnimTimerRef.current = null;
      }

      const computedLineH = parseFloat(window.getComputedStyle(el).lineHeight);
      const singleH = Number.isFinite(computedLineH) && computedLineH > 0 ? computedLineH : 21;

      if (expanded) {
        el.classList.remove("is-title-collapsing");
        el.style.transition = "none";
        el.style.height = "auto";
        const fullH = el.scrollHeight;
        if (fullH <= singleH + 3) {
          el.style.height = "";
          el.style.overflow = "";
          el.style.transition = "";
          return;
        }
        el.style.height = `${singleH}px`;
        el.style.overflow = "hidden";
        void el.offsetHeight;
        el.style.transition = "height 300ms cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.height = `${fullH}px`;
        titleAnimTimerRef.current = window.setTimeout(() => {
          titleAnimTimerRef.current = null;
          el.style.height = "";
          el.style.overflow = "";
          el.style.transition = "";
        }, 315);
      } else {
        el.classList.add("is-title-collapsing");
        el.style.transition = "none";
        el.style.height = "auto";
        const fullH = el.scrollHeight;
        if (fullH <= singleH + 3) {
          el.classList.remove("is-title-collapsing");
          el.style.height = "";
          el.style.overflow = "";
          el.style.transition = "";
          return;
        }
        el.style.height = `${fullH}px`;
        el.style.overflow = "hidden";
        void el.offsetHeight;
        el.style.transition = "height 300ms cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.height = `${singleH}px`;
        titleAnimTimerRef.current = window.setTimeout(() => {
          titleAnimTimerRef.current = null;
          el.classList.remove("is-title-collapsing");
          el.style.height = "";
          el.style.overflow = "";
          el.style.transition = "";
        }, 310);
      }
    }, [expanded]);

    const handleToggle = () => {
      if (busy || phase !== "idle") return;
      if (phaseTimerRef.current != null) {
        window.clearTimeout(phaseTimerRef.current);
        phaseTimerRef.current = null;
      }
      haptic(task.done ? "light" : "success");
      if (prefersReducedMotion()) {
        onToggle();
        return;
      }
      const nextPhase = task.done ? "reopening" : "completing";
      setPhase(nextPhase);
      phaseTimerRef.current = window.setTimeout(() => {
        phaseTimerRef.current = null;
        setPhase("idle");
        onToggle();
      }, 200);
    };

    const visuallyChecked =
      phase === "completing" ? true : phase === "reopening" ? false : Boolean(task.done);
    const openEdit = (target: HTMLElement) => {
      captureMorphOrigin(target);
      onEdit();
    };

    const handleCapsulePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if ((e.target as HTMLElement).closest("a, button, input, textarea, form")) return;
      cancelLongPress();
      longPressFiredRef.current = false;
      const target = e.currentTarget;
      longPressOriginRef.current = { x: e.clientX, y: e.clientY };
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        longPressOriginRef.current = null;
        longPressFiredRef.current = true;
        haptic("light");
        openEdit(target);
      }, 420);
    };

    const handleCapsulePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const origin = longPressOriginRef.current;
      if (!origin) return;
      if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 10) {
        cancelLongPress();
      }
    };

    const handleCapsuleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (longPressFiredRef.current) {
        longPressFiredRef.current = false;
        return;
      }
      if ((e.target as HTMLElement).closest("a, button, input, textarea, form, .task-expand-wrap.is-open")) {
        return;
      }
      haptic("selection");
      if (onToggleExpand) {
        onToggleExpand();
      } else {
        setLocalExpanded((prev) => !prev);
      }
    };

    const toggleSubtask = (subtaskId: string) => {
      if (!onUpdateSubtasks) return;
      haptic("light");
      const next = subtasks.map((s) =>
        s.id === subtaskId ? { ...s, done: !s.done } : s,
      );
      onUpdateSubtasks(next);
    };

    const removeSubtask = (subtaskId: string) => {
      if (!onUpdateSubtasks) return;
      haptic("light");
      onUpdateSubtasks(subtasks.filter((s) => s.id !== subtaskId));
    };

    const doneSubtasks = subtasks.filter((s) => s.done).length;
    const timeSource = (task.done && task.completed_at) || task.due_at;
    const clockLabel =
      showTime && timeSource ? formatClock(timeSource, timezone) : "";

    return (
      <div
        data-task-id={task.id}
        data-expanded={expanded ? "true" : "false"}
        data-has-subtasks={subtasks.length > 0 ? "true" : undefined}
        className={taskRowClassName(task, overdue, phase, entering, expanded)}
        style={task.tag ? (tagColors(task.tag, tags) as CSSProperties) : undefined}
        onPointerDown={handleCapsulePointerDown}
        onPointerMove={handleCapsulePointerMove}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerLeave={cancelLongPress}
        onClick={handleCapsuleClick}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="task-card-head">
          <div className="task-row-main">
            {!hidePriority && (
              <span
                className={`priority-dot priority-${task.priority}`}
                role="img"
                aria-label={`${priorityLabel(task.priority)} priority`}
                title={`${priorityLabel(task.priority)} priority`}
              />
            )}
            {clockLabel && (
              <span className={`task-time-pill tabular ${overdue ? "is-overdue" : ""}`}>
                {clockLabel}
              </span>
            )}
            <div className="task-body">
              <span className="task-title-line">
                <span ref={titleRef} className="task-title">
                  {task.kind === "event" && (
                    <CalendarDays size={14} className="task-event-icon" />
                  )}
                  {task.title}
                </span>
                {!expanded && subtasks.length > 0 && (
                  <span
                    className="task-subtask-pill tabular"
                    aria-label={`${doneSubtasks} of ${subtasks.length} subtasks done`}
                  >
                    <ListChecks size={11} strokeWidth={2.3} aria-hidden="true" />
                    <span>
                      {doneSubtasks}/{subtasks.length}
                    </span>
                  </span>
                )}
              </span>
              {!expanded && (
                <TaskRowMeta
                  task={task}
                  timezone={timezone}
                  overdue={overdue}
                  showDateLabel={showTime}
                  showNotes={showNotes}
                  hasSubtasks={subtasks.length > 0}
                />
              )}
            </div>
            <div className="task-row-right">
              {task.tag && <span className="task-tag-label">{task.tag}</span>}
              <button
                type="button"
                className="check-target"
                data-haptic="custom"
                aria-label={`${task.done ? "Reopen" : "Complete"} ${task.title}`}
                aria-pressed={visuallyChecked}
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggle();
                }}
                disabled={busy || phase !== "idle"}
              >
                <span className="task-check">
                  {visuallyChecked && <Check size={13} strokeWidth={3} />}
                </span>
              </button>
            </div>
          </div>
          {noteSegments.length > 0 && (
            <div
              className={`task-head-notes-wrap ${expanded ? "is-open" : ""}`}
              aria-hidden={!expanded}
            >
              <div className="task-head-notes-inner">
                <div className="task-head-notes">
                  <div className="task-detail-notes">
                    {noteSegments.map((seg, i) =>
                      seg.type === "link" ? (
                        <NoteLinkChip key={`${seg.link.href}-${i}`} link={seg.link} />
                      ) : (
                        <span key={i}>{seg.value}</span>
                      ),
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {(subtasks.length > 0 || linkedTrackerTitle) && (
          <div
            className={`task-expand-wrap ${expanded ? "is-open" : ""}`}
            data-subtask-stack={
              subtasks.length >= 2 ? "multi" : subtasks.length === 1 ? "single" : undefined
            }
            aria-hidden={!expanded}
          >
            <div className="task-expand-inner">
              <div className="task-details-panel">
                {subtasks.length > 0 && (
                  <ul
                    ref={subtasksListRef}
                    className="task-subtasks-list"
                    style={{ "--card-count": subtasks.length } as CSSProperties}
                    aria-label={`Subtasks (${doneSubtasks} of ${subtasks.length} complete)`}
                  >
                    {subtasks.map((sub, idx) => (
                      <SwipeableSubtaskRow
                        key={sub.id}
                        done={sub.done}
                        disabled={!expanded || !onUpdateSubtasks}
                        style={{ "--card-idx": idx } as CSSProperties}
                        className={`subtask-item subtask-card ${sub.done ? "is-done" : ""}`}
                        onSwipeToggle={() => toggleSubtask(sub.id)}
                      >
                        <div className="subtask-body">
                          <span className="subtask-title">{sub.title}</span>
                        </div>
                        {onUpdateSubtasks && (
                          <button
                            type="button"
                            className="subtask-remove"
                            aria-label={`Remove ${sub.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeSubtask(sub.id);
                            }}
                          >
                            <X size={13} strokeWidth={2.1} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="subtask-check-btn"
                          aria-label={`${sub.done ? "Uncheck" : "Check"} ${sub.title}`}
                          aria-pressed={sub.done}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSubtask(sub.id);
                          }}
                        >
                          <span className="subtask-check">
                            {sub.done && <Check size={12} strokeWidth={3} />}
                          </span>
                        </button>
                      </SwipeableSubtaskRow>
                    ))}
                  </ul>
                )}

                {linkedTrackerTitle && (
                  <div className="task-detail-footer">
                    <span className="task-detail-chip is-tracker">
                      <Link2 size={13} strokeWidth={2} aria-hidden="true" />
                      <span>{linkedTrackerTitle}</span>
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  },
  (prev, next) =>
    prev.task === next.task &&
    prev.timezone === next.timezone &&
    prev.busy === next.busy &&
    prev.hideTime === next.hideTime &&
    prev.hidePriority === next.hidePriority &&
    prev.entering === next.entering &&
    prev.expanded === next.expanded &&
    prev.linkedTrackerTitle === next.linkedTrackerTitle &&
    areTagsEqual(prev.tags, next.tags),
);
