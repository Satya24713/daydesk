"use client";
import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  lazy,
  Suspense,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  RefreshCw,
  X,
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
import { dayKey, safeTimeZone } from "@/lib/dates";
import { safeMessages } from "@/lib/assistant-contract";
import type { AppData, Task, Journal, Message } from "@/lib/types";
import { getLinkedTrackerId, setLinkedTrackerId } from "@/lib/task-tracker-links";
import "@/app/tracker.css";
import "@/app/journal.css";
import { Reminders } from "./product/reminders";
import {
  entryTimestamp,
  isMetricPinned,
  metricStats,
  normalizeMetricEntries,
  trackingRange,
  type Metric,
} from "@/lib/tracking";
import { buildRitualPrompt, getDailyRitualMode } from "@/lib/proactive-insights";
import { EntryEditor } from "./product/tracker-entry-editor";
import type { AttachedImage } from "./product/chat-drawer";
import { Reveal } from "./product/primitives";
import { AiOrbLogo } from "./ui/ai-orb-logo";
import { PanelErrorBoundary } from "./product/workspace-error-boundary";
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
  filterUpcomingTasks,
  groupTodayTasks,
  groupUpcomingTasks,
  loadSavedModel,
  type Horizon,
  type View,
} from "@/lib/workspace-helpers";
import { useVoiceSession } from "@/lib/use-voice-session";
import { useNativeEvents } from "@/lib/use-native-events";
import { prefetchAutomationsAndNotifications } from "@/lib/automations-cache";
import type { SearchScope } from "@/lib/search-index";
import { LaunchSplash } from "./ui/launch-splash";
import { WORKSPACE_NAV } from "./views/view-types";
import { WorkspaceSidebar } from "./views/workspace-sidebar";
import { UpcomingView } from "./views/upcoming-view";
import { JournalView } from "./views/journal-view";
import { TodayView } from "./views/today-view";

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

let splashPrewarmTriggered = false;
function prewarmDuringSplash() {
  if (typeof window === "undefined" || splashPrewarmTriggered) return;
  splashPrewarmTriggered = true;
  void Promise.allSettled([
    import("@/components/product/tracker-panel"),
    import("@/components/product/settings-sheet"),
    import("@/components/product/automations-settings"),
    import("@/components/product/search-sheet"),
    import("@/components/product/task-editor"),
    import("@/components/product/chat-drawer"),
    import("@/components/product/upcoming-calendar"),
    import("@/components/product/journal-editor"),
  ]);
  prefetchAutomationsAndNotifications();
}

export default function Workspace() {
  const [data, setData] = useState<AppData | null>(null);
  const dataRef = useRef<AppData | null>(data);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>("today");
  const [tag, setTag] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchInitialScope, setSearchInitialScope] = useState<SearchScope>("all");
  const [splashSkipped, setSplashSkipped] = useState(false);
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
  const lastSentImagesRef = useRef<AttachedImage[]>([]);
  const lastSentMemoriesRef = useRef<string[]>([]);
  const [beginWorkspaceLoad] = useState(createLatestRequest);
  const [busyLock] = useState(createBusyLock);
  const [workspaceLoaded] = useState(createLoadedTracker);
  const archiveLoadingRef = useRef(false);
  const archiveDoneRef = useRef(false);
  const archivedTaskCountRef = useRef(0);
  const truncatingRef = useRef(false);
  const confirmClearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const promptFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const regenSpinTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const catCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const sendPromptTextRef = useRef<
    (rawText: string, options?: { memoryIds?: string[]; isResend?: boolean; isFirstMessage?: boolean }) => Promise<void>
  >(async () => {});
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
    prewarmDuringSplash();
  }, []);
  useEffect(() => {
    if (data) workspaceLoaded.mark();
  }, [data, workspaceLoaded]);
  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
      aiAbortRef.current = null;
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

  const loadAllArchivedTasks = useCallback(async (knownArchivedCount?: number) => {
    if (archiveLoadingRef.current || archiveDoneRef.current) return;
    const count = knownArchivedCount ?? archivedTaskCountRef.current;
    if (count <= 0) {
      archiveDoneRef.current = true;
      return;
    }
    archiveLoadingRef.current = true;
    try {
      const archived: Task[] = [];
      let before = "";
      for (let page = 0; page < 10; page++) {
        const qs = before
          ? `tasks/archive?before=${encodeURIComponent(before)}&limit=200`
          : "tasks/archive?limit=200";
        const batch = await api<Task[]>(qs);
        if (!Array.isArray(batch) || batch.length === 0) break;
        archived.push(...batch);
        if (batch.length < 200) break;
        const last = batch[batch.length - 1];
        const nextBefore = last.completed_at || last.updated_at || last.created_at;
        if (!nextBefore || nextBefore === before) break;
        before = nextBefore;
      }
      archiveDoneRef.current = true;
      archivedTaskCountRef.current = 0;
      setData((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.tasks.map((t) => t.id));
        const extra = archived.filter((t) => !seen.has(t.id));
        const hasArchivedBadge = (prev.windowMeta?.archivedTaskCount ?? 0) > 0;
        if (!extra.length && !hasArchivedBadge) return prev;
        return {
          ...prev,
          tasks: extra.length ? [...prev.tasks, ...extra] : prev.tasks,
          windowMeta: prev.windowMeta
            ? { ...prev.windowMeta, archivedTaskCount: 0 }
            : prev.windowMeta,
        };
      });
    } catch {
      // Allow retry on next month navigation.
    } finally {
      archiveLoadingRef.current = false;
    }
  }, []);

  const load = useCallback(async () => {
    const isCurrent = beginWorkspaceLoad();
    try {
      const next = await api<AppData>("workspace");
      if (!isCurrent()) return;
      workspaceLoaded.mark();
      const nextArchivedCount = next.windowMeta?.archivedTaskCount ?? 0;
      archivedTaskCountRef.current = nextArchivedCount;
      const shouldRehydrateArchive = archiveDoneRef.current && nextArchivedCount > 0;
      archiveDoneRef.current = false;
      setData((prev) => {
        const nextMessages = recovery ? [] : safeMessages(next.messages);
        if (!prev?.journal.length || !next.journal.length) {
          return { ...next, messages: nextMessages };
        }
        const oldestNext = next.journal[next.journal.length - 1]?.created_at;
        if (!oldestNext) {
          return { ...next, messages: nextMessages };
        }
        const seen = new Set(next.journal.map((j) => j.id));
        const extraOlder = prev.journal.filter(
          (j) => !seen.has(j.id) && j.created_at <= oldestNext,
        );
        if (!extraOlder.length) {
          return { ...next, messages: nextMessages };
        }
        return {
          ...next,
          messages: nextMessages,
          journal: [...next.journal, ...extraOlder],
        };
      });
      setError("");
      if (shouldRehydrateArchive) {
        void loadAllArchivedTasks(nextArchivedCount);
      }
    } catch (e) {
      if (!isCurrent()) return;
      const message =
        (e as Error).message || "Could not load your workspace. Please try again.";
      if (workspaceLoaded.isPopulated()) toast.error(message);
      else setError(message);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [recovery, beginWorkspaceLoad, workspaceLoaded, loadAllArchivedTasks]);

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
        const timer = window.setTimeout(() => setTourOpen(true), 0);
        return () => window.clearTimeout(timer);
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
  const splashOpenTodayCount = useMemo(
    () => todayTasks.filter((t) => !t.done).length,
    [todayTasks],
  );
  const splashDoneTodayCount = useMemo(
    () => todayTasks.filter((t) => !!t.done).length,
    [todayTasks],
  );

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
  const searchTagItems = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tasks) {
      if (t.tag) counts.set(t.tag, (counts.get(t.tag) ?? 0) + 1);
    }
    return tags.map((name) => ({
      id: name,
      name,
      count: counts.get(name) ?? 0,
    }));
  }, [tags, tasks]);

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
    dismissRitual();
    sendPromptImmediately(promptText);
  }, [data?.metricEntries, dismissRitual, metrics, now, overdueTasks, ritualMode, sendPromptImmediately, today, todayTasks, tz]);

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

  const handleJournalUpdated = useCallback((updated: Journal) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            journal: prev.journal.map((j) =>
              j.id === updated.id ? { ...j, ...updated } : j,
            ),
          }
        : prev,
    );
  }, []);

  const handleJournalDeleted = useCallback((id: string) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            journal: prev.journal.filter((j) => j.id !== id),
            ...(prev.windowMeta
              ? {
                  windowMeta: {
                    ...prev.windowMeta,
                    totalJournalCount: Math.max(
                      0,
                      prev.windowMeta.totalJournalCount - 1,
                    ),
                  },
                }
              : {}),
          }
        : prev,
    );
  }, []);

  const toggle = useCallback(
    async (task: Task) => {
      if (busyIdsRef.current.has(task.id) || !startBusy(task.id)) return;
      const completing = !task.done;
      const previousTask: Task = { ...task };
      const optimisticTask: Task = {
        ...task,
        done: completing ? 1 : 0,
        completed_at: completing ? new Date().toISOString() : null,
      };
      // Frame-0 optimistic update
      setData((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.map((t) =>
                t.id === task.id ? optimisticTask : t,
              ),
            }
          : prev,
      );
      if (completing) haptic("success");

      try {
        const updated = await api<Task>(`tasks/${task.id}`, "PATCH", {
          done: completing,
        });
        if (updated && updated.id) {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  tasks: prev.tasks.map((t) =>
                    t.id === task.id ? updated : t,
                  ),
                }
              : prev,
          );
        }
        const linkedMetricId = completing ? getLinkedTrackerId(task.id) : "";
        const linkedMetric = linkedMetricId
          ? metrics.find((m) => m.id === linkedMetricId) || null
          : null;
        const undoAction = {
          label: "Undo",
          onClick: () => {
            if (!startBusy(task.id)) return;
            setData((prev) =>
              prev
                ? {
                    ...prev,
                    tasks: prev.tasks.map((t) =>
                      t.id === task.id ? previousTask : t,
                    ),
                  }
                : prev,
            );
            void api<Task>(`tasks/${task.id}`, "PATCH", {
              done: !!previousTask.done,
            })
              .then((reconciled) => {
                if (reconciled && reconciled.id) {
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          tasks: prev.tasks.map((t) =>
                            t.id === task.id ? reconciled : t,
                          ),
                        }
                      : prev,
                  );
                }
              })
              .catch((e) => {
                setData((prev) =>
                  prev
                    ? {
                        ...prev,
                        tasks: prev.tasks.map((t) =>
                          t.id === task.id ? optimisticTask : t,
                        ),
                      }
                    : prev,
                );
                toast.error((e as Error).message);
              })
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
        // Roll back on API failure
        setData((prev) =>
          prev
            ? {
                ...prev,
                tasks: prev.tasks.map((t) =>
                  t.id === task.id ? previousTask : t,
                ),
              }
            : prev,
        );
        toast.error((e as Error).message);
      } finally {
        stopBusy(task.id);
      }
    },
    [metrics, startBusy, stopBusy],
  );

  const snoozeToTomorrow = useCallback(
    async (task: Task) => {
      if (busyIdsRef.current.has(task.id) || !startBusy(task.id)) return;
      const previousTask: Task = { ...task };
      const previousDue = task.due_at;
      const previousCompletedAt = task.completed_at;
      const wasDone = !!task.done;
      const target = computeSnoozeTarget(task, today, tz);
      if (!target) {
        stopBusy(task.id);
        return;
      }
      const optimisticTask: Task = {
        ...task,
        due_at: target.nextDueAt,
        ...(wasDone ? { done: 0, completed_at: null } : {}),
      };
      // Frame-0 optimistic update
      setData((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.map((t) =>
                t.id === task.id ? optimisticTask : t,
              ),
            }
          : prev,
      );

      try {
        const updated = await api<Task>(`tasks/${task.id}`, "PATCH", {
          due_at: target.nextDueAt,
          ...(wasDone ? { done: false } : {}),
        });
        if (updated && updated.id) {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  tasks: prev.tasks.map((t) =>
                    t.id === task.id ? updated : t,
                  ),
                }
              : prev,
          );
        }
        toast.success(target.toastLabel, {
          action: {
            label: "Undo",
            onClick: () => {
              if (!startBusy(task.id)) return;
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      tasks: prev.tasks.map((t) =>
                        t.id === task.id ? previousTask : t,
                      ),
                    }
                  : prev,
              );
              void api<Task>(`tasks/${task.id}`, "PATCH", {
                due_at: previousDue,
                ...(wasDone
                  ? {
                      done: true,
                      ...(previousCompletedAt
                        ? { completed_at: previousCompletedAt }
                        : {}),
                    }
                  : {}),
              })
                .then((reconciled) => {
                  if (reconciled && reconciled.id) {
                    setData((prev) =>
                      prev
                        ? {
                            ...prev,
                            tasks: prev.tasks.map((t) =>
                              t.id === task.id ? reconciled : t,
                            ),
                          }
                        : prev,
                    );
                  }
                })
                .catch((e) => {
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          tasks: prev.tasks.map((t) =>
                            t.id === task.id ? optimisticTask : t,
                          ),
                        }
                      : prev,
                  );
                  toast.error((e as Error).message);
                })
                .finally(() => stopBusy(task.id));
            },
          },
        });
      } catch (e) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                tasks: prev.tasks.map((t) =>
                  t.id === task.id ? previousTask : t,
                ),
              }
            : prev,
        );
        toast.error((e as Error).message);
      } finally {
        stopBusy(task.id);
      }
    },
    [startBusy, stopBusy, today, tz],
  );

  const triageOverdueToToday = useCallback(async () => {
    if (triagingOverdue || !overdueTasks.length) return;
    setTriagingOverdue(true);
    const previousDueById = overdueTasks.map((t) => ({
      id: t.id,
      due_at: t.due_at,
    }));
    const previousMap = new Map(previousDueById.map((p) => [p.id, p.due_at]));
    const updates = computeOverdueTriageUpdates(overdueTasks, today, tz);
    const nextMap = new Map(updates.map((u) => [u.id, u.due_at]));
    // Frame-0 optimistic update
    setData((prev) =>
      prev
        ? {
            ...prev,
            tasks: prev.tasks.map((t) =>
              nextMap.has(t.id)
                ? { ...t, due_at: nextMap.get(t.id) ?? t.due_at }
                : t,
            ),
          }
        : prev,
    );
    try {
      const settled = await Promise.allSettled(
        updates.map((u) =>
          api<Task>(`tasks/${u.id}`, "PATCH", { due_at: u.due_at }),
        ),
      );
      const reconciledMap = new Map<string, Task>();
      const succeededIds = new Set<string>();
      const failedIds = new Set<string>();
      let firstError: string | null = null;
      settled.forEach((outcome, index) => {
        const id = updates[index].id;
        if (outcome.status === "fulfilled") {
          succeededIds.add(id);
          if (outcome.value && outcome.value.id) {
            reconciledMap.set(outcome.value.id, outcome.value);
          }
        } else {
          failedIds.add(id);
          if (!firstError) {
            firstError =
              outcome.reason instanceof Error
                ? outcome.reason.message
                : String(outcome.reason);
          }
        }
      });
      if (reconciledMap.size > 0 || failedIds.size > 0) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                tasks: prev.tasks.map((t) => {
                  const reconciled = reconciledMap.get(t.id);
                  if (reconciled) return reconciled;
                  if (failedIds.has(t.id) && previousMap.has(t.id)) {
                    return { ...t, due_at: previousMap.get(t.id) ?? t.due_at };
                  }
                  return t;
                }),
              }
            : prev,
        );
      }
      if (succeededIds.size === 0) {
        toast.error(firstError || "Couldn't move overdue tasks.");
        return;
      }
      if (failedIds.size > 0) {
        toast.error(
          `Moved ${succeededIds.size} of ${updates.length} tasks; ${failedIds.size} failed.`,
        );
        return;
      }
      const movedPrevious = previousDueById.filter((p) => succeededIds.has(p.id));
      haptic("success");
      toast.success(
        `Moved ${succeededIds.size} overdue ${succeededIds.size === 1 ? "task" : "tasks"} to Today`,
        {
          duration: 5000,
          action: {
            label: "Undo",
            onClick: () => {
              setData((prev) =>
                prev
                  ? {
                      ...prev,
                      tasks: prev.tasks.map((t) =>
                        succeededIds.has(t.id) && previousMap.has(t.id)
                          ? { ...t, due_at: previousMap.get(t.id) ?? t.due_at }
                          : t,
                      ),
                    }
                  : prev,
              );
              void Promise.allSettled(
                movedPrevious.map((p) =>
                  api<Task>(`tasks/${p.id}`, "PATCH", { due_at: p.due_at }),
                ),
              ).then((undoSettled) => {
                const restoredMap = new Map<string, Task>();
                const undoFailedIds = new Set<string>();
                let undoError: string | null = null;
                undoSettled.forEach((outcome, index) => {
                  const id = movedPrevious[index].id;
                  if (outcome.status === "fulfilled") {
                    if (outcome.value && outcome.value.id) {
                      restoredMap.set(outcome.value.id, outcome.value);
                    }
                  } else {
                    undoFailedIds.add(id);
                    if (!undoError) {
                      undoError =
                        outcome.reason instanceof Error
                          ? outcome.reason.message
                          : String(outcome.reason);
                    }
                  }
                });
                if (restoredMap.size > 0 || undoFailedIds.size > 0) {
                  setData((prev) =>
                    prev
                      ? {
                          ...prev,
                          tasks: prev.tasks.map((t) => {
                            const restored = restoredMap.get(t.id);
                            if (restored) return restored;
                            if (undoFailedIds.has(t.id) && nextMap.has(t.id)) {
                              return { ...t, due_at: nextMap.get(t.id) ?? t.due_at };
                            }
                            return t;
                          }),
                        }
                      : prev,
                  );
                }
                if (undoFailedIds.size > 0) {
                  toast.error(undoError || "Couldn't undo all overdue task changes.");
                }
              });
            },
          },
        },
      );
    } finally {
      setTriagingOverdue(false);
    }
  }, [overdueTasks, today, triagingOverdue, tz]);

  const changeView = useCallback((v: View) => {
    haptic("light");
    setView(v);
    setCalendarDate("");
    setTag("");
  }, []);

  const openSearch = useCallback(() => {
    setSearchInitialScope("all");
    setSearchOpen(true);
  }, []);
  const openJournalSearch = useCallback(() => {
    setSearchInitialScope("note");
    setSearchOpen(true);
  }, []);
  const handleDeepLink = useCallback(() => {
    setSplashSkipped(true);
  }, []);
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
    if ((!aiOpen && !settings) || !data?.aiConfigured) return;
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
  }, [aiOpen, settings, data?.aiConfigured, data?.geminiConfigured, data?.openAiConfigured, data?.aiBaseUrl]);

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

    const compressImage = (file: File): Promise<{ mimeType: string; data: string; previewUrl: string } | null> =>
      new Promise((resolve) => {
        const reader = new FileReader();
        reader.onerror = () => resolve(null);
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          const comma = dataUrl.indexOf(",");
          if (comma < 0) return resolve(null);
          // Skip canvas re-encode for small files or animated GIFs
          if (file.type === "image/gif" || file.size <= 1.5 * 1024 * 1024) {
            return resolve({
              mimeType: file.type,
              data: dataUrl.slice(comma + 1),
              previewUrl: dataUrl,
            });
          }
          const img = new Image();
          img.onerror = () => resolve(null);
          img.onload = () => {
            const maxDim = 1600;
            const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) return resolve(null);
            ctx.drawImage(img, 0, 0, w, h);
            const compressed = canvas.toDataURL("image/jpeg", 0.82);
            const cIdx = compressed.indexOf(",");
            if (cIdx < 0) return resolve(null);
            resolve({
              mimeType: "image/jpeg",
              data: compressed.slice(cIdx + 1),
              previewUrl: compressed,
            });
          };
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
      });

    void (async () => {
      for (const file of picked) {
        if (!allowed.has(file.type)) {
          toast.error("Use JPEG, PNG, WebP, or GIF images.");
          continue;
        }
        if (file.size > 20 * 1024 * 1024) {
          toast.error(`${file.name} is too large (max 20 MB).`);
          continue;
        }
        const encoded = await compressImage(file);
        if (!encoded) {
          toast.error(`Could not read ${file.name}.`);
          continue;
        }
        setAttachedImages((prev) => {
          if (prev.length >= MAX_ATTACHED_IMAGES) return prev;
          return [
            ...prev,
            {
              id: crypto.randomUUID(),
              name: file.name,
              mimeType: encoded.mimeType,
              data: encoded.data,
              previewUrl: encoded.previewUrl,
            },
          ];
        });
      }
    })();
  }, []);

  const handleDetachImage = useCallback((id: string) => {
    setAttachedImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target?.previewUrl.startsWith("blob:")) URL.revokeObjectURL(target.previewUrl);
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
      setThinkingByMessageId({});
      setAttachedMemories([]);
      setAttachedImages((prev) => {
        prev.forEach((img) => {
          if (img.previewUrl.startsWith("blob:")) URL.revokeObjectURL(img.previewUrl);
        });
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
      if (voice.voiceSurface) {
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
      if (window.__daydeskCloseJournalReader?.()) {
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
    onDeepLink: handleDeepLink,
  });

  const stopPrompt = useCallback(() => {
    const wasBusy = aiRequest.current || aiBusyRef.current;
    const cancelledText = wasBusy ? lastSentPromptRef.current.trim() : "";
    const cancelledImages = wasBusy ? lastSentImagesRef.current : [];
    const cancelledMemories = wasBusy ? lastSentMemoriesRef.current : [];
    lastSentPromptRef.current = "";
    lastSentImagesRef.current = [];
    lastSentMemoriesRef.current = [];
    aiCancelledRef.current = true;
    const controller = aiAbortRef.current;
    aiAbortRef.current = null;
    if (controller) {
      controller.abort();
    } else {
      cancelActiveAssistant();
    }
    streamChannel.finish();
    setPendingChat([]);
    setAiError("");
    setAiProgress(false);
    aiRequest.current = false;
    aiBusyRef.current = false;
    setAiBusy(false);
    if (cancelledText) {
      setPrompt((prev) => (prev.trim() ? prev : cancelledText));
    }
    if (cancelledImages.length) {
      setAttachedImages((prev) => (prev.length ? prev : cancelledImages));
    }
    if (cancelledMemories.length) {
      setAttachedMemories((prev) => (prev.length ? prev : cancelledMemories));
    }
  }, [streamChannel]);

  async function sendPromptText(
    rawText: string,
    options?: { memoryIds?: string[]; isResend?: boolean; isFirstMessage?: boolean },
  ) {
    const isResend = !!options?.isResend;
    const trimmed = rawText.trim();
    const prevAttachedImages = isResend ? [] : attachedImages;
    const prevAttachedMemories = isResend ? [] : attachedMemories;
    const imagesToSend = prevAttachedImages.map(({ mimeType, data: imgData }) => ({
      mimeType,
      data: imgData,
    }));
    const sentImagePreviews = prevAttachedImages.map(({ name, previewUrl }) => ({
      name,
      previewUrl,
    }));
    if (
      (!trimmed && !imagesToSend.length) ||
      aiRequest.current ||
      aiBusyRef.current ||
      clearingAi ||
      !data?.aiConfigured
    )
      return;
    const displayText =
      trimmed ||
      `Attached ${imagesToSend.length} photo${imagesToSend.length === 1 ? "" : "s"}`;

    aiCancelledRef.current = false;
    lastSentPromptRef.current = trimmed;
    lastSentImagesRef.current = prevAttachedImages;
    lastSentMemoriesRef.current = options?.memoryIds ? [] : prevAttachedMemories;
    const controller = new AbortController();
    aiAbortRef.current = controller;
    aiRequest.current = true;
    aiBusyRef.current = true;
    setAiBusy(true);
    setAiProgress(false);
    setAiError("");
    if (!isResend) {
      setPrompt("");
      setAttachedImages([]);
      setAttachedMemories([]);
    }
    followChat.current = true;
    const isCurrent = () =>
      aiAbortRef.current === controller && !controller.signal.aborted;
    const sourceMemoryIds = isResend
      ? (options?.memoryIds ?? [])
      : (options?.memoryIds ?? prevAttachedMemories);
    const validMemoryIds = sourceMemoryIds
      .filter((id) => data.memories?.some((m) => m.id === id))
      .slice(0, MAX_ATTACHED_MEMORIES);
    const sentMemories = validMemoryIds
      .map((id) => {
        const mem = data.memories?.find((m) => m.id === id);
        return mem ? { id: mem.id, title: mem.title } : null;
      })
      .filter((m): m is { id: string; title: string } => m !== null);
    const sentAt = new Date().toISOString();
    const optimisticUser: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: displayText,
      ...(sentImagePreviews.length ? { images: sentImagePreviews } : {}),
      ...(sentMemories.length ? { memories: sentMemories } : {}),
      proposal: null,
      applied: 0,
      created_at: sentAt,
    };
    const optimisticReply: Message = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: "",
      proposal: null,
      applied: 0,
      created_at: sentAt,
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
          if (!isCurrent()) return;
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
            is_first_message: options?.isFirstMessage ?? (data?.messages?.length || 0) === 0,
          },
        },
        () => {
          if (!isCurrent()) return;
          streamChannel.markProgress();
          setAiProgress(true);
        },
        (thinkingDelta) => {
          if (!isCurrent()) return;
          streamedThinking += thinkingDelta;
          streamChannel.appendThinking(thinkingDelta);
        },
        controller.signal,
      );
      if (!isCurrent()) return;
      streamChannel.finish();
      const finalThinking = result.thinking || (streamedThinking.trim() ? streamedThinking : undefined);
      if (finalThinking) {
        setThinkingByMessageId((prev) => ({
          ...prev,
          [result.id]: finalThinking,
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
      setData((current) => {
        if (!current) return current;
        const userMsg = {
          ...optimisticUser,
          id: result.userId || optimisticUser.id,
        };
        const assistantMsg = {
          ...optimisticReply,
          id: result.id,
          content: result.reply,
          ...(finalThinking ? { thinking: finalThinking } : {}),
          proposal: actions,
          proposal_error: result.proposal_error,
        };
        const existingIds = new Set(current.messages.map((m) => m.id));
        const nextMessages = [...current.messages];
        if (!existingIds.has(userMsg.id)) {
          existingIds.add(userMsg.id);
          nextMessages.push(userMsg);
        }
        if (!existingIds.has(assistantMsg.id)) {
          nextMessages.push(assistantMsg);
        }
        return {
          ...current,
          messages: nextMessages,
        };
      });
      setPendingChat([]);
    } catch (e) {
      if (!isCurrent()) return;
      setPendingChat([]);
      if ((e as Error)?.name !== "AbortError") {
        setAiError((e as Error).message);
        setPrompt((draft) => draft || trimmed);
        if (!options?.memoryIds && prevAttachedMemories.length) {
          setAttachedMemories((prev) => (prev.length ? prev : prevAttachedMemories));
        }
        if (prevAttachedImages.length) {
          setAttachedImages((prev) => (prev.length ? prev : prevAttachedImages));
        }
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        lastSentPromptRef.current = "";
        lastSentImagesRef.current = [];
        lastSentMemoriesRef.current = [];
        streamChannel.finish();
        aiRequest.current = false;
        aiBusyRef.current = false;
        setAiBusy(false);
      }
    }
  }
  useEffect(() => {
    sendPromptTextRef.current = sendPromptText;
  });

  function sendPrompt(e?: FormEvent) {
    e?.preventDefault();
    if (aiBusyRef.current || aiRequest.current) return;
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
    async (id: string, userText: string, userMessageId?: string | null) => {
      const trimmed = userText.trim();
      if (!trimmed || !data?.aiConfigured || aiRequest.current || aiBusyRef.current || truncatingRef.current) return;
      const truncateId = userMessageId || id;
      const targetUserMsg = userMessageId
        ? data?.messages.find((m) => m.id === userMessageId)
        : undefined;
      const memoryIds = targetUserMsg?.memories?.map((m) => m.id);
      truncatingRef.current = true;
      setRegenId(id);
      if (regenSpinTimer.current) clearTimeout(regenSpinTimer.current);
      regenSpinTimer.current = setTimeout(() => {
        regenSpinTimer.current = null;
        setRegenId((current) => (current === id ? null : current));
      }, MOTION_DURATION.regenerateSpin);
      beginWorkspaceLoad();
      try {
        await api("assistant/truncate", "POST", { messageId: truncateId });
      } catch (e) {
        truncatingRef.current = false;
        toast.error((e as Error).message || "Could not retry reply.");
        return;
      }
      truncatingRef.current = false;
      const truncateIdx = data?.messages.findIndex((m) => m.id === truncateId) ?? -1;
      setData((current) => {
        if (!current) return current;
        const idx = current.messages.findIndex((m) => m.id === truncateId);
        if (idx === -1) return current;
        return { ...current, messages: current.messages.slice(0, idx) };
      });
      void sendPromptTextRef.current(trimmed, {
        isResend: true,
        memoryIds: memoryIds ?? [],
        isFirstMessage: truncateIdx === 0,
      });
    },
    [data?.aiConfigured, data?.messages, beginWorkspaceLoad],
  );

  const handleEditUserMessage = useCallback(
    async (messageId: string, nextText: string) => {
      const trimmed = nextText.trim();
      if (!trimmed || !data?.aiConfigured || aiRequest.current || aiBusyRef.current || truncatingRef.current)
        return;
      const targetUserMsg = data?.messages.find((m) => m.id === messageId);
      const memoryIds = targetUserMsg?.memories?.map((m) => m.id);
      truncatingRef.current = true;
      beginWorkspaceLoad();
      try {
        await api("assistant/truncate", "POST", { messageId });
      } catch (e) {
        truncatingRef.current = false;
        toast.error((e as Error).message || "Could not edit message.");
        return;
      }
      truncatingRef.current = false;
      const truncateIdx = data?.messages.findIndex((m) => m.id === messageId) ?? -1;
      setData((current) => {
        if (!current) return current;
        const idx = current.messages.findIndex((m) => m.id === messageId);
        if (idx === -1) return current;
        return { ...current, messages: current.messages.slice(0, idx) };
      });
      void sendPromptTextRef.current(trimmed, {
        isResend: true,
        memoryIds: memoryIds ?? [],
        isFirstMessage: truncateIdx === 0,
      });
    },
    [data?.aiConfigured, data?.messages, beginWorkspaceLoad],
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
      if (busyIdsRef.current.has(id) || !startBusy(id)) return;
      try {
        const currentData = dataRef.current;
        const message = currentData?.messages.find((m) => m.id === id);
        const proposal = message?.proposal || [];
        const indices = selectedIndices
          ? selectedIndices.filter(
              (idx) => Number.isInteger(idx) && idx >= 0 && idx < proposal.length,
            )
          : proposal.map((_, idx) => idx);
        const appliedSubset = indices.map((idx) => proposal[idx]);
        const snapshots = appliedSubset.length
          ? buildActionSnapshots(appliedSubset, currentData, tz, today, proposal)
          : [];
        const applyRes = await api<{
          ok?: boolean;
          linkedTrackers?: { taskId: string; metricId: string }[];
        }>("assistant/apply", "POST", {
          messageId: id,
          ...(selectedIndices ? { selectedIndices } : {}),
        });
        if (applyRes?.linkedTrackers?.length) {
          for (const link of applyRes.linkedTrackers) {
            if (link.taskId) {
              setLinkedTrackerId(link.taskId, link.metricId || "");
            }
          }
        }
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
    [saved, startBusy, stopBusy, today, tz],
  );

  const isScrollLocked =
    !loading &&
    !error &&
    (view === "today" || view === "upcoming" || view === "tracker");

  return (
    <div className={`app-layout ${isScrollLocked ? "is-scroll-locked" : ""}`}>
      <LaunchSplash
        skip={splashSkipped}
        profileName={data?.profile?.name}
        timezone={data?.profile?.timezone}
        dataReady={Boolean(data)}
        openTodayCount={splashOpenTodayCount}
        completedTodayCount={splashDoneTodayCount}
      />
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
        <PanelErrorBoundary panelName="Upcoming">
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
            onNewTask={openNewTask}
            onSelectHorizon={handleSelectHorizon}
            onSetCalendarDate={setCalendarDate}
            onSetTag={setTag}
            onCycleSort={cycleSort}
            onToggleTask={toggle}
            onSnoozeTask={snoozeToTomorrow}
            onEditTask={setEditing}
            onLoadArchive={loadAllArchivedTasks}
          />
        </PanelErrorBoundary>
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
              <PanelErrorBoundary panelName="Trackers">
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
                    onChange={saved}
                  />
                </Suspense>
              </PanelErrorBoundary>
            ) : view === "journal" ? (
              <PanelErrorBoundary panelName="Journal">
              <JournalView
                journal={journal}
                totalJournalCount={data?.windowMeta?.totalJournalCount}
                onLoadOlder={async () => {
                  const oldestEntry = journal[journal.length - 1];
                  if (!oldestEntry) return;
                  try {
                    const older = await api<Journal[]>(
                      `journal/page?before=${encodeURIComponent(oldestEntry.created_at)}&beforeId=${encodeURIComponent(oldestEntry.id)}&limit=30`,
                    );
                    if (!Array.isArray(older) || older.length === 0) {
                      setData((prev) => {
                        if (!prev?.windowMeta) return prev;
                        return {
                          ...prev,
                          windowMeta: {
                            ...prev.windowMeta,
                            totalJournalCount: prev.journal.length,
                          },
                        };
                      });
                      return;
                    }
                    setData((prev) => {
                      if (!prev) return prev;
                      const seen = new Set(prev.journal.map((j) => j.id));
                      const next = [
                        ...prev.journal,
                        ...older.filter((j) => !seen.has(j.id)),
                      ];
                      return { ...prev, journal: next };
                    });
                  } catch (e) {
                    toast.error((e as Error)?.message || "Could not load older entries.");
                  }
                }}
                tz={tz}
                now={now}
                onOpenSearch={openJournalSearch}
                onOpenSettings={openSettings}
                onReflect={startPrompt}
                onExtractActions={sendPromptImmediately}
                onEditEntry={setJournalEditing}
                onSaved={saved}
                onJournalUpdated={handleJournalUpdated}
                onJournalDeleted={handleJournalDeleted}
                onJournalCreated={(entry) => {
                  setData((prev) => {
                    if (!prev) return prev;
                    const normalized: Journal = {
                      id: entry.id,
                      body: typeof entry.body === "string" ? entry.body : "",
                      summary:
                        typeof entry.summary === "string" ? entry.summary : null,
                      created_at:
                        typeof entry.created_at === "string" && entry.created_at
                          ? entry.created_at
                          : new Date().toISOString(),
                    };
                    const exists = prev.journal.some((j) => j.id === normalized.id);
                    const nextJournal = exists
                      ? prev.journal.map((j) =>
                          j.id === normalized.id ? normalized : j,
                        )
                      : [normalized, ...prev.journal];
                    return {
                      ...prev,
                      journal: nextJournal,
                      ...(prev.windowMeta && !exists
                        ? {
                            windowMeta: {
                              ...prev.windowMeta,
                              totalJournalCount:
                                prev.windowMeta.totalJournalCount + 1,
                            },
                          }
                        : {}),
                    };
                  });
                }}
              />
              </PanelErrorBoundary>
            ) : (
              <PanelErrorBoundary panelName="Today">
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
              </PanelErrorBoundary>
            )}
          </Reveal>
        </main>
      )}

      {aiOpen && (
        <PanelErrorBoundary panelName="Assistant">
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
            onEditMessage={handleEditUserMessage}
            onApplyProposal={applyProposal}
            onToggleActionIndex={handleToggleActionIndex}
            onToggleDismissProposal={handleToggleDismissProposal}
          />
        </Suspense>
        </PanelErrorBoundary>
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

      <nav
        className="mobile-nav"
        aria-label="Mobile navigation"
        style={
          {
            "--pager-slot":
              view === "today" ? 0 : view === "upcoming" ? 1 : view === "tracker" ? 3 : 4,
          } as CSSProperties
        }
      >
        <div className="mobile-nav-backdrop" aria-hidden="true">
          <div className="mobile-nav-wing" />
          <div className="mobile-nav-notch">
            <svg
              width="116"
              height="42"
              viewBox="0 0 116 42"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M0 0.5H15.24A10 10 0 0 1 25.18 9.45A33 33 0 0 0 90.82 9.45A10 10 0 0 1 100.76 0.5H116V42H0V0.5Z"
                fill="rgba(255, 255, 255, 0.97)"
              />
              <path
                d="M0 0.5H15.24A10 10 0 0 1 25.18 9.45A33 33 0 0 0 90.82 9.45A10 10 0 0 1 100.76 0.5H116"
                stroke="var(--border-subtle)"
                strokeWidth="1"
              />
            </svg>
            <div className="mobile-nav-notch-fill" />
          </div>
          <div className="mobile-nav-wing" />
        </div>
        {WORKSPACE_NAV.slice(0, 2).map((n) => (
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
          <AiOrbLogo size={54} />
        </button>
        {WORKSPACE_NAV.slice(2).map((n) => (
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
        <PanelErrorBoundary panelName="Task Editor">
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
        </PanelErrorBoundary>
      )}
      {searchOpen && (
        <PanelErrorBoundary panelName="Search">
          <Suspense fallback={null}>
            <SearchSheet
              open={searchOpen}
              initialScope={searchInitialScope}
              tasks={tasks}
              journal={journal}
              tags={tags}
              tagItems={searchTagItems}
              timezone={tz}
              now={now}
              onClose={() => {
                setSearchOpen(false);
                setSearchInitialScope("all");
              }}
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
        </PanelErrorBoundary>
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
          <PanelErrorBoundary panelName="Entry Editor">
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
          </PanelErrorBoundary>
        );
      })()}
      {journalEditing && (
        <PanelErrorBoundary panelName="Journal Editor">
          <Suspense fallback={null}>
            <JournalEditor
              key={journalEditing.id}
              entry={journalEditing}
              onClose={() => setJournalEditing(null)}
              onSaved={saved}
              onJournalUpdated={handleJournalUpdated}
              onJournalDeleted={handleJournalDeleted}
            />
          </Suspense>
        </PanelErrorBoundary>
      )}
      {settings && data && (
        <PanelErrorBoundary panelName="Settings">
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
        </PanelErrorBoundary>
      )}
      {tourOpen && (
        <PanelErrorBoundary panelName="App Tour">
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
        </PanelErrorBoundary>
      )}
      {voice.voiceSurface === "orb" && (
        <PanelErrorBoundary panelName="Voice">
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
        </PanelErrorBoundary>
      )}
    </div>
  );
}
