import { hasNativeBridge, setTaskTrackerLinkApi } from "@/lib/client";
import { hydrateTaskTrackerLinks, setLinkedTrackerId } from "@/lib/task-tracker-links";
import { MAX_IMAGE_BASE64_CHARS } from "@/lib/validation";
import {
  MAX_ATTACHED_MEMORIES,
  type Horizon,
  type View,
} from "@/lib/workspace-helpers";
import type { Metric } from "@/lib/tracking";
import type { AppData, Journal, Message, Task } from "@/lib/types";

export const EMPTY_TASKS: Task[] = [];
export const EMPTY_METRICS: Metric[] = [];
export const EMPTY_JOURNAL: Journal[] = [];

export function resolveAttachedMemoriesForSend(
  sourceMemoryIds: string[],
  memories: AppData["memories"] | undefined,
) {
  const validMemoryIds = sourceMemoryIds
    .filter((id) => memories?.some((m) => m.id === id))
    .slice(0, MAX_ATTACHED_MEMORIES);
  const sentMemories = validMemoryIds
    .map((id) => {
      const mem = memories?.find((m) => m.id === id);
      return mem ? { id: mem.id, title: mem.title } : null;
    })
    .filter((m): m is { id: string; title: string } => m !== null);
  return { validMemoryIds, sentMemories };
}

export function buildAssistantUiContext(params: {
  view: View;
  tag: string;
  calendarDate: string;
  horizon: Horizon;
  upcomingVisibleTasks: Task[];
  activeTodayTasks: Task[];
  tasks: Task[];
  isFirstMessage: boolean;
}) {
  const { view, tag, calendarDate, horizon, upcomingVisibleTasks, activeTodayTasks, tasks, isFirstMessage } = params;
  const visibleTasks =
    view === "upcoming"
      ? upcomingVisibleTasks
      : view === "today"
        ? activeTodayTasks
        : tasks.filter((t) => !t.done);
  return {
    active_view: view,
    ...(tag ? { active_tag: tag } : {}),
    ...(calendarDate ? { calendar_date: calendarDate } : {}),
    ...(view === "upcoming" ? { horizon } : {}),
    visible_task_ids: visibleTasks.slice(0, 100).map((t) => t.id),
    is_first_message: isFirstMessage,
  };
}

export function mergeAssistantTurnIntoData(
  current: AppData | null,
  optimisticUser: Message,
  optimisticReply: Message,
  result: {
    id: string;
    userId?: string;
    reply: string;
    proposal_error?: string;
    applied?: boolean;
    auto_applied?: boolean;
    can_undo?: boolean;
    tool_trace?: Message["tool_trace"];
  },
  finalThinking: string | undefined,
  actions: NonNullable<Message["proposal"]>,
): AppData | null {
  if (!current) return current;
  const userMsg = { ...optimisticUser, id: result.userId || optimisticUser.id };
  const assistantMsg = {
    ...optimisticReply,
    id: result.id,
    content: result.reply,
    ...(finalThinking ? { thinking: finalThinking } : {}),
    ...(result.applied ? { applied: 1 } : {}),
    ...(result.auto_applied ? { auto_applied: true } : {}),
    ...(result.can_undo ? { can_undo: true } : {}),
    ...(result.tool_trace?.length ? { tool_trace: result.tool_trace } : {}),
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
  return { ...current, messages: nextMessages };
}

export async function syncAppliedLinkedTrackers(
  linkedTrackers: { taskId: string; metricId: string }[] | undefined,
) {
  if (!linkedTrackers?.length) return;
  for (const link of linkedTrackers) {
    if (link.taskId) setLinkedTrackerId(link.taskId, link.metricId || "");
  }
  if (!hasNativeBridge()) return;
  let latestLinks: Record<string, string> | null = null;
  for (const link of linkedTrackers) {
    if (!link.taskId) continue;
    try {
      latestLinks = await setTaskTrackerLinkApi(link.taskId, link.metricId || null);
    } catch (err) {
      // Keep optimistic cache update if persistence fails transiently.
      console.debug("Deferred task-tracker link persistence failed", err);
    }
  }
  if (latestLinks) hydrateTaskTrackerLinks(latestLinks);
}

export function mergeCreatedJournalEntry(prev: AppData | null, entry: Journal): AppData | null {
  if (!prev) return prev;
  const normalized: Journal = {
    id: entry.id,
    body: typeof entry.body === "string" ? entry.body : "",
    summary: typeof entry.summary === "string" ? entry.summary : null,
    created_at:
      typeof entry.created_at === "string" && entry.created_at
        ? entry.created_at
        : new Date().toISOString(),
  };
  const exists = prev.journal.some((j) => j.id === normalized.id);
  const nextJournal = exists
    ? prev.journal.map((j) => (j.id === normalized.id ? normalized : j))
    : [normalized, ...prev.journal];
  return {
    ...prev,
    journal: nextJournal,
    ...(prev.windowMeta && !exists
      ? {
          windowMeta: {
            ...prev.windowMeta,
            totalJournalCount: prev.windowMeta.totalJournalCount + 1,
          },
        }
      : {}),
  };
}

export function workspaceShellClass(view: View) {
  if (view === "tracker") return "app-shell app-shell--wide app-shell--tracker";
  if (view === "today") return "app-shell app-shell--today";
  return "app-shell";
}

export function getRecoveryExitHref() {
  if (typeof window === "undefined") return "/";
  const url = new URL(window.location.href);
  url.searchParams.delete("recovery");
  return url.pathname + url.search + url.hash;
}

type CompressedImageResult = { mimeType: string; data: string; previewUrl: string };

function compressImageDataUrl(dataUrl: string): Promise<CompressedImageResult | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      const steps: Array<[number, number]> = [
        [1600, 0.82],
        [1280, 0.72],
        [1024, 0.62],
        [800, 0.52],
      ];
      let lastResult: CompressedImageResult | null = null;
      for (const [maxDim, quality] of steps) {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, w, h);
        const compressed = canvas.toDataURL("image/jpeg", quality);
        const cIdx = compressed.indexOf(",");
        if (cIdx < 0) return resolve(null);
        const data = compressed.slice(cIdx + 1);
        lastResult = {
          mimeType: "image/jpeg",
          data,
          previewUrl: compressed,
        };
        if (data.length <= MAX_IMAGE_BASE64_CHARS) {
          return resolve(lastResult);
        }
      }
      resolve(lastResult);
    };
    img.src = dataUrl;
  });
}

export function compressAttachedImageFile(file: File): Promise<CompressedImageResult | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const comma = dataUrl.indexOf(",");
      if (comma < 0) return resolve(null);
      const rawData = dataUrl.slice(comma + 1);
      if (file.type === "image/gif") {
        return resolve({
          mimeType: file.type,
          data: rawData,
          previewUrl: dataUrl,
        });
      }
      if (file.size <= 512 * 1024 && rawData.length <= MAX_IMAGE_BASE64_CHARS) {
        return resolve({
          mimeType: file.type,
          data: rawData,
          previewUrl: dataUrl,
        });
      }
      void compressImageDataUrl(dataUrl).then(resolve);
    };
    reader.readAsDataURL(file);
  });
}

export function buildOptimisticChatTurn(
  displayText: string,
  sentAt: string,
  sentImagePreviews: { name: string; previewUrl: string }[],
  sentMemories: NonNullable<Message["memories"]>,
): { optimisticUser: Message; optimisticReply: Message } {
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
  return { optimisticUser, optimisticReply };
}
