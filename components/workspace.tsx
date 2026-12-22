"use client";
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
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
import {
  dayKey,
  formatDue,
  fromZonedInput,
  relativeTaskDate,
  safeTimeZone,
  zonedInput,
} from "@/lib/dates";
import { safeMessages } from "@/lib/assistant-contract";
import type {
  AppData,
  Task,
  Journal,
  Message,
} from "@/lib/types";
import { UpcomingCalendar } from "./product/upcoming-calendar";
import { priorityRank, tagColors, taskVisibleOnView } from "@/lib/task-display";
import { TaskEditor, getLinkedTrackerId } from "./product/task-editor";
import { TaskRow } from "./product/task-row";
import { SwipeableTaskRow } from "./ui/swipeable-task-row";
import { VoiceOrbOverlay } from "./ui/voice-orb-overlay";
import "@/app/tracker.css";
import { SearchSheet } from "./product/search-sheet";
import {
  JOURNAL_MOODS,
  JournalEditor,
  JournalEntryBody,
  attachJournalMood,
  type JournalMood,
} from "./product/journal-editor";
import { Reminders } from "./product/reminders";
import { SettingsSheet } from "./product/settings-sheet";
import {
  entryTimestamp,
  isMetricPinned,
  metricStats,
  normalizeMetricEntries,
  trackingRange,
  type Metric,
} from "@/lib/tracking";
import { QuickHabitsStrip } from "./product/quick-habits-strip";
import {
  buildRitualPrompt,
  getDailyRitualMode,
} from "@/lib/proactive-insights";
import { EntryEditor } from "./product/tracker-entry-editor";
import { AnimatedNumber } from "./product/animated-number";
import { ChatDrawer, type AttachedImage } from "./product/chat-drawer";
import { Empty, Reveal } from "./product/primitives";
import { MOTION_DURATION } from "@/lib/motion";
import {
  buildActionSnapshots,
  clearSnapshotStore,
  loadSnapshotStore,
  saveSnapshotStore,
  type AppliedActionSnapshot,
} from "@/lib/action-snapshots";

const HORIZONS = ["all", "7days", "unscheduled"] as const;

const TrackerPanel = lazy(() =>
  import("./product/tracker-panel").then((m) => ({ default: m.TrackerPanel })),
);

const MAX_ATTACHED_MEMORIES = 20;
const MAX_ATTACHED_IMAGES = 4;
const MODEL_STORAGE_KEY = "daydesk:selected-model";

function loadSavedModel(): string {
  if (typeof window === "undefined") return "auto";
  try {
    return window.localStorage.getItem(MODEL_STORAGE_KEY) || "auto";
  } catch {
    return "auto";
  }
}

function createBusyLock() {
  const active = new Set<string>();
  return {
    acquire: (id: string) => {
      if (active.has(id)) return false;
      active.add(id);
      return true;
    },
    release: (id: string) => {
      active.delete(id);
    },
  };
}

function createLoadedTracker() {
  let populated = false;
  return {
    mark: () => {
      populated = true;
    },
    isPopulated: () => populated,
  };
}

type View = "today" | "upcoming" | "tracker" | "journal";
const nav = [
  { id: "today" as View, label: "Today", icon: Sun },
  { id: "upcoming" as View, label: "Upcoming", icon: CalendarDays },
  { id: "tracker" as View, label: "Tracker", icon: ChartNoAxesCombined },
  { id: "journal" as View, label: "Journal", icon: BookOpen },
];

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy selection copy for restricted WebViews.
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function Workspace() {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>("today");
  const [tag, setTag] = useState("");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const [settings, setSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    "memories" | "automations" | "profile" | "model" | "app"
  >("memories");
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
  const [voiceState, setVoiceState] = useState<"idle" | "listening" | "permission_needed">("idle");
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceSurface, setVoiceSurface] = useState<"orb" | "inline" | null>(null);
  const [voiceMode, setVoiceMode] = useState<"listening" | "processing">("listening");
  const [voiceRms, setVoiceRms] = useState(0);
  const [pendingChat, setPendingChat] = useState<Message[]>([]);
  const aiRequest = useRef(false);
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiCancelledRef = useRef(false);
  const lastSentPromptRef = useRef("");
  const voiceActionRef = useRef<"edit" | "cancel">("edit");
  const voiceCommittedRef = useRef("");
  const voiceTranscriptRef = useRef("");
  const orbPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const orbLongPressedRef = useRef(false);
  const [beginWorkspaceLoad] = useState(createLatestRequest);
  const [busyLock] = useState(createBusyLock);
  const [workspaceLoaded] = useState(createLoadedTracker);
  const confirmClearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const promptFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const regenSpinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const catCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamRafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const pendingStreamTextRef = useRef("");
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
  const [aiProgress, setAiProgress] = useState(false);
  const [journalDraft, setJournalDraft] = useState("");
  const [journalMood, setJournalMood] = useState<JournalMood | null>(null);
  const [journalBusy, setJournalBusy] = useState(false);
  const [sort, setSort] = useState("due");
  const [now, setNow] = useState(new Date());
  const bottom = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [journalEditing, setJournalEditing] = useState<Journal | null>(null);
  const [journalFilter, setJournalFilter] = useState("");
  const [horizon, setHorizon] = useState<"all" | "7days" | "unscheduled">("all");
  const [horizonDir, setHorizonDir] = useState<"left" | "right">("right");
  const [catPickerClosing, setCatPickerClosing] = useState(false);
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
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const pendingLogMetricIdRef = useRef<string | null>(null);
  const metricsRef = useRef<Metric[]>([]);
  const startVoiceRef = useRef<(surface?: "orb" | "inline") => void>(() => {});
  const [newTrackerTrigger, setNewTrackerTrigger] = useState(0);
  const [logMetric, setLogMetric] = useState<Metric | null>(null);
  const [triagingOverdue, setTriagingOverdue] = useState(false);
  const [recovery] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("recovery") === "1",
  );
  useEffect(() => initGlobalHaptics(), []);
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
      if (orbPressTimerRef.current) clearTimeout(orbPressTimerRef.current);
      if (streamRafRef.current !== null)
        cancelAnimationFrame(streamRafRef.current);
      if (scrollRafRef.current !== null)
        cancelAnimationFrame(scrollRafRef.current);
    };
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
  const tasks = data?.tasks || [];
  const tags = useMemo(
    () =>
      Array.from(
        new Set((data?.tasks || []).map((t) => t.tag).filter(Boolean)),
      ).sort(),
    [data?.tasks],
  );
  const tagColorMap = useMemo(
    () => new Map(tags.map((t) => [t, tagColors(t, tags)])),
    [tags],
  );
  const pendingTagCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of data?.tasks || []) {
      if (!task.done && task.tag) {
        counts.set(task.tag, (counts.get(task.tag) || 0) + 1);
      }
    }
    return counts;
  }, [data?.tasks]);
  const todayTasks = tasks.filter(
    (t) => t.due_at && dayKey(t.due_at, tz) === today,
  );
  const completed = todayTasks.filter((t) => t.done).length;
  const pending = todayTasks.filter((t) => !t.done).length;
  const selected = tasks.filter((task) =>
    taskVisibleOnView(
      view,
      task.due_at ? dayKey(task.due_at, tz) : "",
      !!task.done,
      today,
      calendarDate,
    ),
  );
  const filtered = selected
    .filter(
      (t) =>
        (!tag || t.tag === tag) &&
        (!query ||
          `${t.title} ${t.tag} ${t.notes}`
            .toLowerCase()
            .includes(query.toLowerCase())),
    )
    .sort((a, b) =>
      sort === "priority"
        ? priorityRank(a.priority) - priorityRank(b.priority) ||
          (a.due_at || "z").localeCompare(b.due_at || "z")
        : sort === "newest"
          ? b.created_at.localeCompare(a.created_at) ||
            (a.due_at || "z").localeCompare(b.due_at || "z")
          : (a.due_at || "z").localeCompare(b.due_at || "z") ||
            priorityRank(a.priority) - priorityRank(b.priority),
    );
  const visibleTasks = filtered;
  const overdueTasks = selected.filter(
    (t) => !t.done && t.due_at && dayKey(t.due_at, tz) < today,
  );
  const overdueCount = overdueTasks.length;
  const ritualMode = getDailyRitualMode(now, tz);
  const ritualDismissKey = `daydesk_ritual_dismissed_${today}_${ritualMode}`;
  const [dismissedRitualKeys, setDismissedRitualKeys] = useState<string[]>(() => []);
  const ritualDismissed = (() => {
    if (dismissedRitualKeys.includes(ritualDismissKey)) return true;
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(ritualDismissKey) === "1";
    } catch {
      return false;
    }
  })();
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
  const triggerRitualBrief = useCallback(() => {
    haptic("light");
    const openTodayList = todayTasks.filter((t) => !t.done);
    const completedTodayList = todayTasks.filter((t) => !!t.done);
    const promptText = buildRitualPrompt(ritualMode, {
      date: today,
      openToday: openTodayList,
      completedToday: completedTodayList,
      overdue: overdueTasks,
      metrics: data?.metrics || [],
      entries: data?.metricEntries || [],
      timezone: tz,
      now,
    });
    sendPromptImmediately(promptText);
  }, [data?.metricEntries, data?.metrics, now, overdueTasks, ritualMode, today, todayTasks, tz]);
  const activeTodayTasks = visibleTasks.filter((t) => !t.done);
  const completedTodayTasks = visibleTasks.filter((t) => !!t.done);
  const todayGroups = (() => {
    const map = new Map<
      string,
      { key: string; label: string; overdue: boolean; items: Task[] }
    >();
    if (sort === "newest") {
      return activeTodayTasks.length
        ? [{ key: "__newest__", label: "Newest first", overdue: false, items: activeTodayTasks }]
        : [];
    }
    if (sort === "priority") {
      const labels: Record<Task["priority"], string> = {
        high: "High priority",
        normal: "Medium priority",
        low: "Low priority",
      };
      for (const task of activeTodayTasks) {
        const key = task.priority;
        const existing = map.get(key);
        if (existing) existing.items.push(task);
        else map.set(key, { key, label: labels[key], overdue: false, items: [task] });
      }
      return [...map.values()];
    }
    for (const task of activeTodayTasks) {
      const overdue = !!(
        task.due_at &&
        !task.done &&
        dayKey(task.due_at, tz) < today
      );
      const label = task.due_at
        ? `${overdue ? "Overdue · " : ""}${relativeTaskDate(task.due_at, tz, false, now)}`
        : "";
      const key = label || "__anytime__";
      const existing = map.get(key);
      if (existing) {
        existing.items.push(task);
      } else {
        map.set(key, { key, label, overdue, items: [task] });
      }
    }
    return [...map.values()];
  })();
  const upcomingVisibleTasks =
    view !== "upcoming" || calendarDate
      ? visibleTasks
      : horizon === "unscheduled"
        ? visibleTasks.filter((t) => !t.due_at)
        : horizon === "7days"
          ? (() => {
              const limitDate = new Date(now.getTime() + 7 * 86400000);
              const limitKey = dayKey(limitDate, tz);
              return visibleTasks.filter(
                (t) => t.due_at && dayKey(t.due_at, tz) <= limitKey,
              );
            })()
          : visibleTasks;
  const upcomingGroups = (() => {
    const map = new Map<string, { label: string; relative: string; items: Task[] }>();
    const todayMs = Date.parse(`${today}T00:00:00Z`);
    for (const task of upcomingVisibleTasks) {
      const dateStr = task.due_at ? dayKey(task.due_at, tz) : "";
      const label = task.due_at
        ? new Intl.DateTimeFormat("en", {
            timeZone: tz,
            weekday: "long",
            month: "long",
            day: "numeric",
          }).format(new Date(task.due_at))
        : "No date";
      let relative = "";
      if (dateStr) {
        const diff = Math.round(
          (Date.parse(`${dateStr}T00:00:00Z`) - todayMs) / 86400000,
        );
        if (diff === 0) relative = "Today";
        else if (diff === 1) relative = "Tomorrow";
        else if (diff === -1) relative = "Yesterday";
        else if (diff > 1 && diff <= 14) relative = `In ${diff} days`;
      }
      const existing = map.get(label);
      if (existing) existing.items.push(task);
      else map.set(label, { label, relative, items: [task] });
    }
    return Array.from(map.values());
  })();
  const filteredJournal = (() => {
    const q = journalFilter.trim().toLowerCase();
    const list = data?.journal || [];
    if (!q) return list;
    return list.filter(
      (entry) =>
        entry.body.toLowerCase().includes(q) ||
        (entry.summary || "").toLowerCase().includes(q),
    );
  })();
  const progress = todayTasks.length
    ? Math.round((completed / todayTasks.length) * 100)
    : 0;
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
      if (busyIds.has(task.id) || !startBusy(task.id)) return;
      try {
        await api(`tasks/${task.id}`, "PATCH", { done: !task.done });
        const completing = !task.done;
        if (completing) haptic("success");
        await load();
        const linkedMetricId = completing ? getLinkedTrackerId(task.id) : "";
        const linkedMetric = linkedMetricId
          ? data?.metrics?.find((m) => m.id === linkedMetricId) || null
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
    [busyIds, data?.metrics, load, startBusy, stopBusy],
  );
  const snoozeToTomorrow = useCallback(
    async (task: Task) => {
      if (busyIds.has(task.id) || !startBusy(task.id)) return;
      const previousDue = task.due_at;
      const wasDone = !!task.done;
      const [y, m, d] = today.split("-").map(Number);
      const tmr = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1));
      const tmrYmd = `${String(tmr.getUTCFullYear()).padStart(4, "0")}-${String(tmr.getUTCMonth() + 1).padStart(2, "0")}-${String(tmr.getUTCDate()).padStart(2, "0")}`;
      const existingLocal = task.due_at ? zonedInput(task.due_at, tz) : "";
      const existingDay = existingLocal.length >= 10 ? existingLocal.slice(0, 10) : "";
      const hhmm =
        existingLocal.length >= 16 ? existingLocal.slice(11, 16) : "09:00";

      let targetYmd = tmrYmd;
      let pushedForward = false;
      if (existingDay && existingDay >= tmrYmd) {
        const [ey, em, ed] = existingDay.split("-").map(Number);
        const plusOne = new Date(Date.UTC(ey, (em || 1) - 1, (ed || 1) + 1));
        targetYmd = `${String(plusOne.getUTCFullYear()).padStart(4, "0")}-${String(plusOne.getUTCMonth() + 1).padStart(2, "0")}-${String(plusOne.getUTCDate()).padStart(2, "0")}`;
        pushedForward = true;
      }

      const nextDueAt = fromZonedInput(`${targetYmd}T${hhmm}`, tz);
      if (!nextDueAt) {
        stopBusy(task.id);
        return;
      }

      const formattedTarget = new Date(`${targetYmd}T12:00:00Z`).toLocaleDateString(
        "en-US",
        { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" },
      );
      const toastLabel = pushedForward
        ? `Moved to ${formattedTarget}`
        : "Moved to Tomorrow";

      try {
        await api(`tasks/${task.id}`, "PATCH", {
          due_at: nextDueAt,
          ...(wasDone ? { done: false } : {}),
        });
        await load();
        toast.success(toastLabel, {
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
    [busyIds, load, startBusy, stopBusy, today, tz],
  );
  const triageOverdueToToday = useCallback(async () => {
    if (triagingOverdue || !overdueTasks.length) return;
    setTriagingOverdue(true);
    try {
      const updates = overdueTasks
        .map((task) => {
          const existingLocal = task.due_at ? zonedInput(task.due_at, tz) : "";
          const hhmm =
            existingLocal.length >= 16 ? existingLocal.slice(11, 16) : "09:00";
          const nextDueAt = fromZonedInput(`${today}T${hhmm}`, tz);
          return nextDueAt ? { id: task.id, due_at: nextDueAt } : null;
        })
        .filter((item): item is { id: string; due_at: string } => item !== null);
      await Promise.all(
        updates.map((u) => api(`tasks/${u.id}`, "PATCH", { due_at: u.due_at })),
      );
      haptic("success");
      await load();
      toast.success(
        `Moved ${updates.length} overdue ${updates.length === 1 ? "task" : "tasks"} to Today`,
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTriagingOverdue(false);
    }
  }, [load, overdueTasks, today, triagingOverdue, tz]);
  function changeView(v: View) {
    haptic("light");
    setView(v);
    setCalendarDate("");
    setTag("");
    setQuery("");
  }
  function startPrompt(value: string) {
    setPrompt(value);
    setAiOpen(true);
    if (promptFocusTimer.current) clearTimeout(promptFocusTimer.current);
    promptFocusTimer.current = setTimeout(() => {
      promptFocusTimer.current = null;
      promptRef.current?.focus();
    }, 50);
  }
  function sendPromptImmediately(value: string) {
    setAiOpen(true);
    if (!data?.aiConfigured || aiRequest.current || clearingAi || aiBusy) {
      startPrompt(value);
      return;
    }
    setTimeout(() => {
      void sendPromptTextRef.current(value);
    }, 0);
  }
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

  useEffect(() => {
    const openSharedText = (raw: string | null | undefined) => {
      const sharedText = raw?.trim();
      if (!sharedText) return;
      const prefill = `Turn this shared note into a task, journal entry, or tracker log:\n\n${sharedText}`;
      setPrompt(prefill);
      setAiOpen(true);
      if (promptFocusTimer.current) clearTimeout(promptFocusTimer.current);
      promptFocusTimer.current = setTimeout(() => {
        promptFocusTimer.current = null;
        promptRef.current?.focus();
      }, 60);
    };

    const handleWidgetAction = (raw: string | null | undefined) => {
      const trimmed = raw?.trim();
      if (!trimmed) return;
      let action = trimmed;
      let metricId = "";
      if (trimmed.startsWith("{")) {
        try {
          const parsed = JSON.parse(trimmed) as {
            action?: unknown;
            metricId?: unknown;
          };
          if (typeof parsed.action === "string") action = parsed.action;
          if (typeof parsed.metricId === "string") metricId = parsed.metricId;
        } catch {
          // Treat as raw action name
        }
      }
      if (action === "open_today") {
        setView("today");
      } else if (action === "open_tracker") {
        setView("tracker");
      } else if (action === "new_task") {
        setView("today");
        setEditing(null);
      } else if (action === "new_tracker") {
        setView("tracker");
        setNewTrackerTrigger((n) => n + 1);
      } else if (action === "open_ai") {
        void load();
        setAiOpen(true);
        if (promptFocusTimer.current) clearTimeout(promptFocusTimer.current);
        promptFocusTimer.current = setTimeout(() => {
          promptFocusTimer.current = null;
          promptRef.current?.focus();
        }, 60);
      } else if (action === "voice_orb") {
        startVoiceRef.current("orb");
      } else if (action === "log_metric" && metricId) {
        setView("tracker");
        const match = metricsRef.current.find((m) => m.id === metricId);
        if (match) {
          pendingLogMetricIdRef.current = null;
          setLogMetric(match);
        } else {
          pendingLogMetricIdRef.current = metricId;
        }
      }
    };

    if (typeof window !== "undefined") {
      const pendingShared = window.AndroidBridge?.consumePendingShare?.();
      if (pendingShared) openSharedText(pendingShared);
      const pendingWidgetAction =
        window.AndroidBridge?.consumePendingWidgetAction?.();
      if (pendingWidgetAction) handleWidgetAction(pendingWidgetAction);
    }

    const onShare = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      openSharedText(detail?.text);
    };
    const onWidgetAction = (event: Event) => {
      const action = (event as CustomEvent<string>).detail;
      handleWidgetAction(action);
    };
    const onRefresh = () => {
      void load();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };
    const syncVoiceTranscript = (committed: string, partial: string) => {
      const combined = [committed.trim(), partial.trim()].filter(Boolean).join(" ");
      voiceTranscriptRef.current = combined;
      setVoiceTranscript(combined);
    };
    const onVoice = (event: Event) => {
      const detail = (event as CustomEvent<{ state?: string; text?: string }>).detail;
      const state = detail?.state || "";
      const text = (detail?.text || "").trim();
      if (state === "listening") {
        setVoiceState("listening");
        setVoiceMode("listening");
        setVoiceRms(0);
      } else if (state === "partial") {
        setVoiceState("listening");
        setVoiceMode("listening");
        syncVoiceTranscript(voiceCommittedRef.current, text);
      } else if (state === "segment") {
        setVoiceState("listening");
        setVoiceMode("listening");
        if (text) {
          voiceCommittedRef.current = voiceCommittedRef.current.trim()
            ? `${voiceCommittedRef.current.trim()} ${text}`
            : text;
          syncVoiceTranscript(voiceCommittedRef.current, "");
        }
      } else if (state === "final") {
        if (voiceActionRef.current === "cancel") {
          voiceActionRef.current = "edit";
          setVoiceState("idle");
          setVoiceSurface(null);
          setVoiceRms(0);
          voiceCommittedRef.current = "";
          voiceTranscriptRef.current = "";
          setVoiceTranscript("");
        } else if (text) {
          voiceCommittedRef.current = voiceCommittedRef.current.trim()
            ? `${voiceCommittedRef.current.trim()} ${text}`
            : text;
          syncVoiceTranscript(voiceCommittedRef.current, "");
        }
      } else if (state === "permission_needed") {
        voiceActionRef.current = "edit";
        setVoiceState("idle");
        setVoiceSurface(null);
        setVoiceRms(0);
        voiceCommittedRef.current = "";
        voiceTranscriptRef.current = "";
        setVoiceTranscript("");
        toast.info("Allow microphone permission to use voice input.");
      } else if (state === "error") {
        voiceActionRef.current = "edit";
        setVoiceState("idle");
        setVoiceSurface(null);
        setVoiceRms(0);
        voiceCommittedRef.current = "";
        voiceTranscriptRef.current = "";
        setVoiceTranscript("");
        if (text) toast.error(text);
      } else if (state === "ended") {
        setVoiceState("idle");
        setVoiceRms(0);
        setVoiceMode((prev) => (prev === "listening" ? "processing" : prev));
      }
    };
    const onVoiceRms = (event: Event) => {
      const level = (event as CustomEvent<{ level?: number }>).detail?.level;
      const next =
        typeof level === "number" && Number.isFinite(level)
          ? Math.max(0, Math.min(1, level))
          : 0;
      setVoiceRms(next);
    };

    window.addEventListener("daydesk:share", onShare);
    window.addEventListener("daydesk:widget-action", onWidgetAction);
    window.addEventListener("daydesk:refresh", onRefresh);
    window.addEventListener("daydesk:voice", onVoice);
    window.addEventListener("daydesk:voice-rms", onVoiceRms);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("daydesk:share", onShare);
      window.removeEventListener("daydesk:widget-action", onWidgetAction);
      window.removeEventListener("daydesk:refresh", onRefresh);
      window.removeEventListener("daydesk:voice", onVoice);
      window.removeEventListener("daydesk:voice-rms", onVoiceRms);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);

  const stopPrompt = useCallback(() => {
    const wasBusy = aiRequest.current;
    const cancelledText = wasBusy ? lastSentPromptRef.current.trim() : "";
    lastSentPromptRef.current = "";
    aiCancelledRef.current = true;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    cancelActiveAssistant();
    if (streamRafRef.current !== null) {
      cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = null;
    }
    streamChannel.finish();
    pendingStreamTextRef.current = "";
    setPendingChat([]);
    setAiError("");
    setAiProgress(false);
    aiRequest.current = false;
    setAiBusy(false);
    if (cancelledText) {
      setPrompt((prev) => (prev.trim() ? prev : cancelledText));
    }
  }, [streamChannel]);

  const startVoice = useCallback((surface: "orb" | "inline" = "orb") => {
    if (!window.AndroidBridge?.startVoiceInput) {
      toast.info("Voice input is available in the Android app.");
      return;
    }
    voiceActionRef.current = "edit";
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    setVoiceRms(0);
    setVoiceMode("listening");
    setVoiceState("listening");
    setVoiceSurface(surface);
    window.AndroidBridge.startVoiceInput();
  }, []);

  useEffect(() => {
    startVoiceRef.current = startVoice;
  }, [startVoice]);

  useEffect(() => {
    const metrics = data?.metrics || [];
    metricsRef.current = metrics;
    const pendingId = pendingLogMetricIdRef.current;
    if (!pendingId || !metrics.length) return;
    const match = metrics.find((m) => m.id === pendingId);
    if (match) {
      pendingLogMetricIdRef.current = null;
      setLogMetric(match);
    }
  }, [data?.metrics]);

  const stopVoice = useCallback(() => {
    voiceActionRef.current = "cancel";
    window.AndroidBridge?.stopVoiceInput?.();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
  }, []);

  const handleVoiceDone = useCallback(() => {
    const text = voiceTranscriptRef.current.trim();
    voiceActionRef.current = "cancel";
    window.AndroidBridge?.stopVoiceInput?.();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    if (text) {
      setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
      setAiOpen(true);
      if (promptFocusTimer.current) clearTimeout(promptFocusTimer.current);
      promptFocusTimer.current = setTimeout(() => {
        promptFocusTimer.current = null;
        promptRef.current?.focus();
      }, 80);
    }
  }, []);

  const handleVoiceSend = useCallback(() => {
    const text = voiceTranscriptRef.current.trim();
    voiceActionRef.current = "cancel";
    window.AndroidBridge?.stopVoiceInput?.();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    if (!text) return;
    setAiOpen(true);
    if (!aiRequest.current && !clearingAi && !aiBusy && data?.aiConfigured) {
      void sendPromptTextRef.current(text);
    } else {
      setPrompt((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
    }
  }, [aiBusy, clearingAi, data?.aiConfigured]);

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
    const displayText = trimmed || `Attached ${imagesToSend.length} photo${imagesToSend.length === 1 ? "" : "s"}`;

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
    pendingStreamTextRef.current = "";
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
          pendingStreamTextRef.current = content;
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
        setThinkingByMessageId((prev) => ({ ...prev, [result.id]: streamedThinking }));
      }
      if (streamRafRef.current !== null) {
        cancelAnimationFrame(streamRafRef.current);
        streamRafRef.current = null;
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
      if (streamRafRef.current !== null) {
        cancelAnimationFrame(streamRafRef.current);
        streamRafRef.current = null;
      }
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
      pendingStreamTextRef.current = "";
      aiRequest.current = false;
      setAiBusy(false);
    }
  }
  useEffect(() => {
    sendPromptTextRef.current = sendPromptText;
  });
  function sendPrompt(e?: React.FormEvent) {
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
  const handleRegenerateReply = useCallback(
    (id: string, userText: string) => {
      if (aiRequest.current) return;
      setRegenId(id);
      if (regenSpinTimer.current) clearTimeout(regenSpinTimer.current);
      regenSpinTimer.current = setTimeout(() => {
        regenSpinTimer.current = null;
        setRegenId((current) => (current === id ? null : current));
      }, MOTION_DURATION.regenerateSpin);
      void sendPromptTextRef.current(userText);
    },
    [],
  );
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
      if (busyIds.has(id) || !startBusy(id)) return;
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
    [busyIds, data, saved, startBusy, stopBusy, today, tz],
  );
  async function saveJournal(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = journalDraft.trim();
    if (!trimmed || journalBusy) return;
    setJournalBusy(true);
    try {
      const payload = attachJournalMood(trimmed, journalMood);
      await api("journal", "POST", { body: payload });
      setJournalDraft("");
      setJournalMood(null);
      await saved("Thought saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setJournalBusy(false);
    }
  }
  async function addUpcomingTask(e: React.FormEvent) {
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
      await saved("Task added");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUpBusy(false);
    }
  }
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
      <aside className="sidebar" aria-label="Workspace navigation">
        <button
          type="button"
          className="sb-search"
          onClick={() => setSearchOpen(true)}
        >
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
              onClick={() => changeView(item.id)}
            >
              <item.icon size={16} />
              <span className="sb-item-label">{item.label}</span>
              {item.id === "today" && pending > 0 && (
                <span className="sb-badge">{pending}</span>
              )}
              {item.id === "tracker" && (
                <span className="sb-count">{data?.metrics?.length || 0}</span>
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
                  onClick={() => {
                    setTag((current) => (current === t ? "" : t));
                    if (view !== "today" && view !== "upcoming") {
                      setCalendarDate("");
                      setView("upcoming");
                    }
                  }}
                >
                  <span
                    className="sb-dot"
                    style={{
                      background: colors?.["--tag-color"] || "#0d9488",
                    }}
                    aria-hidden="true"
                  />
                  <span className="sb-item-label">{t}</span>
                  <span className="sb-count">
                    {pendingTagCounts.get(t) || 0}
                  </span>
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
            onClick={() => {
              setAiOpen(true);
            }}
          >
            <Sparkles size={16} />
            <span>AI companion</span>
          </button>

          <button
            type="button"
            className="sb-profile-btn"
            aria-label="Open Workspace & Memories settings"
            onClick={() => setSettings(true)}
          >
            <span className="sb-avatar">
              {data?.profile.name?.slice(0, 1).toUpperCase() || "S"}
            </span>
            <span className="sb-profile-meta">
              <span className="sb-profile-name">
                {data?.profile.name || "Your workspace"}
              </span>
              <span className="sb-profile-sub">
                {data?.memories?.length || 0}{" "}
                {(data?.memories?.length || 0) === 1 ? "memory" : "memories"} ·
                Settings
              </span>
            </span>
            <Settings className="sb-gear" size={16} />
          </button>
        </div>
      </aside>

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
                    setSearchOpen(true);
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
                    setSettings(true);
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
                    if (id !== horizon) {
                      setHorizonDir(
                        HORIZONS.indexOf(id) > HORIZONS.indexOf(horizon)
                          ? "right"
                          : "left",
                      );
                      setHorizon(id);
                    }
                    if (id === "unscheduled") {
                      setUpCalOpen(false);
                      setCalendarDate("");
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
                        onClick={() => setCalendarDate("")}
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
                          onClick={() => setTag("")}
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
                                setTag("");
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
                                  setTag(active ? "" : t);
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
                onClick={() =>
                  setSort((s) =>
                    s === "due" ? "priority" : s === "priority" ? "newest" : "due",
                  )
                }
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
                      <label
                        className="up-field-label"
                        htmlFor="up-draft-notes"
                      >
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
                  <UpcomingCalendar
                    tasks={tasks.filter((task) => !tag || task.tag === tag)}
                    timezone={tz}
                    today={today}
                    selected={calendarDate}
                    onSelect={(d) => {
                      setCalendarDate(d);
                      setUpTagMenuOpen(false);
                    }}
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
                        <span className="up-day-count">
                          {group.items.length}
                        </span>
                      </div>
                      <div className="up-day-list">
                        {group.items.map((task) => (
                          <SwipeableTaskRow
                            key={task.id}
                            done={!!task.done}
                            disabled={busyIds.has(task.id)}
                            onSwipeComplete={() => toggle(task)}
                            onSwipeSnooze={() => snoozeToTomorrow(task)}
                          >
                            <TaskRow
                              task={task}
                              tags={tags}
                              timezone={tz}
                              busy={busyIds.has(task.id)}
                              onToggle={() => toggle(task)}
                              onEdit={() => setEditing(task)}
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
                      query || tag
                        ? "No matching tasks"
                        : calendarDate
                          ? "No tasks on this date"
                          : "No upcoming tasks"
                    }
                  >
                    {query || tag
                      ? "Try another search or clear your filter."
                      : "Add a task above or choose another date."}
                  </Empty>
                )}
              </div>
            </div>
          </div>
        </section>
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
                  metrics={data?.metrics || []}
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
                        setSearchOpen(true);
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
                        setSettings(true);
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
                              startPrompt(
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
                              sendPromptImmediately(
                                `Extract any concrete follow-up tasks (reminders/next steps mentioned) and/or tracker log entries (matching my existing trackers) from this journal entry as reviewable Proposal Cards. Do NOT create a duplicate journal entry.\n\n${entry.body.slice(0, 5000)}`,
                              )
                            }
                          >
                            Extract actions
                            <Sparkles size={13} />
                          </button>
                          <button
                            className="text-button"
                            onClick={() => setJournalEditing(entry)}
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
            ) : (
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
                        setSearchOpen(true);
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
                        setSettings(true);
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
                        setEditing(null);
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
                        {todayTasks.length})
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
                        className={`progress-fill ${progress === 100 && todayTasks.length > 0 ? "complete" : ""}`}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>

                  <QuickHabitsStrip
                    metrics={(data?.metrics || []).filter(isMetricPinned)}
                    onLog={(m) => setLogMetric(m)}
                  />

                  {!ritualDismissed && (
                    <div className="ritual-pill-row">
                      <button
                        type="button"
                        className="ritual-pill-main"
                        onClick={triggerRitualBrief}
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
                        onClick={dismissRitual}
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
                      onClick={() => void triageOverdueToToday()}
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
                    <div
                      className={`filter-control-group ${tag ? "is-filtered" : ""}`}
                    >
                      <button
                        type="button"
                        className="filter-trigger-btn"
                        aria-haspopup="dialog"
                        aria-expanded={catPickerOpen}
                        onClick={() => {
                          haptic("light");
                          setCatPickerOpen(true);
                        }}
                      >
                        {tag ? (
                          <>
                            <span
                              className="cat-dot"
                              style={{
                                background:
                                  tagColorMap.get(tag)?.["--tag-color"] ||
                                  "#22c55e",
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
                        <ChevronRight
                          size={13}
                          style={{ transform: "rotate(90deg)" }}
                        />
                      </button>
                      {tag && (
                        <button
                          type="button"
                          className="filter-clear-btn"
                          aria-label="Clear category filter"
                          onClick={() => setTag("")}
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
                          setSort((s) =>
                            s === "due"
                              ? "priority"
                              : s === "priority"
                                ? "newest"
                                : "due",
                          );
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

                <section
                  className="today-scroll-list"
                  aria-label="Tasks"
                >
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
                                  onSwipeComplete={() => toggle(task)}
                                  onSwipeSnooze={() => snoozeToTomorrow(task)}
                                >
                                  <TaskRow
                                    task={task}
                                    tags={tags}
                                    timezone={tz}
                                    busy={busyIds.has(task.id)}
                                    hideTime={sort === "due"}
                                    onToggle={() => toggle(task)}
                                    onEdit={() => setEditing(task)}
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
                          heading={
                            query || tag
                              ? "No matching tasks"
                              : "All clear for today"
                          }
                        >
                          {query || tag
                            ? "Try another search or clear your filter."
                            : "Tap + above to capture what needs doing."}
                        </Empty>
                      </div>
                    )}
                  </div>

                  {completedTodayTasks.length > 0 && (
                    <div className="completed-group">
                      <div className="completed-toggle">
                        <span>
                          Completed today ({completedTodayTasks.length})
                        </span>
                      </div>
                      <div className="completed-surface">
                        {completedTodayTasks.map((task) => (
                          <SwipeableTaskRow
                            key={task.id}
                            done={!!task.done}
                            disabled={busyIds.has(task.id)}
                            onSwipeComplete={() => toggle(task)}
                            onSwipeSnooze={() => snoozeToTomorrow(task)}
                          >
                            <TaskRow
                              task={task}
                              tags={tags}
                              timezone={tz}
                              busy={busyIds.has(task.id)}
                              onToggle={() => toggle(task)}
                              onEdit={() => setEditing(task)}
                            />
                          </SwipeableTaskRow>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </>
            )}
          </Reveal>
        </main>
      )}

      {aiOpen && (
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
          voiceState={voiceState}
          voiceSurface={voiceSurface}
          voiceTranscript={voiceTranscript}
          voiceRms={voiceRms}
          onStartVoice={() => startVoice("inline")}
          onStopVoice={stopVoice}
          onVoiceDone={handleVoiceDone}
          onVoiceSend={handleVoiceSend}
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
                            background:
                              colors?.["--tag-color"] || "#0d9488",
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
          onPointerDown={() => {
            orbLongPressedRef.current = false;
            if (orbPressTimerRef.current) clearTimeout(orbPressTimerRef.current);
            orbPressTimerRef.current = setTimeout(() => {
              orbPressTimerRef.current = null;
              orbLongPressedRef.current = true;
              haptic("medium");
              startVoice("orb");
            }, 350);
          }}
          onPointerUp={() => {
            if (orbPressTimerRef.current) {
              clearTimeout(orbPressTimerRef.current);
              orbPressTimerRef.current = null;
            }
          }}
          onPointerLeave={() => {
            if (orbPressTimerRef.current) {
              clearTimeout(orbPressTimerRef.current);
              orbPressTimerRef.current = null;
            }
          }}
          onPointerCancel={() => {
            if (orbPressTimerRef.current) {
              clearTimeout(orbPressTimerRef.current);
              orbPressTimerRef.current = null;
            }
          }}
          onClick={() => {
            if (orbLongPressedRef.current) {
              orbLongPressedRef.current = false;
              return;
            }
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
        <TaskEditor
          key={editing?.id ?? "new"}
          task={editing}
          tags={tags}
          metrics={data?.metrics || []}
          timezone={tz}
          defaultDate={view === "today" ? new Date().toISOString() : ""}
          onClose={() => setEditing(undefined)}
          onSaved={saved}
        />
      )}
      <SearchSheet
        open={searchOpen}
        tasks={tasks}
        journal={data?.journal || []}
        tags={tags}
        tagItems={tags.map((name) => ({
          id: name,
          name,
          count: tasks.filter((t) => t.tag === name).length,
        }))}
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
      {logMetric && (() => {
        const liveMetric =
          data?.metrics.find((m) => m.id === logMetric.id) ||
          logMetric;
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
        <JournalEditor
          key={journalEditing.id}
          entry={journalEditing}
          onClose={() => setJournalEditing(null)}
          onSaved={saved}
        />
      )}
      {settings && data && (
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
          onSaved={saved}
          onChange={load}
        />
      )}
      <VoiceOrbOverlay
        open={voiceSurface === "orb"}
        mode={voiceMode}
        transcript={voiceTranscript}
        rms={voiceRms}
        onCancel={stopVoice}
        onDone={handleVoiceDone}
        onSend={handleVoiceSend}
      />
    </div>
  );
}
