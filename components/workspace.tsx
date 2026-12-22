"use client";
import {
  memo,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
  type FormEvent,
} from "react";
import {
  Sun,
  Moon,
  CalendarDays,
  ChartNoAxesCombined,
  BookOpen,
  Plus,
  Search,
  Settings,
  Sparkles,
  ArrowUpRight,
  ChevronRight,
  RefreshCw,
  X,
  SlidersHorizontal,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import {
  api,
  cancelActiveAssistant,
  streamAssistant,
  type AiModelOption,
} from "@/lib/client";
import { haptic, initGlobalHaptics } from "@/lib/haptics";
import { StreamChannel } from "@/lib/stream-channel";
import { createLatestRequest } from "@/lib/request-order";
import { dayKey, formatDue, fromZonedInput, safeTimeZone } from "@/lib/dates";
import { safeMessages } from "@/lib/assistant-contract";
import type { AppData, Task, Journal, Message } from "@/lib/types";
import { getLinkedTrackerId } from "@/lib/task-tracker-links";
import { TaskRow } from "./product/task-row";
import { SwipeableTaskRow } from "./ui/swipeable-task-row";
import "@/app/tracker.css";
import {
  JOURNAL_MOODS,
  JournalEntryBody,
  attachJournalMood,
  type JournalMood,
} from "./product/journal-mood";
import { Reminders } from "./product/reminders";
import {
  entryTimestamp,
  isMetricPinned,
  metricStats,
  normalizeMetricEntries,
  trackingRange,
  type Metric,
} from "@/lib/tracking";
import { QuickHabitsStrip } from "./product/quick-habits-strip";
import { buildRitualPrompt, getDailyRitualMode } from "@/lib/proactive-insights";
import { EntryEditor } from "./product/tracker-entry-editor";
import { AnimatedNumber } from "./product/animated-number";
import type { AttachedImage } from "./product/chat-drawer";
import { Empty, Reveal } from "./product/primitives";
import { MOTION_DURATION } from "@/lib/motion";
import {
  buildActionSnapshots,
  clearSnapshotStore,
  loadSnapshotStore,
  saveSnapshotStore,
  type AppliedActionSnapshot,
} from "@/lib/action-snapshots";
import {
  HORIZONS,
  MAX_ATTACHED_IMAGES,
  MAX_ATTACHED_MEMORIES,
  MODEL_STORAGE_KEY,
  computeOverdueTriageUpdates,
  computeSnoozeTarget,
  computeTagMeta,
  copyTextToClipboard,
  createBusyLock,
  createLoadedTracker,
  filterAndSortTasks,
  filterJournalEntries,
  filterUpcomingTasks,
  groupTodayTasks,
  groupUpcomingTasks,
  loadSavedModel,
  type Horizon,
  type TodayGroup,
  type UpcomingGroup,
  type View,
} from "@/lib/workspace-helpers";
import { useVoiceSession } from "@/lib/use-voice-session";
import { useNativeEvents } from "@/lib/use-native-events";

const EMPTY_TASKS: Task[] = [];
const EMPTY_METRICS: Metric[] = [];
const EMPTY_JOURNAL: Journal[] = [];

const TrackerPanel = lazy(() =>
  import("./product/tracker-panel").then((m) => ({ default: m.TrackerPanel })),
);
const ChatDrawer = lazy(() =>
  import("./product/chat-drawer").then((m) => ({ default: m.ChatDrawer })),
);
const SettingsSheet = lazy(() =>
  import("./product/settings-sheet").then((m) => ({ default: m.SettingsSheet })),
);
const SearchSheet = lazy(() =>
  import("./product/search-sheet").then((m) => ({ default: m.SearchSheet })),
);
const TaskEditor = lazy(() =>
  import("./product/task-editor").then((m) => ({ default: m.TaskEditor })),
);
const JournalEditor = lazy(() =>
  import("./product/journal-editor").then((m) => ({ default: m.JournalEditor })),
);
const UpcomingCalendar = lazy(() =>
  import("./product/upcoming-calendar").then((m) => ({
    default: m.UpcomingCalendar,
  })),
);
const VoiceOrbOverlay = lazy(() =>
  import("./ui/voice-orb-overlay").then((m) => ({
    default: m.VoiceOrbOverlay,
  })),
);
const AppTourSheet = lazy(() =>
  import("./product/app-tour-sheet").then((m) => ({
    default: m.AppTourSheet,
  })),
);

const nav = [
  { id: "today" as View, label: "Today", icon: Sun },
  { id: "upcoming" as View, label: "Upcoming", icon: CalendarDays },
  { id: "tracker" as View, label: "Tracker", icon: ChartNoAxesCombined },
  { id: "journal" as View, label: "Journal", icon: BookOpen },
];

type TagColorStyle = Record<string, string>;

const WorkspaceSidebar = memo(function WorkspaceSidebar({
  view,
  pending,
  metricsCount,
  tags,
  tag,
  tagColorMap,
  pendingTagCounts,
  aiOpen,
  aiBusy,
  profileName,
  memoriesCount,
  onOpenSearch,
  onChangeView,
  onSelectTag,
  onOpenAi,
  onOpenSettings,
}: {
  view: View;
  pending: number;
  metricsCount: number;
  tags: string[];
  tag: string;
  tagColorMap: Map<string, TagColorStyle>;
  pendingTagCounts: Map<string, number>;
  aiOpen: boolean;
  aiBusy: boolean;
  profileName: string;
  memoriesCount: number;
  onOpenSearch: () => void;
  onChangeView: (v: View) => void;
  onSelectTag: (t: string) => void;
  onOpenAi: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <button type="button" className="sb-search" onClick={onOpenSearch}>
        <Search size={15} />
        <span className="sb-search-text">Find or jump...</span>
        <kbd className="sb-kbd">Ctrl K</kbd>
      </button>

      <nav className="sb-section" aria-label="Workspace">
        <div className="sb-heading">
          <span>Workspace</span>
        </div>
        {nav.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`sb-item ${view === item.id ? "is-active" : ""}`}
            aria-current={view === item.id ? "page" : undefined}
            onClick={() => onChangeView(item.id)}
          >
            <item.icon size={16} />
            <span className="sb-item-label">{item.label}</span>
            {item.id === "today" && pending > 0 && (
              <span className="sb-badge">{pending}</span>
            )}
            {item.id === "tracker" && (
              <span className="sb-count">{metricsCount}</span>
            )}
          </button>
        ))}
      </nav>

      <nav className="sb-section" aria-label="Tags">
        <div className="sb-heading">
          <span>Tags</span>
          <span>#</span>
        </div>
        {tags.length ? (
          tags.map((t) => {
            const colors = tagColorMap.get(t);
            return (
              <button
                key={t}
                type="button"
                className={`sb-item ${tag === t ? "is-active" : ""}`}
                onClick={() => onSelectTag(t)}
              >
                <span
                  className="sb-dot"
                  style={{ background: colors?.["--tag-color"] || "#0d9488" }}
                  aria-hidden="true"
                />
                <span className="sb-item-label">{t}</span>
                <span className="sb-count">{pendingTagCounts.get(t) || 0}</span>
              </button>
            );
          })
        ) : (
          <p className="sb-empty-tags">Make your own as you go.</p>
        )}
      </nav>

      <div className="sb-footer">
        <button
          type="button"
          className="sb-ai-btn"
          data-ai-open={aiOpen ? "true" : undefined}
          data-ai-busy={aiBusy ? "true" : undefined}
          onClick={onOpenAi}
        >
          <Sparkles size={16} />
          <span>AI companion</span>
        </button>

        <button
          type="button"
          className="sb-profile-btn"
          aria-label="Open Workspace & Memories settings"
          onClick={onOpenSettings}
        >
          <span className="sb-avatar">
            {profileName ? profileName.slice(0, 1).toUpperCase() : "S"}
          </span>
          <span className="sb-profile-meta">
            <span className="sb-profile-name">
              {profileName || "Your workspace"}
            </span>
            <span className="sb-profile-sub">
              {memoriesCount} {memoriesCount === 1 ? "memory" : "memories"} ·
              Settings
            </span>
          </span>
          <Settings className="sb-gear" size={16} />
        </button>
      </div>
    </aside>
  );
});

const UpcomingView = memo(function UpcomingView({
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
  onSelectHorizon,
  onSetCalendarDate,
  onSetTag,
  onCycleSort,
  onToggleTask,
  onSnoozeTask,
  onEditTask,
  onSaved,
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
  onSelectHorizon: (id: Horizon) => void;
  onSetCalendarDate: (d: string) => void;
  onSetTag: (t: string) => void;
  onCycleSort: () => void;
  onToggleTask: (task: Task) => void;
  onSnoozeTask: (task: Task) => void;
  onEditTask: (task: Task) => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [upTitle, setUpTitle] = useState("");
  const [upDetailsOpen, setUpDetailsOpen] = useState(false);
  const [upKind, setUpKind] = useState<"task" | "event">("task");
  const [upTag, setUpTag] = useState("");
  const [upDate, setUpDate] = useState("");
  const [upTime, setUpTime] = useState("");
  const [upPriority, setUpPriority] = useState<Task["priority"]>("normal");
  const [upNotes, setUpNotes] = useState("");
  const [upBusy, setUpBusy] = useState(false);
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

  async function addUpcomingTask(e: FormEvent) {
    e.preventDefault();
    const title = upTitle.trim();
    if (!title || upBusy) return;
    setUpBusy(true);
    try {
      let dueAt: string | null = null;
      if (upDate) {
        const localStr = `${upDate}T${upTime || "09:00"}`;
        dueAt = fromZonedInput(localStr, tz);
      }
      await api("tasks", "POST", {
        title,
        notes: upNotes.trim(),
        tag: upTag.trim(),
        kind: upKind,
        priority: upPriority,
        due_at: dueAt,
      });
      setUpTitle("");
      setUpNotes("");
      setUpDetailsOpen(false);
      await onSaved("Task added");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUpBusy(false);
    }
  }

  return (
    <section id="upcomingView" key="upcoming" className="view-enter">
      <div className="up-shell up-shell--locked">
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
                aria-pressed={horizon === id}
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

          <form
            className="up-composer"
            autoComplete="off"
            onSubmit={addUpcomingTask}
          >
            <div className="up-composer-main">
              <span className="up-composer-plus" aria-hidden="true">
                <Plus size={18} />
              </span>
              <input
                className="up-composer-input"
                type="text"
                value={upTitle}
                onChange={(e) => setUpTitle(e.target.value)}
                placeholder="Add a task or event…"
                aria-label="New task or event title"
              />
              <div className="up-composer-actions">
                <button
                  type="button"
                  className="up-btn-ghost"
                  aria-expanded={upDetailsOpen}
                  onClick={() => setUpDetailsOpen((o) => !o)}
                >
                  Details
                </button>
                {(upTitle.trim().length > 0 || upDetailsOpen) && (
                  <button
                    type="submit"
                    className="up-btn-primary"
                    disabled={!upTitle.trim() || upBusy}
                  >
                    {upBusy ? "Adding…" : "Add"}
                  </button>
                )}
              </div>
            </div>

            {upDetailsOpen && (
              <div className="up-composer-details">
                <div className="up-field-group">
                  <label className="up-field-label" htmlFor="up-draft-type">
                    Type
                  </label>
                  <select
                    id="up-draft-type"
                    className="up-field-input"
                    value={upKind}
                    onChange={(e) =>
                      setUpKind(e.target.value as "task" | "event")
                    }
                  >
                    <option value="task">Task</option>
                    <option value="event">Event</option>
                  </select>
                </div>
                <div className="up-field-group">
                  <label className="up-field-label" htmlFor="up-draft-tag">
                    Tag
                  </label>
                  <input
                    id="up-draft-tag"
                    className="up-field-input"
                    type="text"
                    list="up-tag-list"
                    placeholder="e.g. college"
                    value={upTag}
                    onChange={(e) => setUpTag(e.target.value)}
                  />
                  <datalist id="up-tag-list">
                    {tags.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>
                <div className="up-field-group">
                  <label className="up-field-label" htmlFor="up-draft-date">
                    Date
                  </label>
                  <input
                    id="up-draft-date"
                    className="up-field-input"
                    type="date"
                    value={upDate}
                    onChange={(e) => setUpDate(e.target.value)}
                  />
                </div>
                <div className="up-field-group">
                  <label className="up-field-label" htmlFor="up-draft-time">
                    Time
                  </label>
                  <input
                    id="up-draft-time"
                    className="up-field-input"
                    type="time"
                    value={upTime}
                    onChange={(e) => setUpTime(e.target.value)}
                  />
                </div>
                <div className="up-field-group">
                  <label
                    className="up-field-label"
                    htmlFor="up-draft-priority"
                  >
                    Priority
                  </label>
                  <select
                    id="up-draft-priority"
                    className="up-field-input"
                    value={upPriority}
                    onChange={(e) =>
                      setUpPriority(e.target.value as Task["priority"])
                    }
                  >
                    <option value="low">Low</option>
                    <option value="normal">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div className="up-field-group span-2">
                  <label className="up-field-label" htmlFor="up-draft-notes">
                    Notes
                  </label>
                  <input
                    id="up-draft-notes"
                    className="up-field-input"
                    type="text"
                    placeholder="Optional context or location"
                    value={upNotes}
                    onChange={(e) => setUpNotes(e.target.value)}
                  />
                </div>
              </div>
            )}
          </form>
        </div>

        <div className="up-scroll-list">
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
              >
                {tag
                  ? "Try another search or clear your filter."
                  : "Add a task above or choose another date."}
              </Empty>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});

const JournalView = memo(function JournalView({
  journal,
  tz,
  onOpenSearch,
  onOpenSettings,
  onReflect,
  onExtractActions,
  onEditEntry,
  onSaved,
}: {
  journal: Journal[];
  tz: string;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onReflect: (value: string) => void;
  onExtractActions: (value: string) => void;
  onEditEntry: (entry: Journal) => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [journalDraft, setJournalDraft] = useState("");
  const [journalMood, setJournalMood] = useState<JournalMood | null>(null);
  const [journalBusy, setJournalBusy] = useState(false);
  const [journalFilter, setJournalFilter] = useState("");

  const filteredJournal = useMemo(
    () => filterJournalEntries(journal, journalFilter),
    [journal, journalFilter],
  );

  async function saveJournal(e: FormEvent) {
    e.preventDefault();
    const trimmed = journalDraft.trim();
    if (!trimmed || journalBusy) return;
    setJournalBusy(true);
    try {
      const payload = attachJournalMood(trimmed, journalMood);
      await api("journal", "POST", { body: payload });
      setJournalDraft("");
      setJournalMood(null);
      await onSaved("Thought saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setJournalBusy(false);
    }
  }

  return (
    <>
      <header className="top-header">
        <h1 className="top-date">Journal</h1>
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
        </div>
      </header>
      <div className="journal-view">
        <form className="journal-composer" onSubmit={saveJournal}>
          <div
            className="flex flex-wrap items-center gap-1.5 pb-2"
            role="group"
            aria-label="Mood or context tag"
          >
            {JOURNAL_MOODS.map((mood) => {
              const active = journalMood === mood;
              return (
                <button
                  key={mood}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    setJournalMood((cur) => (cur === mood ? null : mood))
                  }
                  className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[#111827] text-white border-[#111827]"
                      : "bg-[#f8fafc] text-[#475569] border-[#e2e8f0] hover:bg-[#f1f5f9]"
                  }`}
                >
                  {mood}
                </button>
              );
            })}
          </div>
          <textarea
            aria-label="Journal entry"
            placeholder="What’s taking up space in your head?"
            value={journalDraft}
            onChange={(e) => setJournalDraft(e.target.value)}
            maxLength={12000}
            rows={4}
          />
          <div>
            <span>Just for you. No perfect words needed.</span>
            <button
              className="wm-btn-dark"
              disabled={!journalDraft.trim() || journalBusy}
            >
              {journalBusy ? "Saving…" : "Save thought"}
              <ArrowUpRight size={15} />
            </button>
          </div>
        </form>
        <div
          className="section-title"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <h2>Your thoughts</h2>
            <span>({filteredJournal.length})</span>
          </div>
          <input
            type="text"
            value={journalFilter}
            onChange={(e) => setJournalFilter(e.target.value)}
            placeholder="Filter thoughts..."
            aria-label="Filter thoughts"
            style={{
              height: "32px",
              padding: "0 11px",
              borderRadius: "8px",
              border: "1px solid #e2e8f0",
              background: "#ffffff",
              fontSize: "13px",
              minWidth: "180px",
            }}
          />
        </div>
        {filteredJournal.length ? (
          filteredJournal.map((entry) => (
            <article className="journal-entry" key={entry.id}>
              <time>{formatDue(entry.created_at, tz)}</time>
              <JournalEntryBody body={entry.body} />
              {entry.summary && (
                <div className="journal-summary">
                  <Sparkles size={15} />
                  <p>{entry.summary}</p>
                </div>
              )}
              <div className="journal-actions">
                <button
                  className="text-button ai-trigger-inline"
                  onClick={() =>
                    onReflect(
                      `Help me reflect on this journal entry and suggest a small next step. Do not save a duplicate entry.\n\n${entry.body.slice(0, 5000)}`,
                    )
                  }
                >
                  Reflect in AI
                  <ArrowUpRight size={14} />
                </button>
                <button
                  className="text-button ai-trigger-inline"
                  onClick={() =>
                    onExtractActions(
                      `Extract any concrete follow-up tasks (reminders/next steps mentioned) and/or tracker log entries (matching my existing trackers) from this journal entry as reviewable Proposal Cards. Do NOT create a duplicate journal entry.\n\n${entry.body.slice(0, 5000)}`,
                    )
                  }
                >
                  Extract actions
                  <Sparkles size={13} />
                </button>
                <button
                  className="text-button"
                  onClick={() => onEditEntry(entry)}
                >
                  Edit thought
                </button>
              </div>
            </article>
          ))
        ) : (
          <Empty
            icon={<BookOpen size={24} />}
            heading={
              journalFilter
                ? "No matching thoughts"
                : "A blank page, without the pressure."
            }
          >
            {journalFilter
              ? "Try a different search word."
              : "A thought, a good moment, a messy brain dump. Start anywhere."}
          </Empty>
        )}
      </div>
    </>
  );
});

const TodayView = memo(function TodayView({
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
    <>
      <div className="today-fixed-top">
        <header className="top-header">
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

        <section
          className="summary-card"
          aria-label="Today's momentum and quick habits"
        >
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

        <div className="list-toolbar">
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
      </div>

      <section className="today-scroll-list" aria-label="Tasks">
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
              >
                {tag
                  ? "Try another search or clear your filter."
                  : "Tap + above to capture what needs doing."}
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
      </section>
    </>
  );
});

export default function Workspace() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>("today");
  const [tag, setTag] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const [settings, setSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    "memories" | "automations" | "profile" | "model" | "app"
  >("memories");
  const [tourOpen, setTourOpen] = useState(false);
  const tourCheckedRef = useRef(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiClosing, setAiClosing] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [attachedMemories, setAttachedMemories] = useState<string[]>([]);
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>([]);
  const [aiModels, setAiModels] = useState<AiModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(loadSavedModel);
  const [thinkingEnabled, setThinkingEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("daydesk.thinking") === "1";
    } catch {
      return false;
    }
  });
  const [thinkingByMessageId, setThinkingByMessageId] = useState<Record<string, string>>({});
  const [streamChannel] = useState(() => new StreamChannel());
  const [aiBusy, setAiBusy] = useState(false);
  const [pendingChat, setPendingChat] = useState<Message[]>([]);
  const aiRequest = useRef(false);
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiCancelledRef = useRef(false);
  const aiBusyRef = useRef(false);
  const clearingAiRef = useRef(false);
  const aiConfiguredRef = useRef(false);
  const lastSentPromptRef = useRef("");
  const [beginWorkspaceLoad] = useState(createLatestRequest);
  const [busyLock] = useState(createBusyLock);
  const [workspaceLoaded] = useState(createLoadedTracker);
  const confirmClearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const promptFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const regenSpinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const catCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const sendPromptTextRef = useRef<(rawText: string) => Promise<void>>(
    async () => {},
  );
  const followChat = useRef(true);
  const chatScroll = useRef<HTMLDivElement>(null);
  const [liveMessageIds, setLiveMessageIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [liveProposalIds, setLiveProposalIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [regenId, setRegenId] = useState<string | null>(null);
  const [dismissedProposals, setDismissedProposals] = useState<Set<string>>(
    () => new Set(),
  );
  const [deselectedActions, setDeselectedActions] = useState<
    Record<string, Set<number>>
  >({});
  const [appliedSnapshots, setAppliedSnapshots] = useState<
    Record<string, AppliedActionSnapshot[]>
  >(loadSnapshotStore);
  const [calendarDate, setCalendarDate] = useState("");
  const [aiError, setAiError] = useState("");
  const [clearingAi, setClearingAi] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const busyIdsRef = useRef<Set<string>>(busyIds);
  const [aiProgress, setAiProgress] = useState(false);
  const [sort, setSort] = useState("due");
  const [now, setNow] = useState(new Date());
  const bottom = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [journalEditing, setJournalEditing] = useState<Journal | null>(null);
  const [horizon, setHorizon] = useState<Horizon>("all");
  const [horizonDir, setHorizonDir] = useState<"left" | "right">("right");
  const [catPickerClosing, setCatPickerClosing] = useState(false);
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const [newTrackerTrigger, setNewTrackerTrigger] = useState(0);
  const [logMetric, setLogMetric] = useState<Metric | null>(null);
  const [triagingOverdue, setTriagingOverdue] = useState(false);
  const [dismissedRitualKeys, setDismissedRitualKeys] = useState<string[]>(() => []);
  const [recovery] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("recovery") === "1",
  );

  useEffect(() => {
    aiBusyRef.current = aiBusy;
  }, [aiBusy]);
  useEffect(() => {
    clearingAiRef.current = clearingAi;
  }, [clearingAi]);
  useEffect(() => {
    aiConfiguredRef.current = !!data?.aiConfigured;
  }, [data?.aiConfigured]);
  useEffect(() => {
    busyIdsRef.current = busyIds;
  }, [busyIds]);

  useEffect(() => initGlobalHaptics(), []);
  useEffect(() => {
    if (data) workspaceLoaded.mark();
  }, [data, workspaceLoaded]);
  useEffect(() => {
    return () => {
      if (confirmClearTimer.current) clearTimeout(confirmClearTimer.current);
      if (promptFocusTimer.current) clearTimeout(promptFocusTimer.current);
      if (copyResetTimer.current) clearTimeout(copyResetTimer.current);
      if (regenSpinTimer.current) clearTimeout(regenSpinTimer.current);
      if (aiCloseTimer.current) clearTimeout(aiCloseTimer.current);
      if (catCloseTimer.current) clearTimeout(catCloseTimer.current);
      if (scrollRafRef.current !== null)
        cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const focusPromptSoon = useCallback((delayMs: number) => {
    if (promptFocusTimer.current) clearTimeout(promptFocusTimer.current);
    promptFocusTimer.current = setTimeout(() => {
      promptFocusTimer.current = null;
      promptRef.current?.focus();
    }, delayMs);
  }, []);

  const closeAi = useCallback(() => {
    if (!aiOpen || aiClosing) return;
    setAiClosing(true);
    if (aiCloseTimer.current) clearTimeout(aiCloseTimer.current);
    aiCloseTimer.current = setTimeout(() => {
      aiCloseTimer.current = null;
      setAiClosing(false);
      setAiOpen(false);
    }, MOTION_DURATION.exit);
  }, [aiOpen, aiClosing]);

  const closeCatPicker = useCallback(() => {
    if (!catPickerOpen || catPickerClosing) return;
    setCatPickerClosing(true);
    if (catCloseTimer.current) clearTimeout(catCloseTimer.current);
    catCloseTimer.current = setTimeout(() => {
      catCloseTimer.current = null;
      setCatPickerClosing(false);
      setCatPickerOpen(false);
    }, MOTION_DURATION.exit);
  }, [catPickerOpen, catPickerClosing]);

  const load = useCallback(async () => {
    const isCurrent = beginWorkspaceLoad();
    try {
      const next = await api<AppData>("workspace");
      if (!isCurrent()) return;
      workspaceLoaded.mark();
      setData({
        ...next,
        messages: recovery ? [] : safeMessages(next.messages),
      });
      setError("");
    } catch (e) {
      if (!isCurrent()) return;
      const message =
        (e as Error).message || "Could not load your workspace. Please try again.";
      if (workspaceLoaded.isPopulated()) toast.error(message);
      else setError(message);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [recovery, beginWorkspaceLoad, workspaceLoaded]);

  useEffect(() => {
    void Promise.resolve().then(load);
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, [load]);

  const closeTour = useCallback(() => {
    try {
      window.localStorage.setItem("daydesk:tour-seen", "1");
    } catch {
      // Ignore storage errors in restricted contexts.
    }
    setTourOpen(false);
  }, []);

  useEffect(() => {
    if (loading || !data || tourCheckedRef.current) return;
    tourCheckedRef.current = true;
    try {
      if (
        !window.localStorage.getItem("daydesk:tour-seen") &&
        data.tasks.length === 0 &&
        data.journal.length === 0
      ) {
        setTourOpen(true);
      }
    } catch {
      // Ignore storage errors.
    }
  }, [loading, data]);

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (document.querySelector("[role=dialog]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
      if (e.key === "Escape") closeAi();
      if (
        e.key === "n" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !(e.target as HTMLElement | null)?.closest?.(
          "input,textarea,select,[contenteditable]",
        )
      )
        setEditing(null);
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, [closeAi]);

  useEffect(() => {
    if (!followChat.current || !chatScroll.current) return;
    if (scrollRafRef.current !== null)
      cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (followChat.current && chatScroll.current) {
        chatScroll.current.scrollTop = chatScroll.current.scrollHeight;
      }
    });
  }, [data?.messages.length, pendingChat, aiBusy, aiOpen]);

  const tz = safeTimeZone(data?.profile?.timezone || "Asia/Kolkata");
  const today = dayKey(now, tz);
  const tasks = data?.tasks ?? EMPTY_TASKS;
  const metrics = data?.metrics ?? EMPTY_METRICS;
  const journal = data?.journal ?? EMPTY_JOURNAL;

  const { tags, tagColorMap, pendingTagCounts } = useMemo(
    () => computeTagMeta(tasks),
    [tasks],
  );
  const pinnedMetrics = useMemo(
    () => metrics.filter(isMetricPinned),
    [metrics],
  );
  const {
    todayTasks,
    completed,
    pending,
    progress,
    selected,
    filtered,
    overdueTasks,
  } = useMemo(
    () => filterAndSortTasks({ tasks, view, tag, sort, tz, today, calendarDate }),
    [tasks, view, tag, sort, tz, today, calendarDate],
  );
  const overdueCount = overdueTasks.length;

  const activeTodayTasks = useMemo(
    () => filtered.filter((t) => !t.done),
    [filtered],
  );
  const completedTodayTasks = useMemo(
    () => filtered.filter((t) => !!t.done),
    [filtered],
  );
  const todayGroups = useMemo(
    () => groupTodayTasks({ tasks: activeTodayTasks, sort, tz, today, now }),
    [activeTodayTasks, sort, tz, today, now],
  );
  const upcomingVisibleTasks = useMemo(
    () => filterUpcomingTasks({ tasks: filtered, view, calendarDate, horizon, tz, now }),
    [filtered, view, calendarDate, horizon, tz, now],
  );
  const upcomingGroups = useMemo(
    () => groupUpcomingTasks({ tasks: upcomingVisibleTasks, tz, today }),
    [upcomingVisibleTasks, tz, today],
  );
  const searchTagItems = useMemo(
    () =>
      tags.map((name) => ({
        id: name,
        name,
        count: tasks.filter((t) => t.tag === name).length,
      })),
    [tags, tasks],
  );

  const ritualMode = getDailyRitualMode(now, tz);
  const ritualDismissKey = `daydesk_ritual_dismissed_${today}_${ritualMode}`;
  const ritualDismissed = useMemo(() => {
    if (dismissedRitualKeys.includes(ritualDismissKey)) return true;
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(ritualDismissKey) === "1";
    } catch {
      return false;
    }
  }, [dismissedRitualKeys, ritualDismissKey]);

  const dismissRitual = useCallback(() => {
    haptic("light");
    try {
      window.localStorage.setItem(ritualDismissKey, "1");
    } catch {
      // Ignore storage restriction.
    }
    setDismissedRitualKeys((prev) =>
      prev.includes(ritualDismissKey) ? prev : [...prev, ritualDismissKey],
    );
  }, [ritualDismissKey]);

  const startPrompt = useCallback(
    (value: string) => {
      setPrompt(value);
      setAiOpen(true);
      focusPromptSoon(50);
    },
    [focusPromptSoon],
  );

  const sendPromptImmediately = useCallback(
    (value: string) => {
      setAiOpen(true);
      if (
        !aiConfiguredRef.current ||
        aiRequest.current ||
        clearingAiRef.current ||
        aiBusyRef.current
      ) {
        startPrompt(value);
        return;
      }
      setTimeout(() => {
        void sendPromptTextRef.current(value);
      }, 0);
    },
    [startPrompt],
  );

  const triggerRitualBrief = useCallback(() => {
    haptic("light");
    const openTodayList = todayTasks.filter((t) => !t.done);
    const completedTodayList = todayTasks.filter((t) => !!t.done);
    const promptText = buildRitualPrompt(ritualMode, {
      date: today,
      openToday: openTodayList,
      completedToday: completedTodayList,
      overdue: overdueTasks,
      metrics,
      entries: data?.metricEntries || [],
      timezone: tz,
      now,
    });
    sendPromptImmediately(promptText);
  }, [data?.metricEntries, metrics, now, overdueTasks, ritualMode, sendPromptImmediately, today, todayTasks, tz]);

  const chatMessages = useMemo(
    () => [...(data?.messages || []), ...pendingChat],
    [data?.messages, pendingChat],
  );
  const lastAssistantId = useMemo(() => {
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      if (chatMessages[i].role === "assistant") return chatMessages[i].id;
    }
    return null;
  }, [chatMessages]);
  const streamingReplyId = pendingChat[1]?.id ?? null;

  const startBusy = useCallback(
    (id: string) => {
      if (!busyLock.acquire(id)) return false;
      setBusyIds((s) => new Set(s).add(id));
      return true;
    },
    [busyLock],
  );
  const stopBusy = useCallback(
    (id: string) => {
      busyLock.release(id);
      setBusyIds((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    },
    [busyLock],
  );
  const saved = useCallback(
    async (message: string) => {
      await load();
      toast.success(message);
    },
    [load],
  );

  const toggle = useCallback(
    async (task: Task) => {
      if (busyIdsRef.current.has(task.id) || !startBusy(task.id)) return;
      try {
        await api(`tasks/${task.id}`, "PATCH", { done: !task.done });
        const completing = !task.done;
        if (completing) haptic("success");
        await load();
        const linkedMetricId = completing ? getLinkedTrackerId(task.id) : "";
        const linkedMetric = linkedMetricId
          ? metrics.find((m) => m.id === linkedMetricId) || null
          : null;
        const undoAction = {
          label: "Undo",
          onClick: () => {
            if (!startBusy(task.id)) return;
            void api(`tasks/${task.id}`, "PATCH", { done: !!task.done })
              .then(load)
              .catch((e) => toast.error((e as Error).message))
              .finally(() => stopBusy(task.id));
          },
        };
        toast.success(
          task.done ? "Task reopened" : "A little lighter. Task complete.",
          linkedMetric
            ? {
                action: {
                  label: `Log ${linkedMetric.title}`,
                  onClick: () => {
                    haptic("light");
                    setLogMetric(linkedMetric);
                  },
                },
                cancel: undoAction,
              }
            : { action: undoAction },
        );
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        stopBusy(task.id);
      }
    },
    [load, metrics, startBusy, stopBusy],
  );

  const snoozeToTomorrow = useCallback(
    async (task: Task) => {
      if (busyIdsRef.current.has(task.id) || !startBusy(task.id)) return;
      const previousDue = task.due_at;
      const wasDone = !!task.done;
      const target = computeSnoozeTarget(task, today, tz);
      if (!target) {
        stopBusy(task.id);
        return;
      }

      try {
        await api(`tasks/${task.id}`, "PATCH", {
          due_at: target.nextDueAt,
          ...(wasDone ? { done: false } : {}),
        });
        await load();
        toast.success(target.toastLabel, {
          action: {
            label: "Undo",
            onClick: () => {
              if (!startBusy(task.id)) return;
              void api(`tasks/${task.id}`, "PATCH", {
                due_at: previousDue,
                ...(wasDone ? { done: true } : {}),
              })
                .then(load)
                .catch((e) => toast.error((e as Error).message))
                .finally(() => stopBusy(task.id));
            },
          },
        });
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        stopBusy(task.id);
      }
    },
    [load, startBusy, stopBusy, today, tz],
  );

  const triageOverdueToToday = useCallback(async () => {
    if (triagingOverdue || !overdueTasks.length) return;
    setTriagingOverdue(true);
    try {
      const previousDueById = overdueTasks.map((t) => ({
        id: t.id,
        due_at: t.due_at,
      }));
      const updates = computeOverdueTriageUpdates(overdueTasks, today, tz);
      await Promise.all(
        updates.map((u) => api(`tasks/${u.id}`, "PATCH", { due_at: u.due_at })),
      );
      haptic("success");
      await load();
      toast.success(
        `Moved ${updates.length} overdue ${updates.length === 1 ? "task" : "tasks"} to Today`,
        {
          duration: 5000,
          action: {
            label: "Undo",
            onClick: () => {
              void Promise.all(
                previousDueById.map((p) =>
                  api(`tasks/${p.id}`, "PATCH", { due_at: p.due_at }),
                ),
              )
                .then(load)
                .catch((e) => toast.error((e as Error).message));
            },
          },
        },
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTriagingOverdue(false);
    }
  }, [load, overdueTasks, today, triagingOverdue, tz]);

  const changeView = useCallback((v: View) => {
    haptic("light");
    setView(v);
    setCalendarDate("");
    setTag("");
  }, []);

  const openSearch = useCallback(() => setSearchOpen(true), []);
  const openSettings = useCallback(() => setSettings(true), []);
  const openAi = useCallback(() => setAiOpen(true), []);
  const openNewTask = useCallback(() => setEditing(null), []);
  const openCatPicker = useCallback(() => setCatPickerOpen(true), []);
  const clearTag = useCallback(() => setTag(""), []);
  const cycleSort = useCallback(
    () =>
      setSort((s) =>
        s === "due" ? "priority" : s === "priority" ? "newest" : "due",
      ),
    [],
  );
  const handleSelectSidebarTag = useCallback((t: string) => {
    setTag((current) => (current === t ? "" : t));
    setView((currentView) => {
      if (currentView !== "today" && currentView !== "upcoming") {
        setCalendarDate("");
        return "upcoming";
      }
      return currentView;
    });
  }, []);
  const handleSelectHorizon = useCallback((id: Horizon) => {
    setHorizon((current) => {
      if (id !== current) {
        setHorizonDir(
          HORIZONS.indexOf(id) > HORIZONS.indexOf(current) ? "right" : "left",
        );
      }
      return id;
    });
  }, []);

  useEffect(() => {
    if (!aiOpen || !data?.aiConfigured) return;
    let cancelled = false;
    api<{ models?: AiModelOption[] }>("assistant/models", "GET")
      .then((res) => {
        if (!cancelled && Array.isArray(res?.models)) {
          setAiModels(res.models);
        }
      })
      .catch(() => {
        // Keep fallback Auto option quietly.
      });
    return () => {
      cancelled = true;
    };
  }, [aiOpen, data?.aiConfigured, data?.geminiConfigured, data?.openAiConfigured, data?.aiBaseUrl]);

  const handleToggleThinking = useCallback(() => {
    setThinkingEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("daydesk.thinking", next ? "1" : "0");
      } catch {
        // Ignore storage restriction.
      }
      return next;
    });
  }, []);

  const handleSelectModel = useCallback((modelId: string) => {
    setSelectedModel(modelId);
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, modelId);
    } catch {
      // Ignore storage restriction.
    }
  }, []);

  const handleAddImages = useCallback((files: FileList) => {
    const allowed = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
    const picked = Array.from(files);
    for (const file of picked) {
      if (!allowed.has(file.type)) {
        toast.error("Use JPEG, PNG, WebP, or GIF images.");
        continue;
      }
      if (file.size > 4 * 1024 * 1024) {
        toast.error(`${file.name} is over 4 MB.`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const comma = result.indexOf(",");
        if (comma < 0) return;
        const base64 = result.slice(comma + 1);
        setAttachedImages((prev) => {
          if (prev.length >= MAX_ATTACHED_IMAGES) return prev;
          return [
            ...prev,
            {
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: file.type,
              data: base64,
              previewUrl: URL.createObjectURL(file),
            },
          ];
        });
      };
      reader.readAsDataURL(file);
    }
  }, []);

  const handleDetachImage = useCallback((id: string) => {
    setAttachedImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((img) => img.id !== id);
    });
  }, []);

  const clearChat = useCallback(async () => {
    if (recovery || aiRequest.current || clearingAi || aiBusy) return;
    aiRequest.current = true;
    setClearingAi(true);
    setAiError("");
    if (confirmClearTimer.current) {
      clearTimeout(confirmClearTimer.current);
      confirmClearTimer.current = null;
    }
    try {
      await api("assistant", "DELETE");
      beginWorkspaceLoad();
      setData((d) => (d ? { ...d, messages: [] } : d));
      setConfirmClear(false);
      setPrompt("");
      setPendingChat([]);
      setLiveMessageIds(new Set());
      setLiveProposalIds(new Set());
      setDismissedProposals(new Set());
      setDeselectedActions({});
      setAppliedSnapshots({});
      setAttachedImages((prev) => {
        prev.forEach((img) => URL.revokeObjectURL(img.previewUrl));
        return [];
      });
      clearSnapshotStore();
      toast.success("Chat context cleared. Starting fresh.");
    } catch (e) {
      const msg = (e as Error).message || "Could not clear chat context.";
      setAiError(msg);
      toast.error(msg);
    } finally {
      aiRequest.current = false;
      setClearingAi(false);
    }
  }, [recovery, clearingAi, aiBusy, beginWorkspaceLoad]);

  const handleInsertVoiceTranscript = useCallback(
    (text: string) => {
      setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
      setAiOpen(true);
      focusPromptSoon(80);
    },
    [focusPromptSoon],
  );

  const handleSendVoiceTranscript = useCallback((text: string) => {
    setAiOpen(true);
    if (
      !aiRequest.current &&
      !clearingAiRef.current &&
      !aiBusyRef.current &&
      aiConfiguredRef.current
    ) {
      void sendPromptTextRef.current(text);
    } else {
      setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    }
  }, []);

  const voice = useVoiceSession({
    onInsertTranscript: handleInsertVoiceTranscript,
    onSendTranscript: handleSendVoiceTranscript,
  });

  useEffect(() => {
    window.__daydeskHandleBack = () => {
      if (voice.voiceSurface === "orb") {
        voice.stopVoice();
        return true;
      }
      if (editing !== undefined) {
        setEditing(undefined);
        return true;
      }
      if (journalEditing) {
        setJournalEditing(null);
        return true;
      }
      if (logMetric) {
        setLogMetric(null);
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        return true;
      }
      if (tourOpen) {
        closeTour();
        return true;
      }
      if (settings) {
        setSettings(false);
        setSettingsInitialTab("memories");
        return true;
      }
      if (aiOpen) {
        closeAi();
        return true;
      }
      if (catPickerOpen) {
        closeCatPicker();
        return true;
      }
      if (window.__daydeskCloseTrackerDetail?.()) {
        return true;
      }
      return false;
    };
    return () => {
      delete window.__daydeskHandleBack;
    };
  }, [
    aiOpen,
    catPickerOpen,
    closeAi,
    closeCatPicker,
    editing,
    journalEditing,
    logMetric,
    searchOpen,
    settings,
    tourOpen,
    closeTour,
    voice,
  ]);

  useNativeEvents({
    load,
    metrics,
    startVoice: voice.startVoice,
    setView,
    setEditing,
    setNewTrackerTrigger,
    setLogMetric,
    setPrompt,
    setAiOpen,
    focusPromptSoon,
  });

  const stopPrompt = useCallback(() => {
    const wasBusy = aiRequest.current;
    const cancelledText = wasBusy ? lastSentPromptRef.current.trim() : "";
    lastSentPromptRef.current = "";
    aiCancelledRef.current = true;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    cancelActiveAssistant();
    streamChannel.finish();
    setPendingChat([]);
    setAiError("");
    setAiProgress(false);
    aiRequest.current = false;
    setAiBusy(false);
    if (cancelledText) {
      setPrompt((prev) => (prev.trim() ? prev : cancelledText));
    }
  }, [streamChannel]);

  async function sendPromptText(rawText: string) {
    const trimmed = rawText.trim();
    const imagesToSend = attachedImages.map(({ mimeType, data: imgData }) => ({
      mimeType,
      data: imgData,
    }));
    if (
      (!trimmed && !imagesToSend.length) ||
      aiRequest.current ||
      clearingAi ||
      aiBusy ||
      !data?.aiConfigured
    )
      return;
    const displayText =
      trimmed ||
      `Attached ${imagesToSend.length} photo${imagesToSend.length === 1 ? "" : "s"}`;

    aiCancelledRef.current = false;
    lastSentPromptRef.current = trimmed;
    const controller = new AbortController();
    aiAbortRef.current = controller;
    aiRequest.current = true;
    setAiBusy(true);
    setAiProgress(false);
    setAiError("");
    setPrompt("");
    followChat.current = true;
    const validMemoryIds = attachedMemories
      .filter((id) => data.memories?.some((m) => m.id === id))
      .slice(0, MAX_ATTACHED_MEMORIES);
    const sentAt = new Date().toISOString();
    const optimisticUser: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: displayText,
      proposal: null,
      applied: 0,
      created_at: sentAt,
    };
    const optimisticReply: Message = {
      ...optimisticUser,
      id: crypto.randomUUID(),
      role: "assistant",
      content: "",
    };
    setLiveMessageIds((prev) => {
      const next = new Set(prev);
      next.add(optimisticUser.id);
      next.add(optimisticReply.id);
      return next;
    });
    setPendingChat([optimisticUser, optimisticReply]);
    streamChannel.start();
    let streamedThinking = "";

    try {
      const result = await streamAssistant(
        displayText,
        (content) => {
          streamChannel.setReply(content);
        },
        {
          sent_at: sentAt,
          timezone: tz,
          attached_memory_ids: validMemoryIds,
          model: selectedModel,
          thinking: thinkingEnabled,
          ...(imagesToSend.length ? { images: imagesToSend } : {}),
          ui_context: {
            active_view: view,
            ...(tag ? { active_tag: tag } : {}),
            ...(calendarDate ? { calendar_date: calendarDate } : {}),
            ...(view === "upcoming" ? { horizon } : {}),
            visible_task_ids: (view === "upcoming"
              ? upcomingVisibleTasks
              : view === "today"
                ? activeTodayTasks
                : tasks.filter((t) => !t.done)
            )
              .slice(0, 100)
              .map((t) => t.id),
            is_first_message: (data?.messages?.length || 0) === 0,
          },
        },
        () => {
          streamChannel.markProgress();
          setAiProgress(true);
        },
        (thinkingDelta) => {
          streamedThinking += thinkingDelta;
          streamChannel.appendThinking(thinkingDelta);
        },
        controller.signal,
      );
      if (aiCancelledRef.current) return;
      streamChannel.finish();
      if (streamedThinking.trim()) {
        setThinkingByMessageId((prev) => ({
          ...prev,
          [result.id]: streamedThinking,
        }));
      }
      const actions = result.actions || result.proposal || [];
      if (actions.length) {
        setLiveProposalIds((prev) => {
          const next = new Set(prev);
          next.add(result.id);
          return next;
        });
      }
      beginWorkspaceLoad();
      setData((current) =>
        current
          ? {
              ...current,
              messages: [
                ...current.messages,
                { ...optimisticUser, id: result.userId || optimisticUser.id },
                {
                  ...optimisticReply,
                  id: result.id,
                  content: result.reply,
                  proposal: actions,
                  proposal_error: result.proposal_error,
                },
              ],
            }
          : current,
      );
      setPendingChat([]);
      setAttachedMemories([]);
      setAttachedImages((prev) => {
        prev.forEach((img) => URL.revokeObjectURL(img.previewUrl));
        return [];
      });
    } catch (e) {
      setPendingChat([]);
      if (!aiCancelledRef.current && (e as Error)?.name !== "AbortError") {
        setAiError((e as Error).message);
        setPrompt((draft) => draft || trimmed);
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        lastSentPromptRef.current = "";
      }
      streamChannel.finish();
      aiRequest.current = false;
      setAiBusy(false);
    }
  }
  useEffect(() => {
    sendPromptTextRef.current = sendPromptText;
  });

  function sendPrompt(e?: FormEvent) {
    e?.preventDefault();
    void sendPromptText(prompt);
  }

  const handleCopyReply = useCallback(async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      toast.error("Could not copy reply.");
      return;
    }
    setCopiedId(id);
    if (copyResetTimer.current) clearTimeout(copyResetTimer.current);
    copyResetTimer.current = setTimeout(() => {
      copyResetTimer.current = null;
      setCopiedId((current) => (current === id ? null : current));
    }, MOTION_DURATION.copyReset);
  }, []);

  const handleRegenerateReply = useCallback((id: string, userText: string) => {
    if (aiRequest.current) return;
    setRegenId(id);
    if (regenSpinTimer.current) clearTimeout(regenSpinTimer.current);
    regenSpinTimer.current = setTimeout(() => {
      regenSpinTimer.current = null;
      setRegenId((current) => (current === id ? null : current));
    }, MOTION_DURATION.regenerateSpin);
    void sendPromptTextRef.current(userText);
  }, []);

  const handleToggleDismissProposal = useCallback((id: string) => {
    setDismissedProposals((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleActionIndex = useCallback(
    (messageId: string, idx: number) => {
      setDeselectedActions((prev) => {
        const nextSet = new Set(prev[messageId]);
        if (nextSet.has(idx)) nextSet.delete(idx);
        else nextSet.add(idx);
        return { ...prev, [messageId]: nextSet };
      });
    },
    [],
  );

  const applyProposal = useCallback(
    async (id: string, selectedIndices?: number[]) => {
      if (busyIdsRef.current.has(id) || !startBusy(id)) return;
      try {
        const message = data?.messages.find((m) => m.id === id);
        const proposal = message?.proposal || [];
        const indices = selectedIndices
          ? selectedIndices.filter(
              (idx) => Number.isInteger(idx) && idx >= 0 && idx < proposal.length,
            )
          : proposal.map((_, idx) => idx);
        const appliedSubset = indices.map((idx) => proposal[idx]);
        const snapshots = appliedSubset.length
          ? buildActionSnapshots(appliedSubset, data, tz, today)
          : [];
        await api("assistant/apply", "POST", {
          messageId: id,
          ...(selectedIndices ? { selectedIndices } : {}),
        });
        if (snapshots.length) {
          setAppliedSnapshots((prev) => {
            const next = { ...prev, [id]: snapshots };
            saveSnapshotStore(next);
            return next;
          });
        }
        setDeselectedActions((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        await saved("Changes applied to your workspace");
        haptic("success");
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        stopBusy(id);
      }
    },
    [data, saved, startBusy, stopBusy, today, tz],
  );

  const isScrollLocked =
    !loading &&
    !error &&
    (view === "today" || view === "upcoming" || view === "tracker");

  return (
    <div className={`app-layout ${isScrollLocked ? "is-scroll-locked" : ""}`}>
      <Toaster position="bottom-center" richColors swipeDirections={["right"]} />
      <Reminders tasks={tasks} onOpen={setEditing} />
      <a href="#main-content" className="skip-link">
        Skip to tasks
      </a>
      <WorkspaceSidebar
        view={view}
        pending={pending}
        metricsCount={metrics.length}
        tags={tags}
        tag={tag}
        tagColorMap={tagColorMap}
        pendingTagCounts={pendingTagCounts}
        aiOpen={aiOpen}
        aiBusy={aiBusy}
        profileName={data?.profile.name || ""}
        memoriesCount={data?.memories?.length || 0}
        onOpenSearch={openSearch}
        onChangeView={changeView}
        onSelectTag={handleSelectSidebarTag}
        onOpenAi={openAi}
        onOpenSettings={openSettings}
      />

      {loading ? (
        <main id="main-content" className="app-shell">
          <div
            className="loading-state"
            role="status"
            aria-label="Loading your workspace"
          >
            <div />
            <div />
            <div />
            <p>Finding your headspace…</p>
          </div>
        </main>
      ) : error ? (
        <main id="main-content" className="app-shell">
          <div className="error-state" role="alert">
            <h3>Let’s try that again.</h3>
            <p>{error}</p>
            <button
              className="button secondary"
              onClick={() => {
                setLoading(true);
                void load();
              }}
            >
              <RefreshCw size={16} />
              Retry
            </button>
          </div>
        </main>
      ) : view === "upcoming" ? (
        <UpcomingView
          recovery={recovery}
          tasks={tasks}
          upcomingVisibleTasks={upcomingVisibleTasks}
          upcomingGroups={upcomingGroups}
          horizon={horizon}
          horizonDir={horizonDir}
          calendarDate={calendarDate}
          tag={tag}
          tags={tags}
          tagColorMap={tagColorMap}
          pendingTagCounts={pendingTagCounts}
          sort={sort}
          tz={tz}
          today={today}
          now={now}
          busyIds={busyIds}
          onOpenSearch={openSearch}
          onOpenSettings={openSettings}
          onSelectHorizon={handleSelectHorizon}
          onSetCalendarDate={setCalendarDate}
          onSetTag={setTag}
          onCycleSort={cycleSort}
          onToggleTask={toggle}
          onSnoozeTask={snoozeToTomorrow}
          onEditTask={setEditing}
          onSaved={saved}
        />
      ) : (
        <main
          id="main-content"
          className={
            view === "tracker"
              ? "app-shell app-shell--wide app-shell--tracker"
              : view === "today"
                ? "app-shell app-shell--today"
                : "app-shell"
          }
        >
          {recovery && (
            <p className="form-error" role="status">
              Chat history is temporarily hidden. Your saved data is intact.{" "}
              <a
                href={(() => {
                  if (typeof window === "undefined") return "/";
                  const url = new URL(window.location.href);
                  url.searchParams.delete("recovery");
                  return url.pathname + url.search + url.hash;
                })()}
              >
                Show chat history
              </a>
            </p>
          )}
          <Reveal key={view} className="view-enter">
            {view === "tracker" ? (
              <Suspense
                fallback={
                  <div className="loading-state" role="status">
                    <p>Loading trackers…</p>
                  </div>
                }
              >
                <TrackerPanel
                  metrics={metrics}
                  entries={data?.metricEntries || []}
                  tasks={tasks}
                  timezone={tz}
                  now={now}
                  openNewTrigger={newTrackerTrigger}
                  onAskAi={sendPromptImmediately}
                  onChange={saved}
                />
              </Suspense>
            ) : view === "journal" ? (
              <JournalView
                journal={journal}
                tz={tz}
                onOpenSearch={openSearch}
                onOpenSettings={openSettings}
                onReflect={startPrompt}
                onExtractActions={sendPromptImmediately}
                onEditEntry={setJournalEditing}
                onSaved={saved}
              />
            ) : (
              <TodayView
                now={now}
                tz={tz}
                pending={pending}
                completed={completed}
                todayTasksCount={todayTasks.length}
                overdueCount={overdueCount}
                progress={progress}
                pinnedMetrics={pinnedMetrics}
                ritualMode={ritualMode}
                ritualDismissed={ritualDismissed}
                triagingOverdue={triagingOverdue}
                tag={tag}
                tags={tags}
                tagColorMap={tagColorMap}
                catPickerOpen={catPickerOpen}
                sort={sort}
                activeTodayTasks={activeTodayTasks}
                completedTodayTasks={completedTodayTasks}
                todayGroups={todayGroups}
                busyIds={busyIds}
                onOpenSearch={openSearch}
                onOpenSettings={openSettings}
                onNewTask={openNewTask}
                onLogMetric={setLogMetric}
                onTriggerRitual={triggerRitualBrief}
                onDismissRitual={dismissRitual}
                onTriageOverdue={() => void triageOverdueToToday()}
                onOpenCatPicker={openCatPicker}
                onClearTag={clearTag}
                onCycleSort={cycleSort}
                onToggleTask={toggle}
                onSnoozeTask={snoozeToTomorrow}
                onEditTask={setEditing}
              />
            )}
          </Reveal>
        </main>
      )}

      {aiOpen && (
        <Suspense fallback={null}>
          <ChatDrawer
            closing={aiClosing}
            data={data}
            view={view}
            tag={tag}
            calendarDate={calendarDate}
            pending={pending}
            tagColorMap={tagColorMap}
            tz={tz}
            now={now}
            recovery={recovery}
            chatMessages={chatMessages}
            pendingChat={pendingChat}
            lastAssistantId={lastAssistantId}
            streamingReplyId={streamingReplyId}
            aiBusy={aiBusy}
            aiProgress={aiProgress}
            aiError={aiError}
            clearingAi={clearingAi}
            confirmClear={confirmClear}
            prompt={prompt}
            attachedMemories={attachedMemories}
            attachedImages={attachedImages}
            models={aiModels}
            selectedModel={selectedModel}
            thinkingEnabled={thinkingEnabled}
            thinkingByMessageId={thinkingByMessageId}
            streamChannel={streamChannel}
            busyIds={busyIds}
            liveMessageIds={liveMessageIds}
            liveProposalIds={liveProposalIds}
            copiedId={copiedId}
            regenId={regenId}
            dismissedProposals={dismissedProposals}
            deselectedActions={deselectedActions}
            appliedSnapshots={appliedSnapshots}
            followChatRef={followChat}
            chatScrollRef={chatScroll}
            promptRef={promptRef}
            bottomRef={bottom}
            onClose={closeAi}
            onOpenSettings={(tab = "model") => {
              setSettingsInitialTab(tab);
              setSettings(true);
            }}
            onPromptChange={setPrompt}
            onSendPrompt={sendPrompt}
            onStopPrompt={stopPrompt}
            voiceState={voice.voiceState}
            voiceSurface={voice.voiceSurface}
            voiceTranscript={voice.voiceTranscript}
            voiceRms={voice.voiceRms}
            onStartVoice={voice.startVoiceInline}
            onStopVoice={voice.stopVoice}
            onVoiceDone={voice.handleVoiceDone}
            onVoiceSend={voice.handleVoiceSend}
            onRetryPrompt={() => void sendPromptText(prompt)}
            onStartPrompt={startPrompt}
            onClearAsk={() => {
              setConfirmClear(true);
              if (confirmClearTimer.current) {
                clearTimeout(confirmClearTimer.current);
              }
              confirmClearTimer.current = setTimeout(() => {
                confirmClearTimer.current = null;
                setConfirmClear(false);
              }, 3500);
            }}
            onClearCancel={() => {
              if (confirmClearTimer.current) {
                clearTimeout(confirmClearTimer.current);
                confirmClearTimer.current = null;
              }
              setConfirmClear(false);
            }}
            onClearConfirm={() => void clearChat()}
            onToggleMemory={(memoryId) =>
              setAttachedMemories((current) => {
                if (current.includes(memoryId)) {
                  return current.filter((id) => id !== memoryId);
                }
                if (current.length >= MAX_ATTACHED_MEMORIES) return current;
                return [...current, memoryId];
              })
            }
            onDetachMemory={(memoryId) =>
              setAttachedMemories((current) =>
                current.filter((id) => id !== memoryId),
              )
            }
            onAddImages={handleAddImages}
            onDetachImage={handleDetachImage}
            onSelectModel={handleSelectModel}
            onToggleThinking={handleToggleThinking}
            onCopy={handleCopyReply}
            onRegenerate={handleRegenerateReply}
            onApplyProposal={applyProposal}
            onToggleActionIndex={handleToggleActionIndex}
            onToggleDismissProposal={handleToggleDismissProposal}
          />
        </Suspense>
      )}

      {catPickerOpen && (
        <div
          className={`sheet-backdrop is-open ${catPickerClosing ? "is-closing" : ""}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="catPickerTitle"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCatPicker();
          }}
        >
          <div className={`sheet ${catPickerClosing ? "is-closing" : ""}`}>
            <div className="ts-handle-wrap" aria-hidden="true">
              <div className="ts-handle" />
            </div>
            <div className="sheet-header">
              <h2 id="catPickerTitle" className="sheet-title">
                Filter by category
              </h2>
              <button
                type="button"
                className="sheet-close"
                aria-label="Close category picker"
                onClick={closeCatPicker}
              >
                <X size={16} />
              </button>
            </div>
            <ul className="cat-picker-list">
              <li>
                <button
                  type="button"
                  className={`cat-picker-option ${!tag ? "is-selected" : ""}`}
                  onClick={() => {
                    setTag("");
                    closeCatPicker();
                  }}
                >
                  <span className="cat-picker-left">
                    <span>All categories</span>
                  </span>
                  <span className="cat-picker-count">
                    {selected.filter((t) => !t.done).length}
                  </span>
                </button>
              </li>
              {tags.map((t) => {
                const colors = tagColorMap.get(t);
                const count = selected.filter(
                  (task) => !task.done && task.tag === t,
                ).length;
                const isSelected = tag === t;
                return (
                  <li key={t}>
                    <button
                      type="button"
                      className={`cat-picker-option ${isSelected ? "is-selected" : ""} ${count === 0 ? "is-empty" : ""}`}
                      onClick={() => {
                        setTag(isSelected ? "" : t);
                        closeCatPicker();
                      }}
                    >
                      <span className="cat-picker-left">
                        <span
                          className="cat-dot"
                          style={{
                            background: colors?.["--tag-color"] || "#0d9488",
                          }}
                        />
                        <span>{t}</span>
                      </span>
                      <span className="cat-picker-count">{count}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      <nav className="mobile-nav" aria-label="Mobile navigation">
        {nav.slice(0, 2).map((n) => (
          <button
            key={n.id}
            aria-current={view === n.id ? "page" : undefined}
            className={view === n.id ? "active" : ""}
            onClick={() => changeView(n.id)}
          >
            <n.icon size={20} />
            <span>{n.label}</span>
          </button>
        ))}
        <button
          className={aiOpen ? "mobile-add active" : "mobile-add"}
          data-ai-busy={aiBusy ? "true" : undefined}
          aria-label="Open AI companion (hold to talk)"
          aria-pressed={aiOpen}
          onPointerDown={voice.handleOrbPointerDown}
          onPointerUp={voice.clearOrbPressTimer}
          onPointerLeave={voice.clearOrbPressTimer}
          onPointerCancel={voice.clearOrbPressTimer}
          onClick={() => {
            if (voice.consumeOrbLongPress()) return;
            haptic("light");
            setAiOpen(true);
          }}
        >
          <Sparkles size={20} strokeWidth={2} />
        </button>
        {nav.slice(2).map((n) => (
          <button
            key={n.id}
            aria-current={view === n.id ? "page" : undefined}
            className={view === n.id ? "active" : ""}
            onClick={() => changeView(n.id)}
          >
            <n.icon size={20} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
      {editing !== undefined && (
        <Suspense fallback={null}>
          <TaskEditor
            key={editing?.id ?? "new"}
            task={editing}
            tags={tags}
            metrics={metrics}
            timezone={tz}
            defaultDate={view === "today" ? new Date().toISOString() : ""}
            onClose={() => setEditing(undefined)}
            onSaved={saved}
          />
        </Suspense>
      )}
      {searchOpen && (
        <Suspense fallback={null}>
          <SearchSheet
            open={searchOpen}
            tasks={tasks}
            journal={journal}
            tags={tags}
            tagItems={searchTagItems}
            timezone={tz}
            now={now}
            onClose={() => setSearchOpen(false)}
            onSelectTask={(t) => setEditing(t)}
            onSelectNote={(note) => {
              setView("journal");
              setJournalEditing(note);
            }}
            onSelectTag={(selectedTag) => {
              setTag(selectedTag);
              if (view === "journal" || view === "tracker") setView("today");
            }}
          />
        </Suspense>
      )}
      {logMetric && (() => {
        const liveMetric =
          data?.metrics.find((m) => m.id === logMetric.id) || logMetric;
        const liveEntries = data?.metricEntries || [];
        const todayRange = trackingRange("day", today);
        const liveStats = metricStats(liveMetric, liveEntries, todayRange, tz, now);
        const latestEntry = normalizeMetricEntries(liveMetric, liveEntries).sort(
          (a, b) =>
            Date.parse(entryTimestamp(b)) - Date.parse(entryTimestamp(a)),
        )[0];
        return (
          <EntryEditor
            key={liveMetric.id}
            metric={liveMetric}
            entry={null}
            timezone={tz}
            currentValue={
              liveMetric.frequency !== "daily"
                ? (liveStats.goalValue ?? liveStats.value ?? null)
                : (liveStats.value ?? null)
            }
            targetValue={liveStats.target ?? liveMetric.goal ?? null}
            lastValue={latestEntry ? latestEntry.value : null}
            onClose={() => setLogMetric(null)}
            onSaved={saved}
          />
        );
      })()}
      {journalEditing && (
        <Suspense fallback={null}>
          <JournalEditor
            key={journalEditing.id}
            entry={journalEditing}
            onClose={() => setJournalEditing(null)}
            onSaved={saved}
          />
        </Suspense>
      )}
      {settings && data && (
        <Suspense fallback={null}>
          <SettingsSheet
            data={data}
            models={aiModels}
            selectedModel={selectedModel}
            onSelectModel={handleSelectModel}
            initialTab={settingsInitialTab}
            onClose={() => {
              setSettings(false);
              setSettingsInitialTab("memories");
            }}
            onOpenTour={() => setTourOpen(true)}
            onSaved={saved}
            onChange={load}
          />
        </Suspense>
      )}
      {tourOpen && (
        <Suspense fallback={null}>
          <AppTourSheet
            onClose={closeTour}
            onSetupApiKey={() => {
              closeTour();
              setSettingsInitialTab("model");
              setSettings(true);
            }}
          />
        </Suspense>
      )}
      {voice.voiceSurface === "orb" && (
        <Suspense fallback={null}>
          <VoiceOrbOverlay
            open={voice.voiceSurface === "orb"}
            mode={voice.voiceMode}
            transcript={voice.voiceTranscript}
            rms={voice.voiceRms}
            onCancel={voice.stopVoice}
            onDone={voice.handleVoiceDone}
            onSend={voice.handleVoiceSend}
          />
        </Suspense>
      )}
    </div>
  );
}
