// Isolated external store for live assistant streaming (reply + thinking).
// Keeps token-level updates inside a single leaf component so the workspace never re-renders per chunk.
export type StreamPhase = "thinking" | "answering" | "tool_running";

export type ToolActivityEvent = {
  id: string;
  name: string;
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
  durationMs?: number;
};

export type RetryStatus = {
  attempt: number;
  maxAttempts: number;
  reason?: string;
};

export type StreamSnapshot = {
  active: boolean;
  reply: string;
  thinking: string;
  hasProgress: boolean;
  startedAt: number;
  thinkingStartedAt: number | null;
  thinkingEndedAt: number | null;
  phase: StreamPhase | null;
  toolEvents: ToolActivityEvent[];
  retrying: RetryStatus | null;
};

const EMPTY_SNAPSHOT: StreamSnapshot = {
  active: false,
  reply: "",
  thinking: "",
  hasProgress: false,
  startedAt: 0,
  thinkingStartedAt: null,
  thinkingEndedAt: null,
  phase: null,
  toolEvents: [],
  retrying: null,
};

export function getThinkingDurationSec(
  snapshot: Pick<StreamSnapshot, "thinkingStartedAt" | "thinkingEndedAt">,
  now: number = Date.now(),
): number {
  if (snapshot.thinkingStartedAt === null) return 0;
  const end = snapshot.thinkingEndedAt ?? now;
  return Math.max(1, Math.round((end - snapshot.thinkingStartedAt) / 1000));
}

export class StreamChannel {
  private snapshot: StreamSnapshot = EMPTY_SNAPSHOT;
  private listeners = new Set<() => void>();

  getSnapshot(): StreamSnapshot {
    return this.snapshot;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit() {
    for (const listener of this.listeners) listener();
  }

  start() {
    this.snapshot = {
      active: true,
      reply: "",
      thinking: "",
      hasProgress: false,
      startedAt: Date.now(),
      thinkingStartedAt: null,
      thinkingEndedAt: null,
      phase: null,
      toolEvents: [],
      retrying: null,
    };
    this.emit();
  }

  setReply(reply: string) {
    if (!this.snapshot.active) return;
    const nextPhase = reply.length > 0 ? "answering" : this.snapshot.phase;
    const nextRetrying = reply.length > 0 ? null : this.snapshot.retrying;
    const nextThinkingEndedAt =
      reply.length > 0 &&
      this.snapshot.thinkingStartedAt !== null &&
      this.snapshot.thinkingEndedAt === null
        ? Date.now()
        : this.snapshot.thinkingEndedAt;
    if (
      this.snapshot.reply === reply &&
      this.snapshot.phase === nextPhase &&
      this.snapshot.retrying === nextRetrying &&
      this.snapshot.thinkingEndedAt === nextThinkingEndedAt
    ) {
      return;
    }
    this.snapshot = {
      ...this.snapshot,
      reply,
      hasProgress: true,
      phase: nextPhase,
      retrying: nextRetrying,
      thinkingEndedAt: nextThinkingEndedAt,
    };
    this.emit();
  }

  appendThinking(delta: string) {
    if (!this.snapshot.active || !delta) return;
    this.snapshot = {
      ...this.snapshot,
      thinking: this.snapshot.thinking + delta,
      hasProgress: true,
      thinkingStartedAt: this.snapshot.thinkingStartedAt ?? Date.now(),
      thinkingEndedAt: null,
      phase: "thinking",
      retrying: null,
    };
    this.emit();
  }

  setPhase(phase: StreamPhase) {
    if (!this.snapshot.active) return;
    if (this.snapshot.phase === phase && this.snapshot.hasProgress) return;
    this.snapshot = {
      ...this.snapshot,
      phase,
      hasProgress: true,
    };
    this.emit();
  }

  setRetrying(retrying: RetryStatus | null) {
    if (!this.snapshot.active) return;
    this.snapshot = {
      ...this.snapshot,
      retrying,
      hasProgress: true,
    };
    this.emit();
  }

  resetStream() {
    if (!this.snapshot.active) return;
    this.snapshot = {
      ...this.snapshot,
      reply: "",
      thinking: "",
      // Preserve turn thinking start timestamp so mid-turn retries never reset the elapsed timer to 1s.
      thinkingEndedAt: null,
      phase: null,
    };
    this.emit();
  }

  upsertToolEvent(event: ToolActivityEvent) {
    if (!this.snapshot.active) return;
    const prevTools = this.snapshot.toolEvents;
    const existingIdx = event.id
      ? prevTools.findIndex((item) => item.id === event.id)
      : -1;
    let nextTools: ToolActivityEvent[];
    if (existingIdx >= 0) {
      const updated = { ...prevTools[existingIdx], ...event };
      if (
        updated.status === "error" &&
        existingIdx > 0 &&
        prevTools[existingIdx - 1].name === updated.name &&
        prevTools[existingIdx - 1].status === "error"
      ) {
        // Collapse consecutive validation/retry error rows for the same tool into one row.
        nextTools = [
          ...prevTools.slice(0, existingIdx - 1),
          updated,
          ...prevTools.slice(existingIdx + 1),
        ];
      } else {
        nextTools = prevTools.map((item, i) => (i === existingIdx ? updated : item));
      }
    } else {
      const last = prevTools.length > 0 ? prevTools[prevTools.length - 1] : null;
      if (
        event.status === "error" &&
        last &&
        last.name === event.name &&
        last.status === "error"
      ) {
        nextTools = [...prevTools.slice(0, -1), { ...last, ...event }];
      } else {
        const duplicateIdx = prevTools.findIndex(
          (item) =>
            item.name === event.name &&
            item.status === event.status &&
            (item.detail || "") === (event.detail || ""),
        );
        if (duplicateIdx >= 0) {
          return;
        }
        nextTools = [...prevTools, event];
      }
    }
    const nextPhase = event.status === "running" ? "tool_running" : this.snapshot.phase;
    this.snapshot = {
      ...this.snapshot,
      toolEvents: nextTools,
      thinkingStartedAt: this.snapshot.thinkingStartedAt ?? Date.now(),
      thinkingEndedAt: this.snapshot.reply.length > 0 ? this.snapshot.thinkingEndedAt : null,
      phase: nextPhase,
      hasProgress: true,
      retrying: null,
    };
    this.emit();
  }

  markProgress() {
    if (!this.snapshot.active || this.snapshot.hasProgress) return;
    this.snapshot = { ...this.snapshot, hasProgress: true };
    this.emit();
  }

  finish() {
    this.snapshot = EMPTY_SNAPSHOT;
    this.emit();
  }
}

export function isToolActivityPillExpandable(
  events: ReadonlyArray<Pick<ToolActivityEvent, "label" | "status" | "detail">>,
): boolean {
  if (events.length > 1) return true;
  if (events.length === 1) {
    const single = events[0];
    // For a single non-running pill, both label and detail are already shown inline on the pill button.
    return single.status === "running" && Boolean(single.detail);
  }
  return false;
}

export function findTrailingEmptyStoppedTurn(
  messages: ReadonlyArray<{ id: string; role: string; content: string; status?: string }>,
  trimmedPrompt: string,
): { id: string; index: number } | null {
  if (!trimmedPrompt || messages.length < 2) return null;
  const last = messages[messages.length - 1];
  const prev = messages[messages.length - 2];
  if (
    last.role === "assistant" &&
    last.status === "stopped" &&
    !last.content.trim() &&
    prev.role === "user" &&
    prev.content.trim() === trimmedPrompt
  ) {
    return { id: prev.id, index: messages.length - 2 };
  }
  return null;
}

// Compute the next revealed character index for fluid ~100 chars/sec streaming.
// Scales speed smoothly when a large burst arrives so text never lags far behind.
export function smoothRevealIndex(
  shown: number,
  targetLength: number,
  dtMs: number,
  targetText: string,
  baseRate = 100,
): number {
  if (shown >= targetLength) return targetLength;
  const backlog = targetLength - shown;
  const rate =
    backlog > 80 ? Math.max(baseRate, Math.min(backlog / 0.55, 1600)) : baseRate;
  const step = Math.max(1, (dtMs / 1000) * rate);
  let next = Math.min(targetLength, shown + step);
  const whole = Math.floor(next);
  // Avoid cutting a UTF-16 surrogate pair (e.g., emoji) in half.
  if (whole > 0 && whole < targetLength) {
    const code = targetText.charCodeAt(whole - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      next = whole + 1;
    }
  }
  return Math.min(targetLength, Math.max(shown, next));
}
