import { createReplyStreamParser, readSSE } from "./assistant-stream.ts";
import { safeAssistantResult, safeWorkspaceData } from "./assistant-contract.ts";
import type { Action } from "./types";

type AssistantResult = {
  id: string;
  userId?: string;
  reply: string;
  thinking?: string;
  actions?: Action[];
  proposal?: Action[];
  proposal_error?: string;
};
type BridgeEvent =
  | { type: "chunk"; text: string }
  | { type: "thinking"; text: string }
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
    const deadline = setTimeout(timedOut, chat ? 300000 : 240000);
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(timedOut, chat ? 45000 : 180000);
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
  horizon?: "all" | "7days" | "unscheduled";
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

async function consumeAssistantSseStream(
  body: ReadableStream<Uint8Array>,
  handlers: {
    onChunk: (chunk: string) => void;
    onProgress?: () => void;
    onThinking?: (text: string) => void;
    onResetStream: () => void;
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
    else if (parsed.type === "thinking") handlers.onThinking?.(parsed.text);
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
    ui_context?: AssistantUiContext;
  } = {},
  onProgress?: () => void,
  onThinking?: (text: string) => void,
  signal?: AbortSignal,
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
    if (result && typeof result === "object" && "error" in result && result.error != null) {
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
