"use client";
import {
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
} from "react";
import {
  CalendarDays,
  Plus,
  X,
  SlidersHorizontal,
} from "lucide-react";
import { haptic } from "@/lib/haptics";
import type { Reminder, Subtask, Task } from "@/lib/types";
import type { Metric } from "@/lib/tracking";
import { getLinkedTrackerId } from "@/lib/task-tracker-links";
import {
  HORIZONS,
  type Horizon,
  type UpcomingGroup,
} from "@/lib/workspace-helpers";
import { TaskRow } from "../product/task-row";
import { SwipeableTaskRow } from "../ui/swipeable-task-row";
import { Empty } from "../product/primitives";
import type { TagColorStyle } from "./view-types";

import { UpcomingCalendar } from "../product/upcoming-calendar";
import { RemindersPanel } from "../product/reminders-panel";

function UpcomingTagFilter({
  tag,
  tags,
  tagColorMap,
  pendingTagCounts,
  open,
  onToggleOpen,
  onSetTag,
  onClose,
}: {
  tag: string;
  tags: string[];
  tagColorMap: Map<string, TagColorStyle>;
  pendingTagCounts: Map<string, number>;
  open: boolean;
  onToggleOpen: () => void;
  onSetTag: (t: string) => void;
  onClose: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!tags.length) return null;
  const activeColors = tag ? tagColorMap.get(tag) : undefined;
  const activeTagVars = activeColors ? (activeColors as CSSProperties) : undefined;

  return (
    <div className="up-tag-pop-wrap" ref={wrapRef}>
      <div
        className={`up-split-pill ${tag ? "is-tagged" : ""}`}
        style={activeTagVars}
      >
        <button
          type="button"
          className={`up-util-btn ${tag ? "is-tagged" : ""} ${open ? "is-open" : ""}`}
          aria-expanded={open}
          aria-label="Filter by tag"
          onClick={onToggleOpen}
        >
          {tag ? (
            <>
              <span className="up-tag-dot" />
              <span>{tag}</span>
            </>
          ) : (
            <>
              <span className="up-tag-cluster" aria-hidden="true">
                <span style={{ background: "#2E7D32" }} />
                <span style={{ background: "#B5382B" }} />
                <span style={{ background: "#2055A8" }} />
              </span>
              <span>Tags</span>
            </>
          )}
        </button>
        {tag && (
          <button
            type="button"
            className="up-util-clear"
            aria-label={`Clear ${tag} filter`}
            onClick={() => onSetTag("")}
          >
            <X size={12} />
          </button>
        )}
      </div>

      {open && (
        <div className="up-tag-popover" role="dialog" aria-label="Filter by tag">
          <div className="up-tag-pop-head">
            <span>Tags ({tags.length})</span>
            {tag && (
              <button
                type="button"
                className="up-clear-link"
                onClick={() => {
                  onSetTag("");
                  onClose();
                }}
              >
                Clear filter
              </button>
            )}
          </div>
          <div className="up-tag-pop-list">
            {tags.map((t) => {
              const colors = tagColorMap.get(t);
              const active = tag === t;
              const count = pendingTagCounts.get(t) || 0;
              return (
                <button
                  key={t}
                  type="button"
                  className={`up-tag-pop-chip ${active ? "is-active" : ""}`}
                  aria-pressed={active}
                  style={colors ? (colors as CSSProperties) : undefined}
                  onClick={() => {
                    onSetTag(active ? "" : t);
                    onClose();
                  }}
                >
                  <span
                    className="up-tag-dot"
                    style={{ background: colors?.["--tag-color"] || "#0d9488" }}
                  />
                  <span>{t}</span>
                  {count > 0 && <span className="up-tag-pop-count">{count}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

const HORIZON_TABS = [
  ["all", "All upcoming"],
  ["7days", "Next 7 days"],
  ["unscheduled", "Unscheduled"],
  ["reminders", "Reminders"],
] as const;

export const UpcomingView = memo(function UpcomingView({
  recovery,
  tasks,
  reminders = [],
  metrics = [],
  upcomingVisibleTasks,
  upcomingGroups,
  horizon,
  horizonDir,
  calendarDate,
  tag,
  tags,
  tagColorMap,
  pendingTagCounts,
  sort,
  tz,
  today,
  now,
  busyIds,
  onNewTask,
  onSelectHorizon,
  onSetCalendarDate,
  onSetTag,
  onCycleSort,
  onToggleTask,
  onSnoozeTask,
  onEditTask,
  onUpdateSubtasks,
  onLoadArchive,
  onRefreshWorkspace,
}: {
  recovery: boolean;
  tasks: Task[];
  reminders?: Reminder[];
  metrics?: Metric[];
  upcomingVisibleTasks: Task[];
  upcomingGroups: UpcomingGroup[];
  horizon: Horizon;
  horizonDir: "left" | "right";
  calendarDate: string;
  tag: string;
  tags: string[];
  tagColorMap: Map<string, TagColorStyle>;
  pendingTagCounts: Map<string, number>;
  sort: string;
  tz: string;
  today: string;
  now: Date;
  busyIds: Set<string>;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onNewTask: () => void;
  onSelectHorizon: (id: Horizon) => void;
  onSetCalendarDate: (d: string) => void;
  onSetTag: (t: string) => void;
  onCycleSort: () => void;
  onToggleTask: (task: Task) => void;
  onSnoozeTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
  onUpdateSubtasks?: (task: Task, subtasks: Subtask[]) => void;
  onLoadArchive?: () => Promise<void>;
  onRefreshWorkspace?: () => Promise<void>;
}) {
  const metricTitleById = useMemo(
    () => new Map(metrics.map((m) => [m.id, m.title])),
    [metrics],
  );
  const [upCalOpen, setUpCalOpen] = useState(false);
  const [upTagMenuOpen, setUpTagMenuOpen] = useState(false);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const scrollListRef = useRef<HTMLDivElement | null>(null);
  const segListRef = useRef<HTMLDivElement | null>(null);
  const segBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumbBox, setThumbBox] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    const syncThumb = () => {
      const btn = segBtnRefs.current[horizon];
      const container = segListRef.current;
      if (!btn || !container) return;
      setThumbBox({ left: btn.offsetLeft, width: btn.offsetWidth });
    };
    syncThumb();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncThumb) : null;
    if (segListRef.current && ro) ro.observe(segListRef.current);
    window.addEventListener("resize", syncThumb);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", syncThumb);
    };
  }, [horizon]);

  const calendarTasks = useMemo(
    () => (tag ? tasks.filter((task) => task.tag === tag) : tasks),
    [tasks, tag],
  );
  const sortLabel = sort === "due" ? "Date" : sort === "priority" ? "Priority" : "Newest";
  const calendarTitle = calendarDate
    ? new Date(`${calendarDate}T12:00:00Z`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      })
    : new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", year: "numeric" }).format(now);
  const isPastCalendarDate = Boolean(calendarDate && calendarDate < today);
  const emptyHeading = tag
    ? "No matching tasks"
    : calendarDate
      ? "No tasks on this date"
      : "No upcoming tasks";

  return (
    <section id="upcomingView" key="upcoming" className="view-enter">
      <div className="up-shell up-shell--locked">
        <div className="up-scroll-list" ref={scrollListRef}>
          <div className="up-fixed-top">
            {recovery && (
              <p className="form-error" role="status" style={{ marginBottom: "14px" }}>
                Chat history is temporarily hidden. Your saved data is intact.
              </p>
            )}
            <header className="up-top-bar">
              <div className="up-title-group">
                <h1 className="up-page-title">Upcoming</h1>
                <span className="up-count-badge" aria-label="Remaining upcoming items">
                  {horizon === "reminders" ? reminders.length : upcomingVisibleTasks.length}
                </span>
              </div>
              <button
                type="button"
                className="up-new-btn"
                onClick={() => {
                  haptic("light");
                  onNewTask();
                }}
              >
                <Plus size={15} strokeWidth={2.25} aria-hidden="true" />
                <span>New task</span>
              </button>
            </header>

            <div className="up-controls-card">
              <div ref={segListRef} className="up-segmented" role="tablist" aria-label="Time horizon">
                <span
                  className="up-seg-thumb"
                  aria-hidden="true"
                  style={
                    thumbBox
                      ? {
                          left: 0,
                          width: `${thumbBox.width}px`,
                          transform: `translate3d(${thumbBox.left}px, 0, 0)`,
                        }
                      : {
                          width: `calc((100% - 6px) / ${HORIZONS.length})`,
                          transform: `translate3d(${HORIZONS.indexOf(horizon) * 100}%, 0, 0)`,
                        }
                  }
                />
                {HORIZON_TABS.map(([id, label]) => (
                  <button
                    key={id}
                    ref={(el) => {
                      segBtnRefs.current[id] = el;
                    }}
                    role="tab"
                    type="button"
                    className="up-seg-btn"
                    aria-selected={horizon === id}
                    onClick={() => {
                      onSelectHorizon(id);
                      if (id === "unscheduled" || id === "reminders") {
                        setUpCalOpen(false);
                        onSetCalendarDate("");
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {horizon !== "reminders" && (
                <div className="up-utility-row">
                  <div className="up-utility-left">
                    {horizon !== "unscheduled" && (
                      <div className="up-split-pill">
                        <button
                          type="button"
                          className={`up-util-btn up-util-icon-btn ${calendarDate ? "is-active-blue" : ""} ${upCalOpen ? "is-open" : ""}`}
                          aria-label="Toggle calendar"
                          title={calendarTitle}
                          aria-expanded={upCalOpen}
                          onClick={() => {
                            const scrollEl = scrollListRef.current;
                            const isScrolledDown = Boolean(scrollEl && scrollEl.scrollTop > 24);
                            if (upCalOpen && isScrolledDown) {
                              scrollEl?.scrollTo({ top: 0, behavior: "smooth" });
                            } else {
                              const nextOpen = !upCalOpen;
                              setUpCalOpen(nextOpen);
                              if (nextOpen) {
                                scrollEl?.scrollTo({ top: 0, behavior: "smooth" });
                              }
                            }
                            setUpTagMenuOpen(false);
                          }}
                        >
                          <CalendarDays size={15} />
                        </button>
                        {calendarDate && (
                          <button
                            type="button"
                            className="up-util-clear is-active-blue"
                            aria-label="Clear selected date"
                            onClick={() => onSetCalendarDate("")}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    )}

                    <UpcomingTagFilter
                      tag={tag}
                      tags={tags}
                      tagColorMap={tagColorMap}
                      pendingTagCounts={pendingTagCounts}
                      open={upTagMenuOpen}
                      onToggleOpen={() => setUpTagMenuOpen((v) => !v)}
                      onSetTag={onSetTag}
                      onClose={() => setUpTagMenuOpen(false)}
                    />
                  </div>

                  <button
                    type="button"
                    className="up-util-btn"
                    aria-label="Switch sort order"
                    onClick={onCycleSort}
                  >
                    <SlidersHorizontal size={13} />
                    <span style={{ color: "var(--text-muted)", fontWeight: 500 }}>Order:</span>
                    <strong>{sortLabel}</strong>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="up-scroll-content">
            {horizon === "reminders" ? (
              <div
                key="reminders"
                className={`up-agenda-stream up-stream-enter-${horizonDir}`}
                aria-live="polite"
              >
                <RemindersPanel
                  reminders={reminders}
                  tz={tz}
                  onChange={onRefreshWorkspace || (async () => {})}
                />
              </div>
            ) : (
            <>
            {upCalOpen && horizon !== "unscheduled" && (
              <div className="up-calendar-card" style={{ marginBottom: "14px" }}>
                <UpcomingCalendar
                  tasks={calendarTasks}
                  timezone={tz}
                  today={today}
                  selected={calendarDate}
                  onSelect={(d) => {
                    onSetCalendarDate(d);
                    setUpTagMenuOpen(false);
                  }}
                  onLoadArchive={onLoadArchive}
                />
              </div>
            )}

            <div
              key={horizon}
              className={`up-agenda-stream up-stream-enter-${horizonDir}`}
              aria-live="polite"
            >
              {upcomingVisibleTasks.length ? (
                upcomingGroups.map((group) => (
                  <section className="up-day-section" key={group.label}>
                    <div className="up-day-header">
                      <div style={{ display: "flex", alignItems: "baseline", gap: "8px" }}>
                        <h2 className="up-day-heading">{group.label}</h2>
                        {group.relative && (
                          <span style={{ fontSize: "12px", fontWeight: 500, color: "var(--text-muted)" }}>
                            · {group.relative}
                          </span>
                        )}
                      </div>
                      <span className="up-day-count">{group.items.length}</span>
                    </div>
                    <div className="up-day-list">
                      {group.items.map((task) => (
                        <SwipeableTaskRow
                          key={task.id}
                          done={!!task.done}
                          disabled={busyIds.has(task.id)}
                          expanded={expandedTaskId === task.id}
                          onSwipeComplete={() => onToggleTask(task)}
                          onSwipeSnooze={() => onSnoozeTask(task)}
                        >
                          <TaskRow
                            task={task}
                            tags={tags}
                            timezone={tz}
                            busy={busyIds.has(task.id)}
                            linkedTrackerTitle={metricTitleById.get(getLinkedTrackerId(task.id))}
                            expanded={expandedTaskId === task.id}
                            onToggleExpand={() => setExpandedTaskId((prev) => (prev === task.id ? null : task.id))}
                            onToggle={() => onToggleTask(task)}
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
                  </section>
                ))
              ) : (
                <Empty
                  icon={<CalendarDays size={24} />}
                  heading={emptyHeading}
                  action={
                    tag ? (
                      <button
                        type="button"
                        className="empty-action-btn"
                        onClick={() => onSetTag("")}
                      >
                        Clear filter
                      </button>
                    ) : isPastCalendarDate ? undefined : (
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
                    : isPastCalendarDate
                      ? "Pick today or a future date to add a task."
                      : "Pick another date or capture a new task right here."}
                </Empty>
              )}
            </div>
            </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});
