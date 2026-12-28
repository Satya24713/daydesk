import { createReplyStreamParser, readSSE } from "./assistant-stream.ts";
import { safeAssistantResult, safeWorkspaceData } from "./assistant-contract.ts";
import type { Action, Message } from "./types";

type AssistantResult = {
  id: string;
  userId?: string;
  reply: string;
  thinking?: string;
  applied?: boolean;
  auto_applied?: boolean;
  can_undo?: boolean;
  tool_trace?: Message["tool_trace"];
  linkedTrackers?: { taskId: string; metricId: string }[];
  actions?: Action[];
  proposal?: Action[];
  proposal_error?: string;
};
type BridgeStreamPhase = "thinking" | "answering" | "tool_running";

export type BridgeToolActivityEvent = {
  id: string;
  name: string;
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
};

export type BridgeRetryingEvent = {
  attempt: number;
  maxAttempts: number;
  reason?: string;
};

type BridgeEvent =
  | { type: "chunk"; text: string }
  | { type: "thinking"; text: string }
  | { type: "phase"; phase: BridgeStreamPhase }
  | { type: "retrying"; attempt: number; maxAttempts: number; reason?: string }
  | { type: "tool_start"; id: string; name: string; label: string }
  | { type: "tool_done"; id: string; name: string; label: string; detail?: string }
  | { type: "tool_error"; id: string; name: string; label: string; detail?: string }
  | { type: "reset_stream" }
  | { type: "progress" }
  | { type: "done"; result: unknown }
  | { type: "error"; error: string };

let fallbackIdCounter = 0;
function safeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  fallbackIdCounter += 1;
  return `req-${Date.now()}-${fallbackIdCounter}`;
}

function isBridgeEvent(value: unknown): value is BridgeEvent {
  if (!value || typeof value !== "object") return false;
  const ev = value as Record<string, unknown>;
  if (ev.type === "progress" || ev.type === "done" || ev.type === "reset_stream") return true;
  if (ev.type === "chunk" || ev.type === "thinking") {
    return typeof ev.text === "string";
  }
  if (ev.type === "phase") {
    return ev.phase === "thinking" || ev.phase === "answering" || ev.phase === "tool_running";
  }
  if (ev.type === "retrying") {
    return typeof ev.attempt === "number" && typeof ev.maxAttempts === "number";
  }
  if (ev.type === "tool_start" || ev.type === "tool_done" || ev.type === "tool_error") {
    return typeof ev.id === "string" && typeof ev.name === "string" && typeof ev.label === "string";
  }
  if (ev.type === "error") {
    return typeof ev.error === "string" || ev.error === undefined;
  }
  return false;
}

let activeAssistantBridgeId: string | null = null;
const bridgeRequests = new Map<string, (event: BridgeEvent) => void>();
const bridgeCancelHandlers = new Map<string, () => void>();
const dispatchBridgeEvent = (requestId: string, event: unknown) => {
  if (!isBridgeEvent(event)) return;
  bridgeRequests.get(requestId)?.(event);
};

export function cancelActiveAssistant() {
  if (activeAssistantBridgeId) {
    const id = activeAssistantBridgeId;
    activeAssistantBridgeId = null;
    const cancel = bridgeCancelHandlers.get(id);
    if (cancel) {
      cancel();
    } else {
      bridgeRequests.delete(id);
    }
  }
  if (typeof window !== "undefined") {
    window.AndroidBridge?.cancelAiRequest?.();
  }
}

declare global {
  interface Window {
    __daydeskHandleBack?: () => boolean;
    __daydeskBackProgress?: (progress: number, edge: number) => void;
    __daydeskBackCancel?: () => void;
    __daydeskCloseTrackerDetail?: () => boolean;
    __daydeskCloseJournalReader?: () => boolean;
    __daydeskCloseSettingsStep?: () => boolean;
    AndroidBridge?: {
      exportMemoryFile?: (filename: string, content: string) => void;
      exportBackupFile?: () => void;
      importBackupFile?: () => void;
      haptic?: (style: string) => void;
      cancelAiRequest?: () => void;
      flushPendingEvents?: () => void;
      consumePendingShare?: () => string | null;
      consumePendingWidgetAction?: () => string | null;
      startVoiceInput?: () => void;
      stopVoiceInput?: () => void;
      requestNotificationPermission?: () => void;
      setSystemTheme?: (resolved: "light" | "dark") => void;
      handleApiAsync?: (
        id: string,
        path: string,
        method: string,
        bodyJson: string,
      ) => void;
      handleApi: (
        path: string,
        method: string,
        bodyJson: string,
      ) => string | Promise<string>;
    };
    onAndroidApiEvent?: (id: string, event: BridgeEvent) => void;
  }
}

function nativeRequest<T>(
  path: string,
  method: string,
  body?: unknown,
  onChunk?: (text: string) => void,
  onProgress?: () => void,
  onThinking?: (text: string) => void,
  signal?: AbortSignal,
  onResetStream?: () => void,
  onPhase?: (phase: BridgeStreamPhase) => void,
  onToolEvent?: (event: BridgeToolActivityEvent) => void,
  onRetrying?: (event: BridgeRetryingEvent) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = safeRequestId();
    const chat = path === "assistant" && method === "POST";
    if (chat) {
      if (activeAssistantBridgeId && activeAssistantBridgeId !== id) {
        cancelActiveAssistant();
      }
      activeAssistantBridgeId = id;
    }
    if (signal?.aborted) {
      if (chat) {
        if (activeAssistantBridgeId === id) activeAssistantBridgeId = null;
        window.AndroidBridge?.cancelAiRequest?.();
      }
      const err = new Error("Cancelled");
      err.name = "AbortError";
      reject(err);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(deadline);
      bridgeRequests.delete(id);
      bridgeCancelHandlers.delete(id);
      if (chat && activeAssistantBridgeId === id) activeAssistantBridgeId = null;
      if (signal) signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      cleanup();
      if (chat) window.AndroidBridge?.cancelAiRequest?.();
      const err = new Error("Cancelled");
      err.name = "AbortError";
      reject(err);
    };
    bridgeCancelHandlers.set(id, () => {
      cleanup();
      const err = new Error("Cancelled");
      err.name = "AbortError";
      reject(err);
    });
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const timedOut = () => {
      cleanup();
      if (chat) window.AndroidBridge?.cancelAiRequest?.();
      reject(
        new Error(
          chat
            ? "The request timed out. Reopen chat to check whether your reply was saved."
            : "The request timed out. Please try again.",
        ),
      );
    };
    // For chat streams, native StreamWatchdog is the single stall-timeout authority;
    // JS only enforces the 300s ceiling so backgrounding does not falsely abort healthy streams
    // or drop queued done/error events in pendingEvents.
    const deadline = setTimeout(timedOut, chat ? 300000 : 240000);
    const touch = () => {
      if (chat) return;
      clearTimeout(timer);
      timer = setTimeout(timedOut, 180000);
    };
    touch();
    if (window.onAndroidApiEvent !== dispatchBridgeEvent) {
      window.onAndroidApiEvent = dispatchBridgeEvent;
    }
    bridgeRequests.set(id, (event) => {
      touch();
      if (event.type === "progress") {
        onProgress?.();
        return;
      }
      if (event.type === "reset_stream") {
        onResetStream?.();
        return;
      }
      if (event.type === "phase") {
        onPhase?.(event.phase);
        return;
      }
      if (event.type === "retrying") {
        onRetrying?.({
          attempt: event.attempt,
          maxAttempts: event.maxAttempts,
          reason: event.reason,
        });
        return;
      }
      if (event.type === "tool_start") {
        onToolEvent?.({ id: event.id, name: event.name, label: event.label, status: "running" });
        return;
      }
      if (event.type === "tool_done") {
        onToolEvent?.({ id: event.id, name: event.name, label: event.label, status: "done", detail: event.detail });
        return;
      }
      if (event.type === "tool_error") {
        onToolEvent?.({ id: event.id, name: event.name, label: event.label, status: "error", detail: event.detail });
        return;
      }
      if (event.type === "thinking") {
        onThinking?.(event.text);
        return;
      }
      if (event.type === "chunk") {
        onChunk?.(event.text);
        return;
      }
      cleanup();
      if (event.type === "error") {
        reject(new Error(event.error || "Could not complete the request. Please try again."));
      } else {
        resolve(event.result as T);
      }
    });
    try {
      window.AndroidBridge!.handleApiAsync!(
        id,
        path,
        method,
        body === undefined ? "" : JSON.stringify(body),
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export type AssistantUiContext = {
  active_view: "today" | "upcoming" | "tracker" | "journal";
  active_tag?: string;
  calendar_date?: string;
  horizon?: "all" | "7days" | "unscheduled" | "reminders";
  tracker_period?: "day" | "week" | "month" | "year" | "custom";
  visible_task_ids?: string[];
  is_first_message?: boolean;
};

export type AiModelOption = {
  id: string;
  name: string;
  supportsImages: boolean;
  supportsThinking?: boolean;
  family?: string;
  provider?: "gemini" | "openai";
  isDefault?: boolean;
};

export type ChatImagePayload = {
  mimeType: string;
  data: string;
};

export type ChatDocumentPayload = {
  name: string;
  content: string;
};

export type RenderedPdfResult = {
  pageCount: number;
  renderedPages: number;
  pages: { page: number; mimeType: string; data: string }[];
};

async function consumeAssistantSseStream(
  body: ReadableStream<Uint8Array>,
  handlers: {
    onChunk: (chunk: string) => void;
    onProgress?: () => void;
    onThinking?: (text: string) => void;
    onResetStream: () => void;
    onPhase?: (phase: BridgeStreamPhase) => void;
    onToolEvent?: (event: BridgeToolActivityEvent) => void;
    onRetrying?: (event: BridgeRetryingEvent) => void;
  },
): Promise<AssistantResult> {
  for await (const event of readSSE(body)) {
    const trimmed = event.trim();
    if (!trimmed || trimmed === "[DONE]") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isBridgeEvent(parsed)) continue;
    if (parsed.type === "progress") handlers.onProgress?.();
    else if (parsed.type === "reset_stream") handlers.onResetStream();
    else if (parsed.type === "phase") handlers.onPhase?.(parsed.phase);
    else if (parsed.type === "retrying") {
      handlers.onRetrying?.({
        attempt: parsed.attempt,
        maxAttempts: parsed.maxAttempts,
        reason: parsed.reason,
      });
    }
    else if (parsed.type === "tool_start") {
      handlers.onToolEvent?.({ id: parsed.id, name: parsed.name, label: parsed.label, status: "running" });
    } else if (parsed.type === "tool_done") {
      handlers.onToolEvent?.({ id: parsed.id, name: parsed.name, label: parsed.label, status: "done", detail: parsed.detail });
    } else if (parsed.type === "tool_error") {
      handlers.onToolEvent?.({ id: parsed.id, name: parsed.name, label: parsed.label, status: "error", detail: parsed.detail });
    } else if (parsed.type === "thinking") handlers.onThinking?.(parsed.text);
    else if (parsed.type === "chunk") handlers.onChunk(parsed.text);
    else if (parsed.type === "error") {
      throw new Error(parsed.error || "Could not complete the reply. Please try again.");
    } else if (parsed.type === "done") return safeAssistantResult(parsed.result);
  }
  throw new Error("The reply was interrupted. Please try again.");
}

export async function streamAssistant(
  message: string,
  onText: (text: string) => void,
  context: {
    sent_at?: string;
    timezone?: string;
    attached_memory_ids?: string[];
    model?: string;
    thinking?: boolean;
    images?: ChatImagePayload[];
    documents?: ChatDocumentPayload[];
    ui_context?: AssistantUiContext;
    profile_interview?: boolean;
  } = {},
  onProgress?: () => void,
  onThinking?: (text: string) => void,
  signal?: AbortSignal,
  onPhase?: (phase: BridgeStreamPhase) => void,
  onToolEvent?: (event: BridgeToolActivityEvent) => void,
  onRetrying?: (event: BridgeRetryingEvent) => void,
  onReset?: () => void,
): Promise<AssistantResult> {
  const payload = {
    message,
    sent_at: new Date().toISOString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...context,
  };
  let replyParser = createReplyStreamParser();
  const onResetStream = () => {
    replyParser = createReplyStreamParser();
    onReset?.();
    onText("");
  };
  const onChunk = (chunk: string) => {
    const text = replyParser.push(chunk);
    if (text) onText(text);
  };
  if (typeof window !== "undefined" && window.AndroidBridge?.handleApiAsync) {
    return safeAssistantResult(
      await nativeRequest<unknown>(
        "assistant",
        "POST",
        payload,
        onChunk,
        onProgress,
        onThinking,
        signal,
        onResetStream,
        onPhase,
        onToolEvent,
        onRetrying,
      ),
    );
  }
  if (typeof window !== "undefined" && window.AndroidBridge) {
    throw new Error("Install the updated app to use live chat.");
  }
  const timeoutSignal = AbortSignal.timeout(300000);
  const fetchSignal =
    signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([signal, timeoutSignal])
      : signal || timeoutSignal;
  const response = await fetch("/api/assistant", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(payload),
    signal: fetchSignal,
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(result.error || "Could not send your message. Please try again.");
  }
  if (!response.body) throw new Error("The reply stream could not be opened.");
  return consumeAssistantSseStream(response.body, {
    onChunk,
    onProgress,
    onThinking,
    onResetStream,
    onPhase,
    onToolEvent,
    onRetrying,
  });
}


export async function renderPdfAttachment(
  base64Data: string,
  maxPages = 6,
): Promise<RenderedPdfResult> {
  if (typeof window === "undefined" || !window.AndroidBridge?.handleApiAsync) {
    throw new Error("PDF page rendering requires the Daydesk Android app.");
  }
  return api<RenderedPdfResult>("attachments/render-pdf", "POST", {
    data: base64Data,
    maxPages,
  });
}

async function invokeAndroidApi<T>(
  path: string,
  normalizedMethod: string,
  body: unknown,
  isWorkspaceGet: boolean,
): Promise<T> {
  const bridge = window.AndroidBridge!;
  if (bridge.handleApiAsync) {
    const result = await nativeRequest<unknown>(path, normalizedMethod, body);
    return (isWorkspaceGet ? safeWorkspaceData(result) : result) as T;
  }
  try {
    const responseStr = await Promise.resolve(
      bridge.handleApi(path, normalizedMethod, body !== undefined ? JSON.stringify(body) : ""),
    );
    const result = JSON.parse(responseStr);
    if (
      result &&
      typeof result === "object" &&
      "error" in result &&
      result.error != null &&
      (Object.keys(result).length === 1 ||
        (!("supported" in result) && !("offlineModels" in result) && String(result.error).trim() !== ""))
    ) {
      throw new Error(String(result.error) || "Could not save. Please try again.");
    }
    return (isWorkspaceGet ? safeWorkspaceData(result) : result) as T;
  } catch (e) {
    if (e instanceof Error) throw e;
    throw new Error("Could not reach your workspace. Please try again.", { cause: e });
  }
}

export async function api<T = unknown>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const normalizedMethod = method.toUpperCase();
  const normalizedPath = path.replace(/^\/+/, "").split("?")[0];
  const isWorkspaceGet = normalizedPath === "workspace" && normalizedMethod === "GET";
  if (typeof window !== "undefined" && window.AndroidBridge) {
    return invokeAndroidApi<T>(path, normalizedMethod, body, isWorkspaceGet);
  }

  const response = await fetch(`/api/${path}`, {
    method: normalizedMethod,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error("Could not reach your workspace. Please try again.");
  }
  if (!response.ok) {
    throw new Error(
      (result as { error?: string } | null)?.error || "Could not save. Please try again.",
    );
  }
  return (isWorkspaceGet ? safeWorkspaceData(result) : result) as T;
}

export function hasNativeBridge(): boolean {
  return typeof window !== "undefined" && Boolean(window.AndroidBridge);
}

export function requestNotificationPermission(): void {
  if (typeof window !== "undefined") {
    window.AndroidBridge?.requestNotificationPermission?.();
  }
}

export function listSkillsApi(): Promise<Array<{ slug: string; title: string; description: string; source?: string }>> {
  return api<Array<{ slug: string; title: string; description: string; source?: string }>>("skills", "GET");
}

export function listAutomationsApi(): Promise<Record<string, unknown>[]> {
  return api<Record<string, unknown>[]>("automations", "GET");
}

export function saveAutomationApi(
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return api<Record<string, unknown>>("automations", "POST", payload);
}

export function deleteAutomationApi(id: string): Promise<{ ok?: boolean }> {
  return api<{ ok?: boolean }>(`automations/${encodeURIComponent(id)}`, "DELETE");
}

export function runAutomationNowApi(id: string): Promise<{ ok?: boolean }> {
  return api<{ ok?: boolean }>(`automations/${encodeURIComponent(id)}/run`, "POST");
}

export function getNotificationSettingsApi(): Promise<Record<string, unknown>> {
  return api<Record<string, unknown>>("notifications/settings", "GET");
}

export function saveNotificationSettingsApi(
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return api<Record<string, unknown>>("notifications/settings", "PATCH", patch);
}


export function setTaskTrackerLinkApi(
  taskId: string,
  metricId: string | null,
): Promise<Record<string, string>> {
  return api<Record<string, string>>(
    `task-tracker-links/${encodeURIComponent(taskId)}`,
    "PUT",
    { metricId },
  );
}

export function replaceTaskTrackerLinksApi(
  links: Record<string, string>,
): Promise<Record<string, string>> {
  return api<Record<string, string>>("task-tracker-links/replace", "POST", { links });
}

export function mergeTaskTrackerLinksApi(
  links: Record<string, string>,
): Promise<Record<string, string>> {
  return api<Record<string, string>>("task-tracker-links/merge", "POST", { links });
}

export interface BrainEmbeddingStatus {
  supported: boolean;
  enabled: boolean;
  downloaded: boolean;
  downloading: boolean;
  downloadedBytes: number;
  totalBytes: number;
  downloadPercent: number;
  modelSizeMb: number;
  error: string;
  indexedChunks: number;
  indexedMemories: number;
  indexedJournal: number;
  indexing: boolean;
}

export interface VoiceOfflineModel {
  id: string;
  name: string;
  family: string;
  badge: string;
  sizeLabel: string;
  languages: string;
  exampleUse: string;
  recommended: boolean;
  downloaded: boolean;
  selected: boolean;
}

export interface VoiceSettingsStatus {
  groqConfigured: boolean;
  mode: "auto" | "online" | "offline";
  aiCleanup: boolean;
  vadEnabled: boolean;
  vadDownloaded: boolean;
  vadSupported?: boolean;
  selectedOfflineModel: string;
  downloadingModelId: string;
  downloadPhase: string;
  downloadPercent: number;
  error: string;
  offlineModels: VoiceOfflineModel[];
}

export function getBrainEmbeddingsStatusApi(): Promise<BrainEmbeddingStatus> {
  return api<BrainEmbeddingStatus>("brain/embeddings/status", "GET");
}

export function toggleBrainEmbeddingsApi(enabled: boolean): Promise<BrainEmbeddingStatus> {
  return api<BrainEmbeddingStatus>("brain/embeddings/toggle", "POST", { enabled });
}

export function downloadBrainEmbeddingsApi(): Promise<BrainEmbeddingStatus> {
  return api<BrainEmbeddingStatus>("brain/embeddings/download", "POST", {});
}

export function cancelBrainEmbeddingsDownloadApi(): Promise<BrainEmbeddingStatus> {
  return api<BrainEmbeddingStatus>("brain/embeddings/cancel", "POST", {});
}

export function reindexBrainEmbeddingsApi(): Promise<BrainEmbeddingStatus> {
  return api<BrainEmbeddingStatus>("brain/embeddings/reindex", "POST", {});
}

export function deleteBrainEmbeddingsApi(): Promise<BrainEmbeddingStatus> {
  return api<BrainEmbeddingStatus>("brain/embeddings/delete", "POST", {});
}

export function finishVoiceInputApi(): Promise<{ ok?: boolean }> {
  return api<{ ok?: boolean }>("voice/finish", "POST", {});
}

export function getVoiceSettingsApi(): Promise<VoiceSettingsStatus> {
  return api<VoiceSettingsStatus>("settings/voice", "GET");
}

export function saveVoiceSettingsApi(patch: {
  groqApiKey?: string;
  mode?: "auto" | "online" | "offline";
  aiCleanup?: boolean;
  vadEnabled?: boolean;
  selectedOfflineModel?: string;
}): Promise<VoiceSettingsStatus> {
  return api<VoiceSettingsStatus>("settings/voice", "PUT", patch);
}

export function disconnectGroqVoiceApi(): Promise<VoiceSettingsStatus> {
  return api<VoiceSettingsStatus>("settings/voice", "DELETE");
}

export function downloadVoiceModelApi(modelId: string): Promise<VoiceSettingsStatus> {
  return api<VoiceSettingsStatus>("voice/models/download", "POST", { modelId });
}

export function cancelVoiceModelDownloadApi(): Promise<VoiceSettingsStatus> {
  return api<VoiceSettingsStatus>("voice/models/cancel", "POST", {});
}

export function deleteVoiceModelApi(modelId: string): Promise<VoiceSettingsStatus> {
  return api<VoiceSettingsStatus>("voice/models/delete", "POST", { modelId });
}

export function selectVoiceModelApi(modelId: string): Promise<VoiceSettingsStatus> {
  return api<VoiceSettingsStatus>("voice/models/select", "POST", { modelId });
}
