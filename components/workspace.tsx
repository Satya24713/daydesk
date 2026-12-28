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
  mergeTaskTrackerLinksApi,
  streamAssistant,
  type AiModelOption,
} from "@/lib/client";
import type { AttachedFileItem } from "@/lib/attachments";
import { haptic, initGlobalHaptics } from "@/lib/haptics";
import { findTrailingEmptyStoppedTurn, getThinkingDurationSec, StreamChannel, type ToolActivityEvent } from "@/lib/stream-channel";
import { createLatestRequest } from "@/lib/request-order";
import { safeMessages } from "@/lib/assistant-contract";
import { dayKey, fromZonedInput, safeTimeZone } from "@/lib/dates";
import type { AppData, Task, Journal, Message } from "@/lib/types";
import {
  clearLegacyLocalStorageTaskTrackerLinks,
  hydrateTaskTrackerLinks,
  readLegacyLocalStorageTaskTrackerLinks,
} from "@/lib/task-tracker-links";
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
  MAX_ATTACHED_MEMORIES,
  MODEL_STORAGE_KEY,
  computeTagMeta,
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
import { LaunchSplash, shouldSkipColdStartSplash } from "./ui/launch-splash";
import { TodaySkeleton } from "./ui/today-skeleton";
import { WORKSPACE_NAV } from "./views/view-types";
import { NavTabIcon } from "@/components/ui/nav-tab-icon";
import { closeActiveSheetStep } from "@/components/ui/native-pickers";
import { WorkspaceSidebar } from "./views/workspace-sidebar";
import { UpcomingView } from "./views/upcoming-view";
import { JournalView } from "./views/journal-view";
import { TodayView } from "./views/today-view";

import { readStorage, writeStorage } from "@/lib/storage";
import {
  EMPTY_JOURNAL,
  EMPTY_METRICS,
  EMPTY_TASKS,
  buildAssistantUiContext,
  buildOptimisticChatTurn,
  getRecoveryExitHref,
  mergeAssistantTurnIntoData,
  mergeCreatedJournalEntry,
  resolveAttachedMemoriesForSend,
  syncAppliedLinkedTrackers,
  workspaceShellClass,
} from "./workspace/workspace-utils";
import { useWorkspaceAttachments } from "./workspace/use-workspace-attachments";
import { useWorkspaceTaskActions } from "./workspace/use-workspace-task-actions";
import { useWorkspaceChatActions } from "./workspace/use-workspace-chat-actions";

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
  const [splashHandlesInitialLoad] = useState(() => !shouldSkipColdStartSplash());
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const [settings, setSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    "memories" | "automations" | "autonomy" | "profile" | "model" | "app"
  >("memories");
  const [tourOpen, setTourOpen] = useState(false);
  const tourCheckedRef = useRef(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiClosing, setAiClosing] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [attachedMemories, setAttachedMemories] = useState<string[]>([]);
  const {
    attachedImages,
    setAttachedImages,
    attachedFiles,
    setAttachedFiles,
    handleAddImages,
    handleDetachImage,
    handleAddFiles,
    handleDetachFile,
  } = useWorkspaceAttachments();
  const [aiModels, setAiModels] = useState<AiModelOption[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>(loadSavedModel);
  const [thinkingEnabled, setThinkingEnabled] = useState<boolean>(() => readStorage("daydesk.thinking") === "1");
  const [thinkingByMessageId, setThinkingByMessageId] = useState<Record<string, string>>({});
  const [toolEventsByMessageId, setToolEventsByMessageId] = useState<Record<string, ToolActivityEvent[]>>({});
  const [thinkingDurationByMessageId, setThinkingDurationByMessageId] = useState<Record<string, number>>({});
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
  const lastSentFilesRef = useRef<AttachedFileItem[]>([]);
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
  const aiCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const catCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const profileInterviewModeRef = useRef(false);
  const sendPromptTextRef = useRef<
    (rawText: string, options?: { memoryIds?: string[]; isResend?: boolean; isFirstMessage?: boolean; profileInterview?: boolean }) => Promise<void>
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
  const [requestedJournalId, setRequestedJournalId] = useState<string | null>(null);
  const [requestedMemoryId, setRequestedMemoryId] = useState<string | null>(null);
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

  const [isMobileViewport, setIsMobileViewport] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 820px)");
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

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
    } catch (err) {
      // Allow retry on next month navigation.
      console.debug("Archived task load failed; will retry on next navigation", err);
    } finally {
      archiveLoadingRef.current = false;
    }
  }, []);

  const load = useCallback(async () => {
    const isCurrent = beginWorkspaceLoad();
    try {
      const next = await api<AppData>("workspace");
      if (!isCurrent()) return;
      if (next.taskTrackerLinks) {
        hydrateTaskTrackerLinks(next.taskTrackerLinks);
        const legacyLinks = readLegacyLocalStorageTaskTrackerLinks();
        if (Object.keys(legacyLinks).length > 0) {
          void mergeTaskTrackerLinksApi(legacyLinks)
            .then((merged) => {
              clearLegacyLocalStorageTaskTrackerLinks();
              hydrateTaskTrackerLinks(merged);
            })
            .catch(() => {});
        }
      }
      workspaceLoaded.mark();
      const nextArchivedCount = next.windowMeta?.archivedTaskCount ?? 0;
      archivedTaskCountRef.current = nextArchivedCount;
      const shouldRehydrateArchive = archiveDoneRef.current && nextArchivedCount > 0;
      archiveDoneRef.current = false;
      setData((prev) => {
        const nextMessages = recovery
          ? []
          : aiBusyRef.current && prev
            ? prev.messages
            : safeMessages(next.messages);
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
    writeStorage("daydesk:tour-seen", "1");
    setTourOpen(false);
  }, []);

  useEffect(() => {
    if (loading || !data || tourCheckedRef.current) return;
    tourCheckedRef.current = true;
    if (
      !readStorage("daydesk:tour-seen") &&
      data.tasks.length === 0 &&
      data.journal.length === 0
    ) {
      const timer = window.setTimeout(() => setTourOpen(true), 0);
      return () => window.clearTimeout(timer);
    }
  }, [loading, data]);

  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape" && catPickerOpen) {
        e.preventDefault();
        closeCatPicker();
        return;
      }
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
  }, [closeAi, catPickerOpen, closeCatPicker]);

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
    return readStorage(ritualDismissKey) === "1";
  }, [dismissedRitualKeys, ritualDismissKey]);

  const dismissRitual = useCallback(() => {
    haptic("light");
    writeStorage(ritualDismissKey, "1");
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

  const chatMessages = useMemo(() => {
    const persisted = data?.messages || [];
    if (!pendingChat.length) return persisted;
    const persistedIds = new Set(persisted.map((m) => m.id));
    const tailUser = [...persisted].reverse().find((m) => m.role === "user");
    const filteredPending = pendingChat.filter((m) => {
      if (persistedIds.has(m.id)) return false;
      if (m.role === "user" && tailUser && tailUser.content.trim() === m.content.trim()) {
        const tailIdx = persisted.lastIndexOf(tailUser);
        const tailAfter = persisted.slice(tailIdx + 1);
        const onlyEmptyOrStreamingAfter = tailAfter.every(
          (after) => after.role === "assistant" && (!after.content || after.status === "streaming"),
        );
        if (onlyEmptyOrStreamingAfter) return false;
      }
      return true;
    });
    return [...persisted, ...filteredPending];
  }, [data?.messages, pendingChat]);
  const lastAssistantId = useMemo(() => {
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      if (chatMessages[i].role === "assistant") return chatMessages[i].id;
    }
    return null;
  }, [chatMessages]);
  const streamingReplyId = pendingChat[1]?.id ?? null;

  const {
    startBusy,
    stopBusy,
    saved,
    handleJournalUpdated,
    handleJournalDeleted,
    updateSubtasks,
    toggle,
    snoozeToTomorrow,
    triageOverdueToToday,
  } = useWorkspaceTaskActions({
    busyLock,
    busyIdsRef,
    setBusyIds,
    setData,
    load,
    metrics,
    overdueTasks,
    today,
    tz,
    triagingOverdue,
    setTriagingOverdue,
    setLogMetric,
  });

  const [navAnimTick, setNavAnimTick] = useState(0);

  const changeView = useCallback((v: View) => {
    haptic("light");
    setNavAnimTick((n) => n + 1);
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
      writeStorage("daydesk.thinking", next ? "1" : "0");
      return next;
    });
  }, []);

  const handleSelectModel = useCallback((modelId: string) => {
    setSelectedModel(modelId);
    writeStorage(MODEL_STORAGE_KEY, modelId);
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
      profileInterviewModeRef.current = false;
      setConfirmClear(false);
      setPrompt("");
      setPendingChat([]);
      setLiveMessageIds(new Set());
      setLiveProposalIds(new Set());
      setDismissedProposals(new Set());
      setDeselectedActions({});
      setAppliedSnapshots({});
      setThinkingByMessageId({});
      setToolEventsByMessageId({});
      setThinkingDurationByMessageId({});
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
  }, [recovery, clearingAi, aiBusy, beginWorkspaceLoad, setAttachedImages]);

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
      if (closeActiveSheetStep()) {
        return true;
      }
      if (editing !== undefined) {
        setEditing(undefined);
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
        if (window.__daydeskCloseSettingsStep?.()) {
          return true;
        }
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
    const cancelledFiles = wasBusy ? lastSentFilesRef.current : [];
    const cancelledMemories = wasBusy ? lastSentMemoriesRef.current : [];
    lastSentPromptRef.current = "";
    lastSentImagesRef.current = [];
    lastSentFilesRef.current = [];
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
    if (cancelledFiles.length) {
      setAttachedFiles((prev) => (prev.length ? prev : cancelledFiles));
    }
    if (cancelledMemories.length) {
      setAttachedMemories((prev) => (prev.length ? prev : cancelledMemories));
    }
    if (wasBusy && typeof window !== "undefined" && window.AndroidBridge) {
      window.setTimeout(() => {
        void load();
      }, 280);
    }
  }, [streamChannel, load, setAttachedFiles, setAttachedImages]);

  async function sendPromptText(
    rawText: string,
    options?: { memoryIds?: string[]; isResend?: boolean; isFirstMessage?: boolean; profileInterview?: boolean },
  ) {
    const isResend = Boolean(options?.isResend);
    const trimmed = rawText.trim();
    const prevAttachedImages = isResend ? [] : attachedImages;
    const prevAttachedFiles = isResend ? [] : attachedFiles;
    const prevAttachedMemories = isResend ? [] : attachedMemories;
    const pdfPageImages = prevAttachedFiles.flatMap((f) =>
      f.kind === "pdf" && f.renderedPages
        ? f.renderedPages.map(({ mimeType, data: pageData }) => ({ mimeType, data: pageData }))
        : [],
    );
    const imagesToSend = [
      ...prevAttachedImages.map(({ mimeType, data: imgData }) => ({ mimeType, data: imgData })),
      ...pdfPageImages,
    ].slice(0, 8);
    const documentsToSend = prevAttachedFiles
      .filter((f) => f.kind === "text" && f.textContent)
      .map((f) => ({ name: f.name, content: f.textContent! }));
    const sentImagePreviews = prevAttachedImages.map(({ name, previewUrl }) => ({ name, previewUrl }));
    const sentDocChips = prevAttachedFiles.map(({ name, kind, pageCount }) => ({
      name,
      kind,
      ...(pageCount ? { pageCount } : {}),
    }));
    if (
      (!trimmed && !imagesToSend.length && !documentsToSend.length) ||
      aiRequest.current ||
      aiBusyRef.current ||
      clearingAi ||
      !data?.aiConfigured
    ) {
      return;
    }

    const displayText =
      trimmed ||
      (prevAttachedFiles.length
        ? `Attached ${prevAttachedFiles.map((f) => f.name).join(", ")}`
        : `Attached ${imagesToSend.length} photo${imagesToSend.length === 1 ? "" : "s"}`);
    if (!isResend && trimmed && !truncatingRef.current) {
      const orphanStopped = findTrailingEmptyStoppedTurn(data.messages || [], trimmed);
      if (orphanStopped) {
        truncatingRef.current = true;
        beginWorkspaceLoad();
        try {
          await api("assistant/truncate", "POST", { messageId: orphanStopped.id });
          setData((current) => {
            if (!current) return current;
            const idx = current.messages.findIndex((m) => m.id === orphanStopped.id);
            if (idx === -1) return current;
            return { ...current, messages: current.messages.slice(0, idx) };
          });
        } catch {
          // Proceed with send even if truncate fails.
        } finally {
          truncatingRef.current = false;
        }
      }
    }

    aiCancelledRef.current = false;
    lastSentPromptRef.current = trimmed;
    lastSentImagesRef.current = prevAttachedImages;
    lastSentFilesRef.current = prevAttachedFiles;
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
      setAttachedFiles([]);
      setAttachedMemories([]);
    }
    followChat.current = true;

    const isCurrent = () => aiAbortRef.current === controller && !controller.signal.aborted;
    const sourceMemoryIds = options?.memoryIds ?? (isResend ? [] : prevAttachedMemories);
    const { validMemoryIds, sentMemories } = resolveAttachedMemoriesForSend(sourceMemoryIds, data.memories);
    const sentAt = new Date().toISOString();
    const { optimisticUser: baseOptimisticUser, optimisticReply } = buildOptimisticChatTurn(
      displayText,
      sentAt,
      sentImagePreviews,
      sentMemories,
    );
    const optimisticUser = sentDocChips.length
      ? { ...baseOptimisticUser, documents: sentDocChips }
      : baseOptimisticUser;
    setLiveMessageIds((prev) => new Set(prev).add(optimisticUser.id).add(optimisticReply.id));
    setPendingChat([optimisticUser, optimisticReply]);
    streamChannel.start();
    let streamedThinking = "";

    try {
      const result = await streamAssistant(
        displayText,
        (content) => {
          if (isCurrent()) streamChannel.setReply(content);
        },
        {
          sent_at: sentAt,
          timezone: tz,
          attached_memory_ids: validMemoryIds,
          model: selectedModel,
          thinking: thinkingEnabled,
          ...(imagesToSend.length ? { images: imagesToSend } : {}),
          ...(documentsToSend.length ? { documents: documentsToSend } : {}),
          ...(profileInterviewModeRef.current || options?.profileInterview
            ? { profile_interview: true }
            : {}),
          ui_context: buildAssistantUiContext({
            view,
            tag,
            calendarDate,
            horizon,
            upcomingVisibleTasks,
            activeTodayTasks,
            tasks,
            isFirstMessage: options?.isFirstMessage ?? (data?.messages?.length || 0) === 0,
          }),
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
        (phase) => {
          if (isCurrent()) streamChannel.setPhase(phase);
        },
        (toolEvent) => {
          if (isCurrent()) streamChannel.upsertToolEvent(toolEvent);
        },
        (retryInfo) => {
          if (isCurrent()) streamChannel.setRetrying(retryInfo);
        },
        () => {
          if (!isCurrent()) return;
          streamedThinking = "";
          streamChannel.resetStream();
        },
      );
      if (!isCurrent()) return;
      const finalSnapshot = streamChannel.getSnapshot();
      const finalToolEvents = finalSnapshot.toolEvents;
      const finalThinkingDurationSec = getThinkingDurationSec(finalSnapshot);
      streamChannel.finish();
      const finalThinking = result.thinking || (streamedThinking.trim() ? streamedThinking : undefined);
      if (finalThinking) {
        setThinkingByMessageId((prev) => ({ ...prev, [result.id]: finalThinking }));
      }
      if (finalToolEvents.length > 0) {
        setToolEventsByMessageId((prev) => ({ ...prev, [result.id]: finalToolEvents }));
      }
      if (finalThinkingDurationSec > 0 && (finalThinking || finalToolEvents.length > 0)) {
        setThinkingDurationByMessageId((prev) => ({ ...prev, [result.id]: finalThinkingDurationSec }));
      }
      const actions = result.actions || result.proposal || [];
      if (actions.length) {
        setLiveProposalIds((prev) => new Set(prev).add(result.id));
      }
      const didAutoApply = Boolean(result.applied || result.auto_applied);
      const autoAppliedSnapshots =
        didAutoApply && actions.length
          ? buildActionSnapshots(actions, dataRef.current, tz, today, actions)
          : [];
      beginWorkspaceLoad();
      setData((current) =>
        mergeAssistantTurnIntoData(current, optimisticUser, optimisticReply, result, finalThinking, actions),
      );
      setPendingChat([]);
      if (didAutoApply) {
        if (autoAppliedSnapshots.length) {
          setAppliedSnapshots((prev) => {
            const next = { ...prev, [result.id]: autoAppliedSnapshots };
            saveSnapshotStore(next);
            return next;
          });
        }
        if (
          actions.some(
            (a) =>
              a.type === "profile" &&
              (a.mode === "replace" || (!a.mode && a.profile_md !== undefined)),
          )
        ) {
          profileInterviewModeRef.current = false;
        }
        await syncAppliedLinkedTrackers(result.linkedTrackers);
        aiBusyRef.current = false;
        await load();
        haptic("success");
      }
    } catch (e) {
      if (!isCurrent()) return;
      setPendingChat([]);
      if ((e as Error)?.name !== "AbortError") {
        setAiError((e as Error).message);
        setPrompt((draft) => draft || trimmed);
        aiBusyRef.current = false;
        void load();
        if (!options?.memoryIds && prevAttachedMemories.length) {
          setAttachedMemories((prev) => (prev.length ? prev : prevAttachedMemories));
        }
        if (prevAttachedImages.length) {
          setAttachedImages((prev) => (prev.length ? prev : prevAttachedImages));
        }
        if (prevAttachedFiles.length) {
          setAttachedFiles((prev) => (prev.length ? prev : prevAttachedFiles));
        }
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        lastSentPromptRef.current = "";
        lastSentImagesRef.current = [];
        lastSentFilesRef.current = [];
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

  const handleRetryPrompt = useCallback(async () => {
    const trimmed = prompt.trim();
    if (!trimmed || !data?.aiConfigured || aiRequest.current || aiBusyRef.current || truncatingRef.current) return;
    const findTrailingFailedUser = (msgs: Message[]) => {
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (m.role === "user") {
          if (m.content.trim() !== trimmed) return null;
          const after = msgs.slice(i + 1);
          const isFailedTail =
            after.length === 0 ||
            after.every(
              (a) =>
                a.role === "assistant" &&
                (a.status === "error" || a.status === "stopped" || !a.content),
            );
          return isFailedTail ? { id: m.id, index: i } : null;
        }
      }
      return null;
    };

    let failedUser = findTrailingFailedUser(data?.messages || []);
    if (!failedUser) {
      try {
        const fresh = await api<AppData>("workspace");
        failedUser = findTrailingFailedUser(safeMessages(fresh.messages));
      } catch {
        // Proceed with normal send if workspace lookup fails.
      }
    }
    if (failedUser) {
      truncatingRef.current = true;
      beginWorkspaceLoad();
      try {
        await api("assistant/truncate", "POST", { messageId: failedUser.id });
        setData((current) => {
          if (!current) return current;
          const idx = current.messages.findIndex((m) => m.id === failedUser!.id);
          if (idx === -1) return current;
          return { ...current, messages: current.messages.slice(0, idx) };
        });
      } catch {
        // Ignore truncate failure and proceed with send.
      } finally {
        truncatingRef.current = false;
      }
    }
    void sendPromptTextRef.current(trimmed, { isResend: true });
  }, [prompt, data?.aiConfigured, data?.messages, beginWorkspaceLoad]);

  const {
    handleCopyReply,
    handleRegenerateReply,
    handleEditUserMessage,
    handleToggleDismissProposal,
    handleToggleActionIndex,
    applyProposal,
    undoProposal,
  } = useWorkspaceChatActions({
    data,
    dataRef,
    setData,
    beginWorkspaceLoad,
    aiRequestRef: aiRequest,
    aiBusyRef,
    truncatingRef,
    busyIdsRef,
    profileInterviewModeRef,
    sendPromptTextRef,
    setCopiedId,
    setRegenId,
    setDismissedProposals,
    setDeselectedActions,
    setAppliedSnapshots,
    startBusy,
    stopBusy,
    saved,
    today,
    tz,
  });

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
        <main id="main-content" className="app-shell app-shell--today" aria-busy="true">
          {(!splashHandlesInitialLoad || splashSkipped) && <TodaySkeleton />}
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
        <main id="main-content" className="up-main-shell">
          <PanelErrorBoundary panelName="Upcoming">
            <UpcomingView
              recovery={recovery}
              tasks={tasks}
              reminders={data?.reminders || []}
              metrics={metrics}
              onUpdateSubtasks={updateSubtasks}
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
              onRefreshWorkspace={load}
            />
          </PanelErrorBoundary>
        </main>
      ) : (
        <main id="main-content" className={workspaceShellClass(view)}>
          {recovery && (
            <p className="form-error" role="status">
              Chat history is temporarily hidden. Your saved data is intact.{" "}
              <a href={getRecoveryExitHref()}>Show chat history</a>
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
                requestedEntryId={requestedJournalId}
                onConsumeRequestedEntry={() => setRequestedJournalId(null)}
                onOpenSearch={openJournalSearch}
                onOpenSettings={openSettings}
                onReflect={startPrompt}
                onExtractActions={sendPromptImmediately}
                onSaved={saved}
                onJournalUpdated={handleJournalUpdated}
                onJournalDeleted={handleJournalDeleted}
                onJournalCreated={(entry) =>
                  setData((prev) => mergeCreatedJournalEntry(prev, entry))
                }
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
                metrics={metrics}
                onUpdateSubtasks={updateSubtasks}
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
            attachedFiles={attachedFiles}
            models={aiModels}
            selectedModel={selectedModel}
            thinkingEnabled={thinkingEnabled}
            thinkingByMessageId={thinkingByMessageId}
            toolEventsByMessageId={toolEventsByMessageId}
            thinkingDurationByMessageId={thinkingDurationByMessageId}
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
            voiceMode={voice.voiceMode}
            voiceTranscript={voice.voiceTranscript}
            voiceRms={voice.voiceRms}
            onStartVoice={voice.startVoiceInline}
            onStopVoice={voice.stopVoice}
            onVoiceDone={voice.handleVoiceDone}
            onVoiceSend={voice.handleVoiceSend}
            onRetryPrompt={() => void handleRetryPrompt()}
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
            onAddFiles={handleAddFiles}
            onDetachFile={handleDetachFile}
            onSelectModel={handleSelectModel}
            onToggleThinking={handleToggleThinking}
            onCopy={handleCopyReply}
            onRegenerate={handleRegenerateReply}
            onEditMessage={handleEditUserMessage}
            onApplyProposal={applyProposal}
            onUndoProposal={undoProposal}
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
              width="104"
              height="48"
              viewBox="0 0 104 48"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M0 0.5H8.48A12 12 0 0 1 20.35 10.73A32 32 0 0 0 83.65 10.73A12 12 0 0 1 95.52 0.5H104V48H0V0.5Z"
                fill="var(--bg-surface)"
              />
              <path
                d="M0 0.5H8.48A12 12 0 0 1 20.35 10.73A32 32 0 0 0 83.65 10.73A12 12 0 0 1 95.52 0.5H104"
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
            type="button"
            aria-current={view === n.id ? "page" : undefined}
            className={view === n.id ? "active" : ""}
            onClick={() => changeView(n.id)}
          >
            <NavTabIcon id={n.id} active={view === n.id} animKey={navAnimTick} size={20} />
            <span>{n.label}</span>
          </button>
        ))}
        <button
          type="button"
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
          <AiOrbLogo size={56} />
        </button>
        {WORKSPACE_NAV.slice(2).map((n) => (
          <button
            key={n.id}
            type="button"
            aria-current={view === n.id ? "page" : undefined}
            className={view === n.id ? "active" : ""}
            onClick={() => changeView(n.id)}
          >
            <NavTabIcon id={n.id} active={view === n.id} animKey={navAnimTick} size={20} />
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
              defaultDate={view === "today" ? new Date().toISOString() : view === "upcoming" && calendarDate && calendarDate >= today ? fromZonedInput(`${calendarDate}T09:00`, tz) || "" : ""}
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
              memories={data?.memories || []}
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
                setRequestedJournalId(note.id);
              }}
              onSelectMemory={(mem) => {
                setRequestedMemoryId(mem.id);
                setSettingsInitialTab("memories");
                setSettings(true);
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
      {settings && data && (
        <PanelErrorBoundary panelName="Settings">
          <Suspense fallback={null}>
            <SettingsSheet
              data={data}
              models={aiModels}
              selectedModel={selectedModel}
              onSelectModel={handleSelectModel}
              initialTab={settingsInitialTab}
              initialMemoryId={requestedMemoryId}
              onConsumeInitialMemory={() => setRequestedMemoryId(null)}
              onClose={() => {
                setSettings(false);
                setSettingsInitialTab("memories");
                setRequestedMemoryId(null);
              }}
              onOpenTour={() => setTourOpen(true)}
              onBuildProfileWithAI={() => {
                setSettings(false);
                setSettingsInitialTab("memories");
                profileInterviewModeRef.current = true;
                setAiClosing(false);
                setAiOpen(true);
                void sendPromptTextRef.current(
                  "Help me build my Profile.md with a quick interview.",
                  { profileInterview: true },
                );
              }}
              onSaved={saved}
              onChange={load}
              onAutonomyChange={(policy) =>
                setData((current) =>
                  current ? { ...current, autonomyPolicy: policy } : current,
                )
              }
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
      <Toaster
        position={isMobileViewport ? "top-center" : "bottom-center"}
        offset="18px"
        mobileOffset={{ top: "calc(62px + env(safe-area-inset-top))", left: "14px", right: "14px" }}
        swipeDirections={["left", "right", "bottom"]}
      />
    </div>
  );
}

