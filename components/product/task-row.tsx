"use client";
import { Check, CalendarDays, ChevronRight } from "lucide-react";
import { memo, useState, useRef, useEffect, type CSSProperties } from "react";
import { tagColors, priorityLabel } from "@/lib/task-display";
import type { Task } from "@/lib/types";
import { relativeTaskDate, dayKey } from "@/lib/dates";
import { captureMorphOrigin } from "@/lib/shared-transition";

import { haptic } from "@/lib/haptics";

type TaskRowProps = {
  task: Task;
  tags: string[];
  timezone: string;
  busy: boolean;
  hideTime?: boolean;
  onToggle: () => void;
  onEdit: () => void;
};

function areTagsEqual(a: string[], b: string[]) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export const TaskRow = memo(
  function TaskRow({
    task,
    tags,
    timezone,
    busy,
    hideTime = false,
    onToggle,
    onEdit,
  }: TaskRowProps) {
    const overdue =
      task.due_at &&
      !task.done &&
      dayKey(task.due_at, timezone) < dayKey(new Date(), timezone);
    const showTime =
      !hideTime && !!((task.done && task.completed_at) || task.due_at);
    const showNotes = !!(task.notes && !task.due_at);
    const [phase, setPhase] = useState<"idle" | "completing" | "reopening">("idle");
    const phaseTimerRef = useRef<number | null>(null);
    useEffect(() => {
      return () => {
        if (phaseTimerRef.current != null) {
          window.clearTimeout(phaseTimerRef.current);
        }
      };
    }, []);
    const handleToggle = () => {
      if (busy || phase !== "idle") return;
      if (phaseTimerRef.current != null) {
        window.clearTimeout(phaseTimerRef.current);
      }
      if (!task.done) {
        haptic("success");
        setPhase("completing");
        phaseTimerRef.current = window.setTimeout(() => {
          setPhase("idle");
          onToggle();
        }, 235);
      } else {
        haptic("light");
        setPhase("reopening");
        phaseTimerRef.current = window.setTimeout(() => {
          setPhase("idle");
          onToggle();
        }, 180);
      }
    };
    const visuallyChecked =
      phase === "completing" ? true : phase === "reopening" ? false : !!task.done;
    return (
      <div
        className={`task-row ${task.tag ? "tagged-task" : ""} ${overdue ? "is-overdue" : ""} ${task.done ? "is-done" : ""} ${phase === "completing" ? "is-completing" : ""} ${phase === "reopening" ? "is-reopening" : ""}`}
        style={
          task.tag ? (tagColors(task.tag, tags) as CSSProperties) : undefined
        }
      >
        <button
          className="check-target"
          data-haptic="custom"
          aria-label={`${task.done ? "Reopen" : "Complete"} ${task.title}`}
          aria-pressed={visuallyChecked}
          onClick={handleToggle}
          disabled={busy || phase !== "idle"}
        >
          <span className="task-check">
            {visuallyChecked && <Check size={13} strokeWidth={3} />}
          </span>
        </button>
        <button
          className="task-body"
          onClick={(e) => {
            captureMorphOrigin(e.currentTarget);
            onEdit();
          }}
        >
          <span className="task-title">
            {task.kind === "event" && (
              <CalendarDays size={14} className="task-event-icon" />
            )}
            {task.title}
          </span>
          {(showTime || showNotes) && (
            <span className="task-meta">
              {showTime && (
                <span className={overdue ? "overdue" : ""}>
                  {overdue ? "Overdue · " : ""}
                  {relativeTaskDate(
                    (task.done && task.completed_at) || task.due_at!,
                    timezone,
                    !!task.done,
                  )}
                </span>
              )}
              {showNotes && (
                <span className="note-preview">{task.notes}</span>
              )}
            </span>
          )}
        </button>
        <div className="task-row-right">
          {task.tag && <span className="task-tag-label">{task.tag}</span>}
          <span
            className={`priority-dot priority-${task.priority}`}
            role="img"
            aria-label={`${priorityLabel(task.priority)} priority`}
            title={`${priorityLabel(task.priority)} priority`}
          />
          <button
            className="icon-button row-edit"
            onClick={(e) => {
              captureMorphOrigin(e.currentTarget);
              onEdit();
            }}
            aria-label={`Edit ${task.title}`}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.task === next.task &&
    prev.timezone === next.timezone &&
    prev.busy === next.busy &&
    prev.hideTime === next.hideTime &&
    areTagsEqual(prev.tags, next.tags),
);
