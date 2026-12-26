"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, X } from "lucide-react";

const INLINE_WAVE_BARS = 48;

export function InlineVoiceBar({
  transcript,
  rms,
  mode = "listening",
  onCancel,
  onDone,
  onSend,
}: {
  transcript: string;
  rms: number;
  mode?: "idle" | "listening" | "processing";
  onCancel?: () => void;
  onDone?: () => void;
  onSend?: () => void;
}) {
  const [bars, setBars] = useState<number[]>(() => Array(INLINE_WAVE_BARS).fill(0));
  const rmsRef = useRef(0);

  useEffect(() => {
    rmsRef.current = Number.isFinite(rms) ? Math.max(0, Math.min(1, rms)) : 0;
  }, [rms]);

  useEffect(() => {
    const id = setInterval(() => {
      const nextVal = rmsRef.current;
      setBars((prev) => [...prev.slice(1), nextVal]);
    }, 70);
    return () => clearInterval(id);
  }, []);

  const hasTranscript = transcript.trim().length > 0;
  const isProcessing = mode === "processing";

  return (
    <div className="voice-inline-wrap" role="group" aria-label="Inline voice dictation">
      {(hasTranscript || isProcessing) && (
        <p className="voice-inline-preview" role="status" aria-live="polite">
          {isProcessing ? "Transcribing..." : transcript}
        </p>
      )}
      <div className="voice-inline-bar">
        <button
          type="button"
          className="voice-inline-btn is-cancel"
          aria-label="Cancel voice input"
          onClick={onCancel}
        >
          <X size={16} strokeWidth={2.2} aria-hidden="true" />
        </button>

        <div className="voice-inline-wave" aria-hidden="true">
          {bars.map((val, idx) => (
            <span
              key={idx}
              className="voice-inline-wave-bar"
              style={{ transform: `scaleY(${Math.max(0.125, (3 + val * 21) / 24).toFixed(3)})` }}
            />
          ))}
        </div>

        <div className="voice-inline-actions">
          <button
            type="button"
            className="voice-inline-btn is-done"
            aria-label="Done and edit in chat"
            disabled={isProcessing}
            onClick={onDone}
          >
            <Check size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="voice-inline-btn is-send"
            aria-label="Send voice message"
            disabled={isProcessing}
            onClick={onSend}
          >
            <ArrowUp size={15} strokeWidth={2.3} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
