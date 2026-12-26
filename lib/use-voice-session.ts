"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { finishVoiceInputApi } from "@/lib/client";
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

  const voiceActionRef = useRef<"edit" | "send" | "cancel">("edit");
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
  const processingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRmsEmitRef = useRef(0);
  const lastRmsValRef = useRef(0);

  const clearProcessingTimer = useCallback(() => {
    if (processingTimerRef.current) {
      clearTimeout(processingTimerRef.current);
      processingTimerRef.current = null;
    }
  }, []);

  const safeStopNativeVoice = useCallback(() => {
    voiceActiveRef.current = false;
    try {
      window.AndroidBridge?.stopVoiceInput?.();
    } catch {
      // Ignore native teardown error.
    }
  }, []);

  useEffect(() => {
    voiceActiveRef.current = voiceState === "listening";
  }, [voiceState]);

  useEffect(() => {
    return () => {
      if (orbPressTimerRef.current) clearTimeout(orbPressTimerRef.current);
      clearProcessingTimer();
      if (voiceActiveRef.current) {
        safeStopNativeVoice();
      }
    };
  }, [clearProcessingTimer, safeStopNativeVoice]);

  useEffect(() => {
    const syncVoiceTranscript = (committed: string, partial: string) => {
      const combined = [committed.trim(), partial.trim()].filter(Boolean).join(" ");
      voiceTranscriptRef.current = combined;
      setVoiceTranscript(combined);
    };

    const resetVoiceUi = () => {
      clearProcessingTimer();
      voiceActiveRef.current = false;
      voiceActionRef.current = "edit";
      setVoiceState("idle");
      setVoiceMode("idle");
      setVoiceSurface(null);
      lastRmsValRef.current = 0;
      setVoiceRms(0);
      voiceCommittedRef.current = "";
      voiceTranscriptRef.current = "";
      setVoiceTranscript("");
    };

    const commitVoiceText = (text: string) => {
      if (!text) return;
      voiceCommittedRef.current = voiceCommittedRef.current.trim()
        ? `${voiceCommittedRef.current.trim()} ${text}`
        : text;
      syncVoiceTranscript(voiceCommittedRef.current, "");
    };

    const handleVoiceEnded = () => {
      voiceActiveRef.current = false;
      setVoiceState("idle");
      lastRmsValRef.current = 0;
      setVoiceRms(0);
      const shouldResetIdle =
        voiceActionRef.current === "cancel" || !voiceTranscriptRef.current.trim();
      setVoiceMode((prev) =>
        shouldResetIdle ? "idle" : prev === "listening" ? "processing" : prev,
      );
      if (shouldResetIdle) setVoiceSurface(null);
      clearProcessingTimer();
      if (!shouldResetIdle) {
        processingTimerRef.current = setTimeout(() => {
          processingTimerRef.current = null;
          setVoiceMode((prev) => {
            if (prev === "processing") {
              setVoiceSurface(null);
              return "idle";
            }
            return prev;
          });
        }, 6000);
      }
    };

    const onVoice = (event: Event) => {
      const detail = (event as CustomEvent<{ state?: string; text?: string }>).detail;
      const state = detail?.state || "";
      const text = (detail?.text || "").trim();
      if (state === "listening") {
        clearProcessingTimer();
        voiceActiveRef.current = true;
        setVoiceState("listening");
        setVoiceMode("listening");
        lastRmsValRef.current = 0;
        setVoiceRms(0);
        return;
      }
      if (state === "processing") {
        clearProcessingTimer();
        voiceActiveRef.current = false;
        setVoiceState("idle");
        setVoiceMode("processing");
        lastRmsValRef.current = 0;
        setVoiceRms(0);
        return;
      }
      if (state === "partial" || state === "segment") {
        clearProcessingTimer();
        setVoiceState("listening");
        setVoiceMode("listening");
        if (state === "partial") syncVoiceTranscript(voiceCommittedRef.current, text);
        else commitVoiceText(text);
        return;
      }
      if (state === "final") {
        clearProcessingTimer();
        const action = voiceActionRef.current;
        if (action === "cancel") {
          resetVoiceUi();
        } else {
          commitVoiceText(text);
          const finalText = voiceTranscriptRef.current.trim();
          resetVoiceUi();
          if (finalText) {
            if (action === "send") onSendRef.current(finalText);
            else onInsertRef.current(finalText);
          }
        }
        return;
      }
      if (state === "permission_needed") {
        resetVoiceUi();
        toast.info("Allow microphone permission to use voice input.");
      } else if (state === "error") {
        resetVoiceUi();
        if (text) toast.error(text);
      } else if (state === "cancelled") {
        resetVoiceUi();
      } else if (state === "ended") {
        handleVoiceEnded();
      }
    };

    const onVoiceRms = (event: Event) => {
      const nowMs = performance.now();
      if (nowMs - lastRmsEmitRef.current < 65) return;
      const level = (event as CustomEvent<{ level?: number }>).detail?.level;
      const raw =
        typeof level === "number" && Number.isFinite(level)
          ? Math.max(0, Math.min(1, level))
          : 0;
      const quantized = Math.round(raw * 50) / 50;
      if (quantized === lastRmsValRef.current) return;
      lastRmsEmitRef.current = nowMs;
      lastRmsValRef.current = quantized;
      setVoiceRms(quantized);
    };

    window.addEventListener("daydesk:voice", onVoice);
    window.addEventListener("daydesk:voice-rms", onVoiceRms);
    return () => {
      window.removeEventListener("daydesk:voice", onVoice);
      window.removeEventListener("daydesk:voice-rms", onVoiceRms);
    };
  }, [clearProcessingTimer]);

  const startVoice = useCallback((surface: "orb" | "inline" = "orb") => {
    if (!window.AndroidBridge?.startVoiceInput) {
      toast.info("Voice input is available in the Android app.");
      return;
    }
    clearProcessingTimer();
    voiceActionRef.current = "edit";
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    voiceActiveRef.current = true;
    setVoiceTranscript("");
    lastRmsValRef.current = 0;
    setVoiceRms(0);
    setVoiceMode("listening");
    setVoiceState("listening");
    setVoiceSurface(surface);
    try {
      window.AndroidBridge.startVoiceInput();
    } catch {
      voiceActiveRef.current = false;
      setVoiceState("idle");
      setVoiceMode("idle");
      setVoiceSurface(null);
      toast.error("Could not start voice input.");
    }
  }, [clearProcessingTimer]);

  const startVoiceInline = useCallback(() => {
    startVoice("inline");
  }, [startVoice]);

  const stopVoice = useCallback(() => {
    clearProcessingTimer();
    voiceActionRef.current = "cancel";
    safeStopNativeVoice();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceMode("idle");
    lastRmsValRef.current = 0;
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
  }, [clearProcessingTimer, safeStopNativeVoice]);

  const handleVoiceDone = useCallback(() => {
    const text = voiceTranscriptRef.current.trim();
    if (voiceActiveRef.current && !text) {
      voiceActionRef.current = "edit";
      voiceActiveRef.current = false;
      setVoiceState("idle");
      setVoiceMode("processing");
      lastRmsValRef.current = 0;
      setVoiceRms(0);
      void finishVoiceInputApi().catch(() => {
        safeStopNativeVoice();
        setVoiceSurface(null);
        setVoiceMode("idle");
      });
      return;
    }
    clearProcessingTimer();
    voiceActionRef.current = "cancel";
    safeStopNativeVoice();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceMode("idle");
    lastRmsValRef.current = 0;
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    if (text) onInsertRef.current(text);
  }, [clearProcessingTimer, safeStopNativeVoice]);

  const handleVoiceSend = useCallback(() => {
    const text = voiceTranscriptRef.current.trim();
    if (voiceActiveRef.current && !text) {
      voiceActionRef.current = "send";
      voiceActiveRef.current = false;
      setVoiceState("idle");
      setVoiceMode("processing");
      lastRmsValRef.current = 0;
      setVoiceRms(0);
      void finishVoiceInputApi().catch(() => {
        safeStopNativeVoice();
        setVoiceSurface(null);
        setVoiceMode("idle");
      });
      return;
    }
    clearProcessingTimer();
    voiceActionRef.current = "cancel";
    safeStopNativeVoice();
    setVoiceSurface(null);
    setVoiceState("idle");
    setVoiceMode("idle");
    lastRmsValRef.current = 0;
    setVoiceRms(0);
    voiceCommittedRef.current = "";
    voiceTranscriptRef.current = "";
    setVoiceTranscript("");
    if (!text) return;
    onSendRef.current(text);
  }, [clearProcessingTimer, safeStopNativeVoice]);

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
