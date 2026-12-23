"use client";
import {
  memo,
  useState,
  useEffect,
  useMemo,
  useRef,
  lazy,
  Suspense,
} from "react";
import {
  CalendarDays,
  Plus,
  Search,
  Settings,
  X,
  SlidersHorizontal,
} from "lucide-react";
import { haptic } from "@/lib/haptics";
import type { Task } from "@/lib/types";
import {
  HORIZONS,
  type Horizon,
  type UpcomingGroup,
} from "@/lib/workspace-helpers";
import { TaskRow } from "../product/task-row";
import { SwipeableTaskRow } from "../ui/swipeable-task-row";
import { Empty } from "../product/primitives";
import type { TagColorStyle } from "./view-types";

const UpcomingCalendar = lazy(() =>
  import("../product/upcoming-calendar").then((m) => ({
    default: m.UpcomingCalendar,
  })),
);

export const UpcomingView = memo(function UpcomingView({
  recovery,
  tasks,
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
  onOpenSearch,
  onOpenSettings,
  onNewTask,
  onSelectHorizon,
  onSetCalendarDate,
  onSetTag,
  onCycleSort,
  onToggleTask,
  onSnoozeTask,
  onEditTask,
  onLoadArchive,
}: {
  recovery: boolean;
  tasks: Task[];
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
  onLoadArchive?: () => Promise<void>;
}) {
  const [upCalOpen, setUpCalOpen] = useState(false);
  const [upTagMenuOpen, setUpTagMenuOpen] = useState(false);
  const upTagPopWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!upTagMenuOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (
        upTagPopWrapRef.current &&
        !upTagPopWrapRef.current.contains(e.target as Node)
      ) {
        setUpTagMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setUpTagMenuOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [upTagMenuOpen]);

  const calendarTasks = useMemo(
    () => (tag ? tasks.filter((task) => task.tag === tag) : tasks),
    [tasks, tag],
  );

  return (
    <section id="upcomingView" key="upcoming" className="view-enter">
      <div className="up-shell up-shell--locked">
        <div className="up-scroll-list">
          <div className="up-fixed-top">
          {recovery && (
            <p className="form-error" role="status" style={{ marginBottom: "14px" }}>
              Chat history is temporarily hidden. Your saved data is intact.
            </p>
          )}
          <header className="up-top-bar">
            <div className="up-title-group">
              <h1 className="up-page-title">Upcoming horizon</h1>
              <span
                className="up-count-badge"
                aria-label="Remaining upcoming items"
              >
                {upcomingVisibleTasks.length}
              </span>
            </div>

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

          <div className="up-segmented" role="tablist" aria-label="Time horizon">
            <span
              className="up-seg-thumb"
              aria-hidden="true"
              style={{
                width: `calc((100% - 6px) / ${HORIZONS.length})`,
                transform: `translate3d(${HORIZONS.indexOf(horizon) * 100}%, 0, 0)`,
              }}
            />
            {(
              [
                ["all", "All upcoming"],
                ["7days", "Next 7 days"],
                ["unscheduled", "Unscheduled"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                type="button"
                className="up-seg-btn"
                aria-selected={horizon === id}
                onClick={() => {
                  onSelectHorizon(id);
                  if (id === "unscheduled") {
                    setUpCalOpen(false);
                    onSetCalendarDate("");
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="up-utility-row">
            <div className="up-utility-left">
              {horizon !== "unscheduled" && (
                <div className="up-split-pill">
                  <button
                    type="button"
                    className={`up-util-btn up-util-icon-btn ${calendarDate ? "is-active-blue" : ""} ${upCalOpen ? "is-open" : ""}`}
                    aria-label="Toggle calendar"
                    title={
                      calendarDate
                        ? new Date(`${calendarDate}T12:00:00Z`).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            timeZone: "UTC",
                          })
                        : new Intl.DateTimeFormat("en-US", {
                            timeZone: tz,
                            month: "short",
                            year: "numeric",
                          }).format(now)
                    }
                    aria-expanded={upCalOpen}
                    onClick={() => {
                      setUpCalOpen((v) => !v);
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

              {tags.length > 0 && (
                <div className="up-tag-pop-wrap" ref={upTagPopWrapRef}>
                  <div className="up-split-pill">
                    <button
                      type="button"
                      className={`up-util-btn ${tag ? "is-tagged" : ""} ${upTagMenuOpen ? "is-open" : ""}`}
                      aria-expanded={upTagMenuOpen}
                      aria-label="Filter by tag"
                      style={
                        tag
                          ? {
                              backgroundColor: tagColorMap.get(tag)?.["--tag-bg"],
                              color: tagColorMap.get(tag)?.["--tag-color"],
                              borderColor: tagColorMap.get(tag)?.["--tag-border"],
                            }
                          : undefined
                      }
                      onClick={() => {
                        setUpTagMenuOpen((v) => !v);
                      }}
                    >
                      {tag ? (
                        <>
                          <span
                            className="up-tag-dot"
                            style={{
                              background:
                                tagColorMap.get(tag)?.["--tag-color"] || "#0d9488",
                            }}
                          />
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
                        style={{
                          backgroundColor: tagColorMap.get(tag)?.["--tag-bg"],
                          color: tagColorMap.get(tag)?.["--tag-color"],
                          borderColor: tagColorMap.get(tag)?.["--tag-border"],
                        }}
                        onClick={() => onSetTag("")}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>

                  {upTagMenuOpen && (
                    <div
                      className="up-tag-popover"
                      role="dialog"
                      aria-label="Filter by tag"
                    >
                      <div className="up-tag-pop-head">
                        <span>Tags ({tags.length})</span>
                        {tag && (
                          <button
                            type="button"
                            className="up-clear-link"
                            onClick={() => {
                              onSetTag("");
                              setUpTagMenuOpen(false);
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
                              style={
                                active
                                  ? {
                                      backgroundColor: colors?.["--tag-bg"],
                                      color: colors?.["--tag-color"],
                                      borderColor: colors?.["--tag-border"],
                                    }
                                  : undefined
                              }
                              onClick={() => {
                                onSetTag(active ? "" : t);
                                setUpTagMenuOpen(false);
                              }}
                            >
                              <span
                                className="up-tag-dot"
                                style={{
                                  background:
                                    colors?.["--tag-color"] || "#0d9488",
                                }}
                              />
                              <span>{t}</span>
                              {count > 0 && (
                                <span className="up-tag-pop-count">{count}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className="up-util-btn"
              aria-label="Switch sort order"
              onClick={onCycleSort}
            >
              <SlidersHorizontal size={13} />
              <span>
                {sort === "due"
                  ? "By date"
                  : sort === "priority"
                    ? "By priority"
                    : "Newest"}
              </span>
            </button>
          </div>
        </div>

          <div className="up-scroll-content">
          {upCalOpen && horizon !== "unscheduled" && (
            <div className="up-calendar-card" style={{ marginBottom: "14px" }}>
              <Suspense fallback={null}>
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
              </Suspense>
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
                    <div
                      style={{
                        display: "flex",
                        alignItems: "baseline",
                        gap: "8px",
                      }}
                    >
                      <h2 className="up-day-heading">{group.label}</h2>
                      {group.relative && (
                        <span
                          style={{
                            fontSize: "12px",
                            fontWeight: 500,
                            color: "#94948e",
                          }}
                        >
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
                </section>
              ))
            ) : (
              <Empty
                icon={<CalendarDays size={24} />}
                heading={
                  tag
                    ? "No matching tasks"
                    : calendarDate
                      ? "No tasks on this date"
                      : "No upcoming tasks"
                }
                action={
                  tag ? (
                    <button
                      type="button"
                      className="empty-action-btn"
                      onClick={() => onSetTag("")}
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
                  : "Pick another date or capture a new task right here."}
              </Empty>
            )}
          </div>
          </div>
        </div>
      </div>
    </section>
  );
});
