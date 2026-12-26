"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Check, X } from "lucide-react";

type VoiceOrbMode = "idle" | "listening" | "processing";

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
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    cancelBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      } else if (e.key === "Tab" && controlsRef.current) {
        const focusables = Array.from(
          controlsRef.current.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      prevFocus?.focus?.();
    };
  }, [open, onCancel]);

  if (!mounted || !open) return null;

  const clampedRms = Number.isFinite(rms) ? Math.max(0, Math.min(1, rms)) : 0;
  const energy = mode === "processing" ? 0.22 : clampedRms;
  const hasTranscript = transcript.trim().length > 0;
  const statusLabel = mode === "processing" ? "Transcribing..." : "Listening...";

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
        <div ref={controlsRef} className="voice-orb-controls" role="group" aria-label="Voice actions">
          <button
            ref={cancelBtnRef}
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
            disabled={mode === "processing"}
            onClick={onDone}
          >
            <Check size={20} strokeWidth={2.3} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="voice-orb-btn voice-orb-btn-send"
            aria-label="Send voice message"
            disabled={mode === "processing"}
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
