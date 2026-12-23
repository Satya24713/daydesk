"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";

export type VoiceState = "idle" | "listening" | "permission_needed";
export type VoiceSurface = "orb" | "inline" | null;
export type VoiceMode = "idle" | "listening" | "processing";

interface UseVoiceSessionOptions {
  onInsertTranscript: (text: string) => void;
  onSendTranscript: (text: string) => void;
}

export function useVoiceSession({
  onInsertTranscript,
  onSendTranscript,
}: UseVoiceSessionOptions) {
  const [voiceState, setVoiceState] = useState<VoiceState>("idle");
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceSurface, setVoiceSurface] = useState<VoiceSurface>(null);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>("idle");
  const [voiceRms, setVoiceRms] = useState(0);

  const voiceActionRef = useRef<"edit" | "cancel">("edit");
  const voiceCommittedRef = useRef("");
  const voiceTranscriptRef = useRef("");
  const orbPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const orbLongPressedRef = useRef(false);

  const onInsertRef = useRef(onInsertTranscript);
  const onSendRef = useRef(onSendTranscript);
  useEffect(() => {
    onInsertRef.current = onInsertTranscript;
    onSendRef.current = onSendTranscript;
  }, [onInsertTranscript, onSendTranscript]);

  const voiceActiveRef = useRef(false);
  useEffect(() => {
    voiceActiveRef.current = voiceState === "listening";
  }, [voiceState]);

  useEffect(() => {
    return () => {
      if (orbPressTimerRef.current) clearTimeout(orbPressTimerRef.current);
      if (voiceActiveRef.current) {
        try {
          window.AndroidBridge?.stopVoiceInput?.();
        } catch {
          // Ignore native teardown error on unmount.
        }
      }
    };
  }, []);

  useEffect(() => {
    const syncVoiceTranscript = (committed: string, partial: string) => {
      const combined = [committed.trim(), partial.trim()].filter(Boolean).join(" ");
      voiceTranscriptRef.current = combined;
      setVoiceTranscript(combined);
    };

    const resetVoiceUi = () => {
      voiceActionRef.current = "edit";
      setVoiceState("idle");
      setVoiceMode("idle");
      setVoiceSurface(null);
      setVoiceRms(0);
      voiceCommittedRef.current = "";
      voiceTranscriptRef.current = "";
      setVoiceTranscript("");
    };

    const onVoice = (event: Event) => {
      const detail = (event as CustomEvent<{ state?: string; text?: string }>).detail;
      const state = detail?.state || "";
      const text = (detail?.text || "").trim();
      if (state === "listening") {
        setVoiceState("listening");
        setVoiceMode("listening");
        setVoiceRms(0);
      } else if (state === "partial") {
        setVoiceState("listening");
        setVoiceMode("listening");
        syncVoiceTranscript(voiceCommittedRef.current, text);
      } else if (state === "segment") {
        setVoiceState("listening");
        setVoiceMode("listening");
        if (text) {
          voiceCommittedRef.current = voiceCommittedRef.current.trim()
            ? `${voiceCommittedRef.current.trim()} ${text}`
            : text;
          syncVoiceTranscript(voiceCommittedRef.current, "");
        }
      } else if (state === "final") {
        if (voiceActionRef.current === "cancel") {
          resetVoiceUi();
        } else if (text) {
          voiceCommittedRef.current = voiceCommittedRef.current.trim()
            ? `${voiceCommittedRef.current.trim()} ${text}`
            : text;
          syncVoiceTranscript(voiceCommittedRef.current, "");
        }
      } else if (state === "permission_needed") {
        resetVoiceUi();
        toast.info("Allow microphone permission to use voice input.");
      } else if (state === "error") {
        resetVoiceUi();
        if (text) toast.error(text);
      } else if (state === "cancelled") {
        resetVoiceUi();
      } else if (state === "ended") {
        setVoiceState("idle");
        setVoiceRms(0);
        const shouldResetIdle =
          voiceActionRef.current === "cancel" || !voiceTranscriptRef.current.trim();
        setVoiceMode((prev) =>
          shouldResetIdle ? "idle" : prev === "listening" ? "processing" : prev,
        );
      }
    };

    const onVoiceRms = (event: Event) => {
      const level = (event as CustomEvent<{ level?: number }>).detail?.level;
      const next =
        typeof level === "number" && Number.isFinite(level)
          ? Math.max(0, Math.min(1, level))
          : 0;
      setVoiceRms(next);
    };

    window.addEventListener("daydesk:voice", onVoice);
    window.addEventListener("daydesk:voice-rms", onVoiceRms);
    return () => {
      window.removeEventListener("daydesk:voice", onVoice);
      window.removeEventListener("daydesk:voice-rms", onVoiceRms);
    };
  }, []);

  const startVoice = useCallback((surface: "orb" | "inline" = "orb") => {
    if (!window.AndroidBridge?.startVoiceInput) {
      toast.info("Voice input is available in the Android app.");
      return;
    }
    voiceActionRef.current = "edit";
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    setVoiceRms(0);
    setVoiceMode("listening");
    setVoiceState("listening");
    setVoiceSurface(surface);
    try {
      window.AndroidBridge.startVoiceInput();
    } catch {
      setVoiceState("idle");
      setVoiceMode("idle");
      setVoiceSurface(null);
      toast.error("Could not start voice input.");
    }
  }, []);

  const startVoiceInline = useCallback(() => {
    startVoice("inline");
  }, [startVoice]);

  const stopVoice = useCallback(() => {
    voiceActionRef.current = "cancel";
    window.AndroidBridge?.stopVoiceInput?.();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceMode("idle");
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
  }, []);

  const handleVoiceDone = useCallback(() => {
    const text = voiceTranscriptRef.current.trim();
    voiceActionRef.current = "cancel";
    window.AndroidBridge?.stopVoiceInput?.();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceMode("idle");
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    if (text) onInsertRef.current(text);
  }, []);

  const handleVoiceSend = useCallback(() => {
    const text = voiceTranscriptRef.current.trim();
    voiceActionRef.current = "cancel";
    window.AndroidBridge?.stopVoiceInput?.();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceMode("idle");
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    if (!text) return;
    onSendRef.current(text);
  }, []);

  const clearOrbPressTimer = useCallback(() => {
    if (orbPressTimerRef.current) {
      clearTimeout(orbPressTimerRef.current);
      orbPressTimerRef.current = null;
    }
  }, []);

  const handleOrbPointerDown = useCallback(() => {
    orbLongPressedRef.current = false;
    clearOrbPressTimer();
    orbPressTimerRef.current = setTimeout(() => {
      orbPressTimerRef.current = null;
      orbLongPressedRef.current = true;
      haptic("medium");
      startVoice("orb");
    }, 350);
  }, [clearOrbPressTimer, startVoice]);

  const consumeOrbLongPress = useCallback(() => {
    if (orbLongPressedRef.current) {
      orbLongPressedRef.current = false;
      return true;
    }
    return false;
  }, []);

  return {
    voiceState,
    voiceTranscript,
    voiceSurface,
    voiceMode,
    voiceRms,
    startVoice,
    startVoiceInline,
    stopVoice,
    handleVoiceDone,
    handleVoiceSend,
    handleOrbPointerDown,
    clearOrbPressTimer,
    consumeOrbLongPress,
  };
}
