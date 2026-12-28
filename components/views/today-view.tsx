"use client";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Sun,
  Moon,
  CalendarDays,
  Plus,
  Sparkles,
  ChevronRight,
  X,
} from "lucide-react";
import { haptic } from "@/lib/haptics";
import { prefersReducedMotion } from "@/lib/motion";
import type { Subtask, Task } from "@/lib/types";
import { getLinkedTrackerId } from "@/lib/task-tracker-links";
import type { Metric } from "@/lib/tracking";
import type { TodayGroup } from "@/lib/workspace-helpers";
import { TaskRow } from "../product/task-row";
import { SwipeableTaskRow } from "../ui/swipeable-task-row";
import { QuickHabitsStrip } from "../product/quick-habits-strip";
import { AnimatedNumber } from "../product/animated-number";
import { Empty } from "../product/primitives";
import { TopHeaderActions } from "./top-header-actions";
import type { TagColorStyle } from "./view-types";

function TodaySummaryCard({
  pending,
  completed,
  todayTasksCount,
  overdueCount,
  progress,
  pinnedMetrics,
  ritualMode,
  ritualDismissed,
  onLogMetric,
  onTriggerRitual,
  onDismissRitual,
}: {
  pending: number;
  completed: number;
  todayTasksCount: number;
  overdueCount: number;
  progress: number;
  pinnedMetrics: Metric[];
  ritualMode: "morning" | "evening";
  ritualDismissed: boolean;
  onLogMetric: (m: Metric) => void;
  onTriggerRitual: () => void;
  onDismissRitual: () => void;
}) {
  const isMorning = ritualMode === "morning";
  return (
    <section className="summary-card" aria-label="Today's momentum and quick habits">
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
              (<AnimatedNumber value={completed} decimals={0} />/{todayTasksCount})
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
          <button type="button" className="ritual-pill-main" onClick={onTriggerRitual}>
            <span className="ritual-pill-icon" aria-hidden="true">
              {isMorning ? <Sun size={14} strokeWidth={2.2} /> : <Moon size={14} strokeWidth={2.2} />}
            </span>
            <span className="ritual-pill-copy">
              <strong>{isMorning ? "Morning brief" : "Evening wind-down"}</strong>
              <span className="ritual-pill-sep" aria-hidden="true">·</span>
              <span className="ritual-pill-sub tabular">
                {isMorning ? `${pending + overdueCount} open · Plan today` : "Wrap up & roll over"}
              </span>
            </span>
            <Sparkles size={13} strokeWidth={2.2} className="ritual-pill-sparkle" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ritual-pill-dismiss"
            aria-label={`Dismiss ${isMorning ? "morning brief" : "evening wind-down"} for today`}
            onClick={onDismissRitual}
          >
            <X size={13} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}

function TodayToolbar({
  tag,
  tagColorMap,
  catPickerOpen,
  sort,
  onOpenCatPicker,
  onClearTag,
  onCycleSort,
}: {
  tag: string;
  tagColorMap: Map<string, TagColorStyle>;
  catPickerOpen: boolean;
  sort: string;
  onOpenCatPicker: () => void;
  onClearTag: () => void;
  onCycleSort: () => void;
}) {
  const sortLabel = sort === "due" ? "Time" : sort === "priority" ? "Priority" : "Newest";
  return (
    <div className="list-toolbar today-sticky-toolbar">
      <div
        className={`filter-control-group ${tag ? "is-filtered" : ""}`}
        style={tag ? (tagColorMap.get(tag) as CSSProperties) : undefined}
      >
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
              <span className="cat-dot" />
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
          <strong>{sortLabel}</strong>
        </button>
      </div>
    </div>
  );
}

export const TodayView = memo(function TodayView({
  now,
  tz,
  pending,
  completed,
  todayTasksCount,
  overdueCount,
  progress,
  pinnedMetrics,
  metrics = [],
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
  onUpdateSubtasks,
}: {
  now: Date;
  tz: string;
  pending: number;
  completed: number;
  todayTasksCount: number;
  overdueCount: number;
  progress: number;
  pinnedMetrics: Metric[];
  metrics?: Metric[];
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
  onUpdateSubtasks?: (task: Task, subtasks: Subtask[]) => void;
}) {
  const metricTitleById = useMemo(
    () => new Map(metrics.map((m) => [m.id, m.title])),
    [metrics],
  );
  const [enteringMap, setEnteringMap] = useState<
    Record<string, "completed" | "active">
  >({});
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const clearTimersRef = useRef<Map<string, number>>(new Map());

  const toggleGroupCollapsed = useCallback((groupKey: string) => {
    haptic("light");
    setCollapsedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  }, []);
  const handleToggleExpandTask = useCallback((taskId: string) => {
    setExpandedTaskId((prev) => (prev === taskId ? null : taskId));
  }, []);
  const completedCollapsed = !!collapsedGroups["completed"];

  useEffect(() => {
    const timers = clearTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const handleToggleWithFade = useCallback(
    (task: Task) => {
      const existing = clearTimersRef.current.get(task.id);
      if (existing != null) {
        window.clearTimeout(existing);
        clearTimersRef.current.delete(task.id);
      }
      if (!prefersReducedMotion()) {
        const target: "completed" | "active" = task.done ? "active" : "completed";
        setEnteringMap((prev) => ({ ...prev, [task.id]: target }));
        const timer = window.setTimeout(() => {
          clearTimersRef.current.delete(task.id);
          setEnteringMap((prev) => {
            if (!(task.id in prev)) return prev;
            const next = { ...prev };
            delete next[task.id];
            return next;
          });
        }, 220);
        clearTimersRef.current.set(task.id, timer);
      }
      onToggleTask(task);
    },
    [onToggleTask],
  );

  return (
    <>
      <header className="top-header today-sticky-header">
        <h1 className="date-title">
          <span className="weekday">
            {new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long" }).format(now)}
          </span>
          <span className="day-month">
            {new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short" }).format(now)}
          </span>
        </h1>
        <TopHeaderActions
          onOpenSearch={onOpenSearch}
          onOpenSettings={onOpenSettings}
          onNewTask={onNewTask}
        />
      </header>
      <section className="today-scroll-list" aria-label="Tasks">
        <div className="today-scroll-intro">
        <TodaySummaryCard
          pending={pending}
          completed={completed}
          todayTasksCount={todayTasksCount}
          overdueCount={overdueCount}
          progress={progress}
          pinnedMetrics={pinnedMetrics}
          ritualMode={ritualMode}
          ritualDismissed={ritualDismissed}
          onLogMetric={onLogMetric}
          onTriggerRitual={onTriggerRitual}
          onDismissRitual={onDismissRitual}
        />

        {overdueCount > 0 && (
          <div className="mt-2.5 flex items-center">
            <button
              type="button"
              disabled={triagingOverdue}
              onClick={onTriageOverdue}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--med-soft)] border border-[var(--accent)]/25 px-3 py-1.5 text-[12px] font-medium text-[var(--accent-foreground)] hover:opacity-90 active:scale-[0.98] transition-all disabled:opacity-60 cursor-pointer"
            >
              <CalendarDays size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{triagingOverdue ? "Moving…" : `Move ${overdueCount} overdue to Today`}</span>
            </button>
          </div>
        )}
      </div>

      <TodayToolbar
        tag={tag}
        tagColorMap={tagColorMap}
        catPickerOpen={catPickerOpen}
        sort={sort}
        onOpenCatPicker={onOpenCatPicker}
        onClearTag={onClearTag}
        onCycleSort={onCycleSort}
      />

      <div className="today-tasks-body">
        <div id="task-panel" role="region" aria-label="Tasks">
          {activeTodayTasks.length ? (
            <div className="task-time-groups">
              {todayGroups.map((group) => {
                const collapseKey = `${sort}:${group.key}`;
                const isCollapsed = !!group.label && !!collapsedGroups[collapseKey];
                return (
                  <div className={`task-time-group ${isCollapsed ? "is-collapsed" : ""}`} key={group.key}>
                    {group.label && (
                      <button
                        type="button"
                        className={`task-time-heading task-time-heading-btn ${group.overdue ? "is-overdue" : ""} ${isCollapsed ? "is-collapsed" : ""}`}
                        aria-expanded={!isCollapsed}
                        onClick={() => toggleGroupCollapsed(collapseKey)}
                      >
                        <span className="task-time-heading-label">{group.label}</span>
                        <span className="task-time-heading-meta">
                          {isCollapsed && (
                            <span className="task-group-count tabular">{group.items.length}</span>
                          )}
                          <ChevronRight
                            size={14}
                            strokeWidth={2.2}
                            className="task-group-chevron"
                            aria-hidden="true"
                          />
                        </span>
                      </button>
                    )}
                    <div className={`task-group-collapse ${isCollapsed ? "is-collapsed" : ""}`}>
                      <div className="task-group-collapse-inner">
                        <div className="task-surface task-capsule-list">
                          {group.items.map((task) => (
                            <SwipeableTaskRow
                              key={task.id}
                              done={!!task.done}
                              disabled={busyIds.has(task.id)}
                              expanded={expandedTaskId === task.id}
                              onSwipeComplete={() => handleToggleWithFade(task)}
                              onSwipeSnooze={() => onSnoozeTask(task)}
                            >
                              <TaskRow
                                task={task}
                                tags={tags}
                                timezone={tz}
                                busy={busyIds.has(task.id)}
                                hideTime={sort === "due"}
                                hidePriority={sort === "priority"}
                                entering={enteringMap[task.id] === "active" ? "active" : null}
                                linkedTrackerTitle={metricTitleById.get(getLinkedTrackerId(task.id))}
                                expanded={expandedTaskId === task.id}
                                onToggleExpand={() => handleToggleExpandTask(task.id)}
                                onToggle={() => handleToggleWithFade(task)}
                                onEdit={() => onEditTask(task)}
                                onUpdateSubtasks={
                                  onUpdateSubtasks
                                    ? (next) => onUpdateSubtasks(task, next)
                                    : undefined
                                }
                              />
                            </SwipeableTaskRow>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="task-surface">
              <Empty
                icon={<Sun size={25} strokeWidth={1.4} />}
                heading={tag ? "No matching tasks" : "All clear for today"}
                action={
                  tag ? (
                    <button type="button" className="empty-action-btn" onClick={onClearTag}>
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
                {tag ? "Try another search or clear your filter." : "Capture what needs doing today."}
              </Empty>
            </div>
          )}
        </div>

        {completedTodayTasks.length > 0 && (
          <div className={`completed-group ${completedCollapsed ? "is-collapsed" : ""}`}>
            <button
              type="button"
              className={`completed-toggle task-time-heading-btn ${completedCollapsed ? "is-collapsed" : ""}`}
              aria-expanded={!completedCollapsed}
              onClick={() => toggleGroupCollapsed("completed")}
            >
              <span className="task-time-heading-label">Completed today ({completedTodayTasks.length})</span>
              <span className="task-time-heading-meta">
                <ChevronRight
                  size={14}
                  strokeWidth={2.2}
                  className="task-group-chevron"
                  aria-hidden="true"
                />
              </span>
            </button>
            <div className={`task-group-collapse ${completedCollapsed ? "is-collapsed" : ""}`}>
              <div className="task-group-collapse-inner">
                <div className="completed-surface">
                  {completedTodayTasks.map((task) => (
                    <SwipeableTaskRow
                      key={task.id}
                      done={!!task.done}
                      disabled={busyIds.has(task.id)}
                      expanded={expandedTaskId === task.id}
                      onSwipeComplete={() => handleToggleWithFade(task)}
                      onSwipeSnooze={() => onSnoozeTask(task)}
                    >
                      <TaskRow
                        task={task}
                        tags={tags}
                        timezone={tz}
                        busy={busyIds.has(task.id)}
                        entering={enteringMap[task.id] === "completed" ? "completed" : null}
                        linkedTrackerTitle={metricTitleById.get(getLinkedTrackerId(task.id))}
                        expanded={expandedTaskId === task.id}
                        onToggleExpand={() => handleToggleExpandTask(task.id)}
                        onToggle={() => handleToggleWithFade(task)}
                        onEdit={() => onEditTask(task)}
                        onUpdateSubtasks={
                          onUpdateSubtasks
                            ? (next) => onUpdateSubtasks(task, next)
                            : undefined
                        }
                      />
                    </SwipeableTaskRow>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
      </section>
    </>
  );
});
