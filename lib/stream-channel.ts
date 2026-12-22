// Isolated external store for live assistant streaming (reply + thinking).
// Keeps token-level updates inside a single leaf component so the workspace never re-renders per chunk.
export type StreamSnapshot = {
  active: boolean;
  reply: string;
  thinking: string;
  hasProgress: boolean;
  startedAt: number;
};

const EMPTY_SNAPSHOT: StreamSnapshot = {
  active: false,
  reply: "",
  thinking: "",
  hasProgress: false,
  startedAt: 0,
};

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
    };
    this.emit();
  }

  setReply(reply: string) {
    if (!this.snapshot.active || this.snapshot.reply === reply) return;
    this.snapshot = { ...this.snapshot, reply, hasProgress: true };
    this.emit();
  }

  appendThinking(delta: string) {
    if (!this.snapshot.active || !delta) return;
    this.snapshot = {
      ...this.snapshot,
      thinking: this.snapshot.thinking + delta,
      hasProgress: true,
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
