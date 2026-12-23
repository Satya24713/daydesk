"use client";
import { useEffect, useRef } from "react";
import type { Metric } from "@/lib/tracking";
import type { Task } from "@/lib/types";
import type { View } from "@/lib/workspace-helpers";

interface UseNativeEventsOptions {
  load: () => Promise<void>;
  metrics: Metric[];
  startVoice: (surface?: "orb" | "inline") => void;
  setView: (view: View) => void;
  setEditing: (task: Task | null | undefined) => void;
  setNewTrackerTrigger: (fn: (n: number) => number) => void;
  setLogMetric: (metric: Metric | null) => void;
  setPrompt: (value: string) => void;
  setAiOpen: (open: boolean) => void;
  focusPromptSoon: (delayMs: number) => void;
  onDeepLink?: () => void;
}

export function useNativeEvents({
  load,
  metrics,
  startVoice,
  setView,
  setEditing,
  setNewTrackerTrigger,
  setLogMetric,
  setPrompt,
  setAiOpen,
  focusPromptSoon,
  onDeepLink,
}: UseNativeEventsOptions) {
  const pendingLogMetricIdRef = useRef<string | null>(null);
  const metricsRef = useRef<Metric[]>(metrics);
  const startVoiceRef = useRef(startVoice);
  const onDeepLinkRef = useRef(onDeepLink);
  const loadRef = useRef(load);
  const focusPromptSoonRef = useRef(focusPromptSoon);

  useEffect(() => {
    startVoiceRef.current = startVoice;
  }, [startVoice]);

  useEffect(() => {
    onDeepLinkRef.current = onDeepLink;
  }, [onDeepLink]);

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    focusPromptSoonRef.current = focusPromptSoon;
  }, [focusPromptSoon]);

  useEffect(() => {
    metricsRef.current = metrics;
    const pendingId = pendingLogMetricIdRef.current;
    if (!pendingId || !metrics.length) return;
    const match = metrics.find((m) => m.id === pendingId);
    if (match) {
      pendingLogMetricIdRef.current = null;
      setLogMetric(match);
    }
  }, [metrics, setLogMetric]);

  useEffect(() => {
    const openSharedText = (raw: string | null | undefined) => {
      const sharedText = raw?.trim();
      if (!sharedText) return;
      onDeepLinkRef.current?.();
      const prefill = `Turn this shared note into a task, journal entry, or tracker log:\n\n${sharedText}`;
      setPrompt(prefill);
      setAiOpen(true);
      focusPromptSoonRef.current(60);
    };

    const handleWidgetAction = (raw: string | null | undefined) => {
      const trimmed = raw?.trim();
      if (!trimmed) return;
      onDeepLinkRef.current?.();
      let action = trimmed;
      let metricId = "";
      if (trimmed.startsWith("{")) {
        try {
          const parsed = JSON.parse(trimmed) as {
            action?: unknown;
            metricId?: unknown;
          };
          if (typeof parsed.action === "string") action = parsed.action;
          if (typeof parsed.metricId === "string") metricId = parsed.metricId;
        } catch {
          // Treat as raw action name
        }
      }
      if (action === "open_today") {
        setView("today");
      } else if (action === "open_tracker") {
        setView("tracker");
      } else if (action === "new_task") {
        setView("today");
        setEditing(null);
      } else if (action === "new_tracker") {
        setView("tracker");
        setNewTrackerTrigger((n) => n + 1);
      } else if (action === "open_ai") {
        void loadRef.current();
        setAiOpen(true);
        focusPromptSoonRef.current(60);
      } else if (action === "voice_orb") {
        startVoiceRef.current("orb");
      } else if (action === "log_metric" && metricId) {
        setView("tracker");
        const match = metricsRef.current.find((m) => m.id === metricId);
        if (match) {
          pendingLogMetricIdRef.current = null;
          setLogMetric(match);
        } else {
          pendingLogMetricIdRef.current = metricId;
        }
      }
    };

    if (typeof window !== "undefined") {
      const pendingShared = window.AndroidBridge?.consumePendingShare?.();
      if (pendingShared) openSharedText(pendingShared);
      const pendingWidgetAction =
        window.AndroidBridge?.consumePendingWidgetAction?.();
      if (pendingWidgetAction) handleWidgetAction(pendingWidgetAction);
    }

    const onShare = (event: Event) => {
      window.AndroidBridge?.consumePendingShare?.();
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      openSharedText(detail?.text);
    };
    const onWidgetAction = (event: Event) => {
      window.AndroidBridge?.consumePendingWidgetAction?.();
      const action = (event as CustomEvent<string>).detail;
      handleWidgetAction(action);
    };
    const onRefresh = () => {
      void loadRef.current();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        window.AndroidBridge?.flushPendingEvents?.();
        void loadRef.current();
      }
    };

    window.addEventListener("daydesk:share", onShare);
    window.addEventListener("daydesk:widget-action", onWidgetAction);
    window.addEventListener("daydesk:refresh", onRefresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("daydesk:share", onShare);
      window.removeEventListener("daydesk:widget-action", onWidgetAction);
      window.removeEventListener("daydesk:refresh", onRefresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [
    setAiOpen,
    setEditing,
    setLogMetric,
    setNewTrackerTrigger,
    setPrompt,
    setView,
  ]);
}
