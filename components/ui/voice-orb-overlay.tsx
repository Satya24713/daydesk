"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Check, X } from "lucide-react";

export type VoiceOrbMode = "idle" | "listening" | "processing";

export type VoiceOrbOverlayProps = {
  open: boolean;
  mode: VoiceOrbMode;
  transcript: string;
  rms: number;
  onCancel: () => void;
  onDone: () => void;
  onSend: () => void;
};

export function VoiceOrbOverlay({
  open,
  mode,
  transcript,
  rms,
  onCancel,
  onDone,
  onSend,
}: VoiceOrbOverlayProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!mounted || !open) return null;

  const clampedRms = Number.isFinite(rms) ? Math.max(0, Math.min(1, rms)) : 0;
  const energy = mode === "processing" ? 0.22 : clampedRms;
  const hasTranscript = transcript.trim().length > 0;
  const statusLabel = mode === "processing" ? "Processing..." : "Listening...";

  const overlayStyle = {
    "--orb-energy": energy.toFixed(3),
  } as CSSProperties;

  return createPortal(
    <div
      className={`voice-orb-overlay ${mode === "processing" ? "is-processing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Voice input"
      style={overlayStyle}
    >
      <button
        type="button"
        className="voice-orb-scrim-dismiss"
        aria-label="Cancel voice input"
        onClick={onCancel}
        tabIndex={-1}
      />

      <div className="voice-orb-center">
        <div className="voice-orb-stage" aria-hidden="true">
          <div className="voice-orb-halo" />
          <div className="voice-orb-sphere">
            <div className="voice-orb-blob voice-orb-blob-champagne" />
            <div className="voice-orb-blob voice-orb-blob-amber" />
            <div className="voice-orb-blob voice-orb-blob-slate" />
            <div className="voice-orb-specular" />
            <div className="voice-orb-rim" />
          </div>
        </div>

        <div className="voice-orb-copy" role="status" aria-live="polite">
          <span className="voice-orb-status">{statusLabel}</span>
          <p className="voice-orb-transcript">
            {hasTranscript ? transcript : "\u00A0"}
          </p>
        </div>
      </div>

      <div className="voice-orb-controls-wrap">
        <div className="voice-orb-controls" role="group" aria-label="Voice actions">
          <button
            type="button"
            className="voice-orb-btn voice-orb-btn-cancel"
            aria-label="Cancel voice input"
            onClick={onCancel}
          >
            <X size={20} strokeWidth={2.1} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="voice-orb-btn voice-orb-btn-done"
            aria-label="Done and edit in chat"
            onClick={onDone}
          >
            <Check size={18} strokeWidth={2.3} aria-hidden="true" />
            <span>Done</span>
          </button>

          <button
            type="button"
            className="voice-orb-btn voice-orb-btn-send"
            aria-label="Send voice message"
            disabled={!hasTranscript}
            onClick={onSend}
          >
            <ArrowUp size={20} strokeWidth={2.3} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
