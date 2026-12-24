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

function taskRowClassName(task: Task, overdue: boolean, phase: "idle" | "completing" | "reopening") {
  return [
    "task-row",
    task.tag ? "tagged-task" : "",
    overdue ? "is-overdue" : "",
    task.done ? "is-done" : "",
    phase === "completing" ? "is-completing" : "",
    phase === "reopening" ? "is-reopening" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function TaskRowMeta({
  task,
  timezone,
  overdue,
  showTime,
  showNotes,
}: {
  task: Task;
  timezone: string;
  overdue: boolean;
  showTime: boolean;
  showNotes: boolean;
}) {
  if (!showTime && !showNotes) return null;
  const dateSource = (task.done && task.completed_at) || task.due_at;
  return (
    <span className="task-meta">
      {showTime && dateSource && (
        <span className={overdue ? "overdue" : ""}>
          {overdue ? "Overdue · " : ""}
          {relativeTaskDate(dateSource, timezone, !!task.done)}
        </span>
      )}
      {showNotes && <span className="note-preview">{task.notes}</span>}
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
    onToggle,
    onEdit,
  }: TaskRowProps) {
    const overdue = Boolean(
      task.due_at &&
        !task.done &&
        dayKey(task.due_at, timezone) < dayKey(new Date(), timezone),
    );
    const showTime =
      !hideTime && Boolean((task.done && task.completed_at) || task.due_at);
    const showNotes = Boolean(task.notes && !task.due_at);
    const [phase, setPhase] = useState<"idle" | "completing" | "reopening">("idle");
    const phaseTimerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (phaseTimerRef.current != null) window.clearTimeout(phaseTimerRef.current);
      };
    }, []);

    const handleToggle = () => {
      if (busy || phase !== "idle") return;
      if (phaseTimerRef.current != null) window.clearTimeout(phaseTimerRef.current);
      const nextPhase = task.done ? "reopening" : "completing";
      haptic(task.done ? "light" : "success");
      setPhase(nextPhase);
      phaseTimerRef.current = window.setTimeout(() => {
        setPhase("idle");
        onToggle();
      }, task.done ? 180 : 235);
    };

    const visuallyChecked =
      phase === "completing" ? true : phase === "reopening" ? false : Boolean(task.done);
    const openEdit = (target: HTMLElement) => {
      captureMorphOrigin(target);
      onEdit();
    };

    return (
      <div
        className={taskRowClassName(task, overdue, phase)}
        style={task.tag ? (tagColors(task.tag, tags) as CSSProperties) : undefined}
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
        <button className="task-body" onClick={(e) => openEdit(e.currentTarget)}>
          <span className="task-title">
            {task.kind === "event" && (
              <CalendarDays size={14} className="task-event-icon" />
            )}
            {task.title}
          </span>
          <TaskRowMeta
            task={task}
            timezone={timezone}
            overdue={overdue}
            showTime={showTime}
            showNotes={showNotes}
          />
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
            onClick={(e) => openEdit(e.currentTarget)}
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
