import { partialReply, readSSE } from "./assistant-stream";
import { safeAssistantResult, safeWorkspaceData } from "./assistant-contract.ts";
import type { Action } from "./types";

type AssistantResult = {
  id: string;
  userId?: string;
  reply: string;
  actions?: Action[];
  proposal?: Action[];
  proposal_error?: string;
};
type BridgeEvent =
  | { type: "chunk"; text: string }
  | { type: "thinking"; text: string }
  | { type: "progress" }
  | { type: "done"; result: unknown }
  | { type: "error"; error: string };
let activeAssistantBridgeId: string | null = null;
const bridgeRequests = new Map<string, (event: BridgeEvent) => void>();
const dispatchBridgeEvent = (requestId: string, event: BridgeEvent) => {
  bridgeRequests.get(requestId)?.(event);
};

export function cancelActiveAssistant() {
  if (activeAssistantBridgeId) {
    const id = activeAssistantBridgeId;
    activeAssistantBridgeId = null;
    bridgeRequests.delete(id);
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
      listAutomations?: () => string;
      saveAutomation?: (json: string) => string;
      deleteAutomation?: (id: string) => string;
      runAutomationNow?: (id: string) => string;
      getNotificationSettings?: () => string;
      saveNotificationSettings?: (json: string) => string;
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
): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const chat = path === "assistant" && method === "POST";
    if (chat) activeAssistantBridgeId = id;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(deadline);
      bridgeRequests.delete(id);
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
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const timedOut = () => {
      cleanup();
      if (chat) window.AndroidBridge?.cancelAiRequest?.();
      reject(
        new Error(
          "The request timed out. Reopen chat to check whether your reply was saved.",
        ),
      );
    };
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(timedOut, chat ? 45000 : 180000);
    };
    touch();
    if (chat) deadline = setTimeout(timedOut, 300000);
    if (window.onAndroidApiEvent !== dispatchBridgeEvent) {
      window.onAndroidApiEvent = dispatchBridgeEvent;
    }
    bridgeRequests.set(id, (event) => {
      touch();
      if (event.type === "progress") {
        onProgress?.();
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
      if (event.type === "error") reject(new Error(event.error));
      else resolve(event.result as T);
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
  let raw = "";
  const onChunk = (chunk: string) => {
    raw += chunk;
    const text = partialReply(raw);
    if (text) onText(text);
  };
  if (typeof window !== "undefined" && window.AndroidBridge?.handleApiAsync)
    return safeAssistantResult(
      await nativeRequest<unknown>(
        "assistant",
        "POST",
        payload,
        onChunk,
        onProgress,
        onThinking,
        signal,
      ),
    );
  if (typeof window !== "undefined" && window.AndroidBridge)
    throw new Error("Install the updated app to use live chat.");
  const timeoutSignal = AbortSignal.timeout(300000);
  const fetchSignal =
    signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([signal, timeoutSignal])
      : signal || timeoutSignal;
  const response = await fetch("/api/assistant", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(payload),
    signal: fetchSignal,
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(
      result.error || "Could not send your message. Please try again.",
    );
  }
  if (!response.body) throw new Error("The reply stream could not be opened.");
  for await (const event of readSSE(response.body)) {
    const data = JSON.parse(event) as BridgeEvent;
    if (data.type === "progress") onProgress?.();
    else if (data.type === "thinking") onThinking?.(data.text);
    else if (data.type === "chunk") onChunk(data.text);
    else if (data.type === "error") throw new Error(data.error);
    else if (data.type === "done") return safeAssistantResult(data.result);
  }
  throw new Error("The reply was interrupted. Please try again.");
}

export async function api<T = unknown>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const normalizedMethod = method.toUpperCase();
  const isWorkspaceGet = path === "workspace" && normalizedMethod === "GET";
  if (typeof window !== "undefined" && window.AndroidBridge) {
    if (window.AndroidBridge.handleApiAsync) {
      const result = await nativeRequest<unknown>(path, normalizedMethod, body);
      return (isWorkspaceGet ? safeWorkspaceData(result) : result) as T;
    }
    try {
      const responseStr = await Promise.resolve(
        window.AndroidBridge.handleApi(
          path,
          normalizedMethod,
          body !== undefined ? JSON.stringify(body) : "",
        ),
      );
      const result = JSON.parse(responseStr);
      if (result && typeof result === "object" && "error" in result) {
        throw new Error(result.error || "Could not save. Please try again.");
      }
      return (isWorkspaceGet ? safeWorkspaceData(result) : result) as T;
    } catch (e) {
      if (e instanceof Error) throw e;
      throw new Error("Could not reach your workspace. Please try again.");
    }
  }

  const response = await fetch(`/api/${path}`, {
    method: normalizedMethod,
    headers:
      body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new Error("Could not reach your workspace. Please try again.");
  }
  if (!response.ok)
    throw new Error(
      (result as { error?: string } | null)?.error ||
        "Could not save. Please try again.",
    );
  return (isWorkspaceGet ? safeWorkspaceData(result) : result) as T;
}
