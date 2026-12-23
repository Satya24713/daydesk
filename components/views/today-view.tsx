"use client";
import { memo } from "react";
import {
  Sun,
  Moon,
  CalendarDays,
  Plus,
  Search,
  Settings,
  Sparkles,
  ChevronRight,
  X,
} from "lucide-react";
import { haptic } from "@/lib/haptics";
import type { Task } from "@/lib/types";
import type { Metric } from "@/lib/tracking";
import type { TodayGroup } from "@/lib/workspace-helpers";
import { TaskRow } from "../product/task-row";
import { SwipeableTaskRow } from "../ui/swipeable-task-row";
import { QuickHabitsStrip } from "../product/quick-habits-strip";
import { AnimatedNumber } from "../product/animated-number";
import { Empty } from "../product/primitives";
import type { TagColorStyle } from "./view-types";

export const TodayView = memo(function TodayView({
  now,
  tz,
  pending,
  completed,
  todayTasksCount,
  overdueCount,
  progress,
  pinnedMetrics,
  ritualMode,
  ritualDismissed,
  triagingOverdue,
  tag,
  tags,
  tagColorMap,
  catPickerOpen,
  sort,
  activeTodayTasks,
  completedTodayTasks,
  todayGroups,
  busyIds,
  onOpenSearch,
  onOpenSettings,
  onNewTask,
  onLogMetric,
  onTriggerRitual,
  onDismissRitual,
  onTriageOverdue,
  onOpenCatPicker,
  onClearTag,
  onCycleSort,
  onToggleTask,
  onSnoozeTask,
  onEditTask,
}: {
  now: Date;
  tz: string;
  pending: number;
  completed: number;
  todayTasksCount: number;
  overdueCount: number;
  progress: number;
  pinnedMetrics: Metric[];
  ritualMode: "morning" | "evening";
  ritualDismissed: boolean;
  triagingOverdue: boolean;
  tag: string;
  tags: string[];
  tagColorMap: Map<string, TagColorStyle>;
  catPickerOpen: boolean;
  sort: string;
  activeTodayTasks: Task[];
  completedTodayTasks: Task[];
  todayGroups: TodayGroup[];
  busyIds: Set<string>;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onNewTask: () => void;
  onLogMetric: (m: Metric) => void;
  onTriggerRitual: () => void;
  onDismissRitual: () => void;
  onTriageOverdue: () => void;
  onOpenCatPicker: () => void;
  onClearTag: () => void;
  onCycleSort: () => void;
  onToggleTask: (task: Task) => void;
  onSnoozeTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
}) {
  return (
    <section className="today-scroll-list" aria-label="Tasks">
      <header className="top-header today-sticky-header">
        <h1 className="date-title">
          <span className="weekday">
            {new Intl.DateTimeFormat("en-GB", {
              timeZone: tz,
              weekday: "long",
            }).format(now)}
          </span>
          <span className="day-month">
            {new Intl.DateTimeFormat("en-GB", {
              timeZone: tz,
              day: "numeric",
              month: "short",
            }).format(now)}
          </span>
        </h1>
        <div className="top-header-actions">
          <button
            type="button"
            className="top-mobile-btn"
            aria-label="Search tasks"
            onClick={() => {
              haptic("light");
              onOpenSearch();
            }}
          >
            <Search size={17} />
          </button>
          <button
            type="button"
            className="top-mobile-btn"
            aria-label="Settings"
            onClick={() => {
              haptic("light");
              onOpenSettings();
            }}
          >
            <Settings size={17} />
          </button>
          <button
            type="button"
            className="new-task-btn"
            aria-label="Add task"
            onClick={() => {
              haptic("light");
              onNewTask();
            }}
          >
            <Plus size={18} strokeWidth={2.3} />
          </button>
        </div>
      </header>

      <div className="today-scroll-intro">
        <section
          className="summary-card"
          aria-label="Today's momentum and quick habits"
        >
          {todayTasksCount === 0 && overdueCount === 0 ? (
            <div className="momentum-compact">
              <span className="momentum-label">Today’s momentum</span>
              <span className="momentum-meta tabular">All clear · 0 open</span>
            </div>
          ) : (
            <div className="momentum-block">
              <div className="momentum-top">
                <span className="momentum-label">Today’s momentum</span>
                <span className="momentum-meta tabular">
                  {pending} left · {overdueCount} overdue
                </span>
              </div>
              <div className="momentum-stat-row">
                <span className="momentum-pct tabular">
                  <AnimatedNumber value={progress} decimals={0} />%
                </span>
                <span className="momentum-frac tabular">
                  (<AnimatedNumber value={completed} decimals={0} />/
                  {todayTasksCount})
                </span>
              </div>
              <div
                className="progress-track"
                role="progressbar"
                aria-label="Today’s task progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
              >
                <div
                  className={`progress-fill ${progress === 100 && todayTasksCount > 0 ? "complete" : ""}`}
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          <QuickHabitsStrip metrics={pinnedMetrics} onLog={onLogMetric} />

          {!ritualDismissed && (
            <div className="ritual-pill-row">
              <button
                type="button"
                className="ritual-pill-main"
                onClick={onTriggerRitual}
              >
                <span className="ritual-pill-icon" aria-hidden="true">
                  {ritualMode === "morning" ? (
                    <Sun size={14} strokeWidth={2.2} />
                  ) : (
                    <Moon size={14} strokeWidth={2.2} />
                  )}
                </span>
                <span className="ritual-pill-copy">
                  <strong>
                    {ritualMode === "morning"
                      ? "Morning brief"
                      : "Evening wind-down"}
                  </strong>
                  <span className="ritual-pill-sep" aria-hidden="true">
                    ·
                  </span>
                  <span className="ritual-pill-sub tabular">
                    {ritualMode === "morning"
                      ? `${pending + overdueCount} open · Plan today`
                      : "Wrap up & roll over"}
                  </span>
                </span>
                <Sparkles
                  size={13}
                  strokeWidth={2.2}
                  className="ritual-pill-sparkle"
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                className="ritual-pill-dismiss"
                aria-label={`Dismiss ${ritualMode === "morning" ? "morning brief" : "evening wind-down"} for today`}
                onClick={onDismissRitual}
              >
                <X size={13} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          )}
        </section>

        {overdueCount > 0 && (
          <div className="mt-2.5 flex items-center">
            <button
              type="button"
              disabled={triagingOverdue}
              onClick={onTriageOverdue}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#fef3c7]/75 border border-[#f59e0b]/25 px-3 py-1.5 text-[12px] font-medium text-[#92400e] hover:bg-[#fef3c7] active:scale-[0.98] transition-all disabled:opacity-60 cursor-pointer"
            >
              <CalendarDays size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>
                {triagingOverdue
                  ? "Moving…"
                  : `Move ${overdueCount} overdue to Today`}
              </span>
            </button>
          </div>
        )}
      </div>

      <div className="list-toolbar today-sticky-toolbar">
          <div className={`filter-control-group ${tag ? "is-filtered" : ""}`}>
            <button
              type="button"
              className="filter-trigger-btn"
              aria-haspopup="dialog"
              aria-expanded={catPickerOpen}
              onClick={() => {
                haptic("light");
                onOpenCatPicker();
              }}
            >
              {tag ? (
                <>
                  <span
                    className="cat-dot"
                    style={{
                      background:
                        tagColorMap.get(tag)?.["--tag-color"] || "#22c55e",
                    }}
                  />
                  <strong>{tag}</strong>
                </>
              ) : (
                <>
                  <span className="muted-label">Category:</span>
                  <strong>All</strong>
                </>
              )}
              <ChevronRight size={13} style={{ transform: "rotate(90deg)" }} />
            </button>
            {tag && (
              <button
                type="button"
                className="filter-clear-btn"
                aria-label="Clear category filter"
                onClick={onClearTag}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="today-toolbar-right">
            <button
              type="button"
              className="sort-btn"
              aria-label="Change task order"
              onClick={() => {
                haptic("light");
                onCycleSort();
              }}
            >
              <span>Order:</span>
              <strong>
                {sort === "due"
                  ? "Time"
                  : sort === "priority"
                    ? "Priority"
                    : "Newest"}
              </strong>
            </button>
          </div>
        </div>

      <div className="today-tasks-body">
        <div id="task-panel" role="region" aria-label="Tasks">
          {activeTodayTasks.length ? (
            <div className="task-time-groups">
              {todayGroups.map((group) => (
                <div className="task-time-group" key={group.key}>
                  {group.label && (
                    <div
                      className={`task-time-heading ${group.overdue ? "is-overdue" : ""}`}
                    >
                      {group.label}
                    </div>
                  )}
                  <div className="task-surface">
                    {group.items.map((task) => (
                      <SwipeableTaskRow
                        key={task.id}
                        done={!!task.done}
                        disabled={busyIds.has(task.id)}
                        onSwipeComplete={() => onToggleTask(task)}
                        onSwipeSnooze={() => onSnoozeTask(task)}
                      >
                        <TaskRow
                          task={task}
                          tags={tags}
                          timezone={tz}
                          busy={busyIds.has(task.id)}
                          hideTime={sort === "due"}
                          onToggle={() => onToggleTask(task)}
                          onEdit={() => onEditTask(task)}
                        />
                      </SwipeableTaskRow>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="task-surface">
              <Empty
                icon={<Sun size={25} strokeWidth={1.4} />}
                heading={tag ? "No matching tasks" : "All clear for today"}
                action={
                  tag ? (
                    <button
                      type="button"
                      className="empty-action-btn"
                      onClick={onClearTag}
                    >
                      Clear filter
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="empty-action-btn"
                      onClick={() => {
                        haptic("light");
                        onNewTask();
                      }}
                    >
                      <Plus size={16} strokeWidth={2.4} />
                      <span>Add task</span>
                    </button>
                  )
                }
              >
                {tag
                  ? "Try another search or clear your filter."
                  : "Capture what needs doing today."}
              </Empty>
            </div>
          )}
        </div>

        {completedTodayTasks.length > 0 && (
          <div className="completed-group">
            <div className="completed-toggle">
              <span>Completed today ({completedTodayTasks.length})</span>
            </div>
            <div className="completed-surface">
              {completedTodayTasks.map((task) => (
                <SwipeableTaskRow
                  key={task.id}
                  done={!!task.done}
                  disabled={busyIds.has(task.id)}
                  onSwipeComplete={() => onToggleTask(task)}
                  onSwipeSnooze={() => onSnoozeTask(task)}
                >
                  <TaskRow
                    task={task}
                    tags={tags}
                    timezone={tz}
                    busy={busyIds.has(task.id)}
                    onToggle={() => onToggleTask(task)}
                    onEdit={() => onEditTask(task)}
                  />
                </SwipeableTaskRow>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
