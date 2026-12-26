"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Brain, Check, ChevronRight } from "lucide-react";
import type { ToolActivityEvent } from "@/lib/stream-channel";
import { AssistantMarkdown } from "../assistant-markdown";

export const ThinkingBlock = memo(function ThinkingBlock({
  text = "",
  toolEvents = [],
  streaming = false,
  defaultOpen = false,
  startedAt = null,
  endedAt = null,
  durationSec,
}: {
  text?: string;
  toolEvents?: ToolActivityEvent[];
  streaming?: boolean;
  defaultOpen?: boolean;
  startedAt?: number | null;
  endedAt?: number | null;
  durationSec?: number;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [elapsedSec, setElapsedSec] = useState(() => {
    if (durationSec && durationSec > 0) return durationSec;
    if (startedAt != null) {
      const end = endedAt ?? Date.now();
      return Math.max(1, Math.round((end - startedAt) / 1000));
    }
    return 0;
  });
  const [throttledText, setThrottledText] = useState(text);
  const startedAtRef = useRef<number | null>(startedAt);
  const userToggledRef = useRef(false);
  const prevStreamingRef = useRef(streaming);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const hasText = text.length > 0;
  const hasTools = toolEvents.length > 0;
  const activeTool = hasTools
    ? [...toolEvents].reverse().find((ev) => ev.status === "running")
    : undefined;
  const isActive = streaming || Boolean(activeTool);
  const hasError = toolEvents.some((ev) => ev.status === "error");
  const isExpandable = hasText || toolEvents.length > 1;
  const isOpen = isExpandable && open;

  useEffect(() => {
    const delay = isActive ? 140 : 0;
    const timer = window.setTimeout(() => setThrottledText(text), delay);
    return () => window.clearTimeout(timer);
  }, [text, isActive]);

  const effectiveText = isActive ? throttledText || text : text;
  const cleanedThought = useMemo(
    () =>
      effectiveText
        ? effectiveText
            .replace(/\\n/g, "\n")
            .replace(
              /\b\d{4}-\d{2}-\d{2}T(\d{2}:\d{2}):\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g,
              "$1",
            )
        : "",
    [effectiveText],
  );
  const formattedText = cleanedThought ? (
    <AssistantMarkdown content={cleanedThought} compact />
  ) : null;

  useEffect(() => {
    if (prevStreamingRef.current && !isActive && !userToggledRef.current) {
      const timer = window.setTimeout(() => setOpen(false), 0);
      prevStreamingRef.current = isActive;
      return () => window.clearTimeout(timer);
    }
    prevStreamingRef.current = isActive;
  }, [isActive]);

  useEffect(() => {
    if (startedAt != null) {
      startedAtRef.current = startedAt;
    }
  }, [startedAt]);

  useEffect(() => {
    if (!isActive) return;
    if (startedAtRef.current === null) {
      startedAtRef.current = startedAt ?? Date.now();
    }
    const tick = () => {
      const anchor = startedAt ?? startedAtRef.current;
      if (anchor !== null) {
        setElapsedSec(Math.max(1, Math.round((Date.now() - anchor) / 1000)));
      }
    };
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [isActive, startedAt]);

  useEffect(() => {
    if (isActive && isOpen && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [effectiveText, isActive, isOpen]);

  if (!hasText && !hasTools) return null;

  const displaySec =
    durationSec && durationSec > 0
      ? durationSec
      : startedAt != null && endedAt != null
        ? Math.max(1, Math.round((endedAt - startedAt) / 1000))
        : elapsedSec;

  const primaryLabel = activeTool
    ? activeTool.label
    : isActive
      ? displaySec > 0
        ? `Thinking… ${displaySec}s`
        : "Thinking…"
      : hasText
        ? displaySec > 0
          ? `Thought for ${displaySec}s`
          : "Thought process"
        : toolEvents.length > 1
          ? `${toolEvents.length} workspace checks`
          : toolEvents[0].label;

  const metaText =
    hasText && hasTools && !activeTool
      ? `${toolEvents.length} ${toolEvents.length === 1 ? "tool" : "tools"}`
      : !hasText && !activeTool && toolEvents.length === 1
        ? toolEvents[0].detail
        : undefined;

  return (
    <div
      className={`thinking-card ${isOpen ? "is-open" : ""} ${!hasText && hasError ? "is-error" : ""} ${isExpandable ? "" : "is-static"}`}
    >
      <button
        type="button"
        className="thinking-toggle"
        aria-expanded={isExpandable ? isOpen : undefined}
        disabled={!isExpandable}
        onClick={
          isExpandable
            ? () => {
                userToggledRef.current = true;
                setOpen((v) => !v);
              }
            : undefined
        }
      >
        <span className="thinking-toggle-left">
          {isActive ? (
            <span className="thinking-dot" aria-hidden="true" />
          ) : !hasText && hasError ? (
            <AlertCircle size={13} strokeWidth={2.2} className="thinking-icon is-error" aria-hidden="true" />
          ) : !hasText ? (
            <Check size={13} strokeWidth={2.4} className="thinking-icon is-done" aria-hidden="true" />
          ) : (
            <Brain size={13} strokeWidth={2} className="thinking-icon" aria-hidden="true" />
          )}
          <span className="thinking-title">{primaryLabel}</span>
          {metaText ? (
            <span className="thinking-meta">
              {hasText ? "· " : ""}
              {metaText}
            </span>
          ) : null}
        </span>
        {isExpandable && (
          <ChevronRight
            size={14}
            strokeWidth={2}
            className="thinking-chevron"
            aria-hidden="true"
          />
        )}
      </button>
      {isExpandable && (
        <div className="thinking-collapse" aria-hidden={!isOpen}>
          <div className="thinking-collapse-inner">
            {hasTools && (
              <div className="thinking-tools">
                {toolEvents.map((ev) => (
                  <div key={ev.id} className={`thinking-tool-row is-${ev.status}`}>
                    <span className="thinking-tool-icon" aria-hidden="true">
                      {ev.status === "running" ? (
                        <span className="thinking-dot" />
                      ) : ev.status === "error" ? (
                        <AlertCircle size={12} strokeWidth={2.2} />
                      ) : (
                        <Check size={12} strokeWidth={2.4} />
                      )}
                    </span>
                    <span className="thinking-tool-label">{ev.label}</span>
                    {ev.detail ? (
                      <span className="thinking-tool-detail">{ev.detail}</span>
                    ) : null}
                    {ev.durationMs && ev.durationMs > 0 ? (
                      <span className="thinking-tool-dur tabular">
                        {ev.durationMs >= 1000
                          ? `${(ev.durationMs / 1000).toFixed(1)}s`
                          : `${ev.durationMs}ms`}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            {hasText && (
              <div ref={bodyRef} className="thinking-body">
                <div className="thinking-body-rail">{formattedText}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
