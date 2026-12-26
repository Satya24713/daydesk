"use client";

import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
} from "react";
import { toast } from "sonner";
import {
  buildActionSnapshots,
  saveSnapshotStore,
  type AppliedActionSnapshot,
} from "@/lib/action-snapshots";
import { api } from "@/lib/client";
import { haptic } from "@/lib/haptics";
import { MOTION_DURATION } from "@/lib/motion";
import type { AppData } from "@/lib/types";
import { copyTextToClipboard } from "@/lib/workspace-helpers";
import { syncAppliedLinkedTrackers } from "./workspace-utils";

type SendPromptTextFn = (
  rawText: string,
  options?: {
    memoryIds?: string[];
    isResend?: boolean;
    isFirstMessage?: boolean;
    profileInterview?: boolean;
  },
) => Promise<void>;

export function useWorkspaceChatActions({
  data,
  dataRef,
  setData,
  beginWorkspaceLoad,
  aiRequestRef,
  aiBusyRef,
  truncatingRef,
  busyIdsRef,
  profileInterviewModeRef,
  sendPromptTextRef,
  setCopiedId,
  setRegenId,
  setDismissedProposals,
  setDeselectedActions,
  setAppliedSnapshots,
  startBusy,
  stopBusy,
  saved,
  today,
  tz,
}: {
  data: AppData | null;
  dataRef: RefObject<AppData | null>;
  setData: Dispatch<SetStateAction<AppData | null>>;
  beginWorkspaceLoad: () => () => boolean;
  aiRequestRef: RefObject<boolean>;
  aiBusyRef: RefObject<boolean>;
  truncatingRef: MutableRefObject<boolean>;
  busyIdsRef: RefObject<Set<string>>;
  profileInterviewModeRef: MutableRefObject<boolean>;
  sendPromptTextRef: RefObject<SendPromptTextFn>;
  setCopiedId: Dispatch<SetStateAction<string | null>>;
  setRegenId: Dispatch<SetStateAction<string | null>>;
  setDismissedProposals: Dispatch<SetStateAction<Set<string>>>;
  setDeselectedActions: Dispatch<SetStateAction<Record<string, Set<number>>>>;
  setAppliedSnapshots: Dispatch<SetStateAction<Record<string, AppliedActionSnapshot[]>>>;
  startBusy: (id: string) => boolean;
  stopBusy: (id: string) => void;
  saved: (message: string) => Promise<void>;
  today: string;
  tz: string;
}) {
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const regenSpinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
      if (regenSpinTimerRef.current) clearTimeout(regenSpinTimerRef.current);
    };
  }, []);

  const handleCopyReply = useCallback(
    async (id: string, text: string) => {
      const ok = await copyTextToClipboard(text);
      if (!ok) {
        toast.error("Could not copy reply.");
        return;
      }
      setCopiedId(id);
      if (copyResetTimerRef.current) clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = setTimeout(() => {
        copyResetTimerRef.current = null;
        setCopiedId((current) => (current === id ? null : current));
      }, MOTION_DURATION.copyReset);
    },
    [setCopiedId],
  );

  const truncateAndResend = useCallback(
    async ({
      truncateId,
      trimmed,
      memoryIds,
      errorMessage,
      spinMessageId,
    }: {
      truncateId: string;
      trimmed: string;
      memoryIds?: string[];
      errorMessage: string;
      spinMessageId?: string;
    }) => {
      truncatingRef.current = true;
      if (spinMessageId) {
        setRegenId(spinMessageId);
        if (regenSpinTimerRef.current) clearTimeout(regenSpinTimerRef.current);
        regenSpinTimerRef.current = setTimeout(() => {
          regenSpinTimerRef.current = null;
          setRegenId((current) => (current === spinMessageId ? null : current));
        }, MOTION_DURATION.regenerateSpin);
      }
      beginWorkspaceLoad();
      try {
        await api("assistant/truncate", "POST", { messageId: truncateId });
      } catch (e) {
        truncatingRef.current = false;
        toast.error((e as Error).message || errorMessage);
        return;
      }
      truncatingRef.current = false;
      const truncateIdx = data?.messages.findIndex((m) => m.id === truncateId) ?? -1;
      setData((current) => {
        if (!current) return current;
        const idx = current.messages.findIndex((m) => m.id === truncateId);
        if (idx === -1) return current;
        return { ...current, messages: current.messages.slice(0, idx) };
      });
      void sendPromptTextRef.current(trimmed, {
        isResend: true,
        memoryIds: memoryIds ?? [],
        isFirstMessage: truncateIdx === 0,
      });
    },
    [beginWorkspaceLoad, data?.messages, sendPromptTextRef, setData, setRegenId, truncatingRef],
  );

  const handleRegenerateReply = useCallback(
    async (id: string, userText: string, userMessageId?: string | null) => {
      const trimmed = userText.trim();
      if (!trimmed || !data?.aiConfigured || aiRequestRef.current || aiBusyRef.current || truncatingRef.current) return;
      const truncateId = userMessageId || id;
      const targetUserMsg = userMessageId
        ? data?.messages.find((m) => m.id === userMessageId)
        : undefined;
      await truncateAndResend({
        truncateId,
        trimmed,
        memoryIds: targetUserMsg?.memories?.map((m) => m.id),
        errorMessage: "Could not retry reply.",
        spinMessageId: id,
      });
    },
    [aiBusyRef, aiRequestRef, data?.aiConfigured, data?.messages, truncateAndResend, truncatingRef],
  );

  const handleEditUserMessage = useCallback(
    async (messageId: string, nextText: string) => {
      const trimmed = nextText.trim();
      if (!trimmed || !data?.aiConfigured || aiRequestRef.current || aiBusyRef.current || truncatingRef.current) return;
      const targetUserMsg = data?.messages.find((m) => m.id === messageId);
      await truncateAndResend({
        truncateId: messageId,
        trimmed,
        memoryIds: targetUserMsg?.memories?.map((m) => m.id),
        errorMessage: "Could not edit message.",
      });
    },
    [aiBusyRef, aiRequestRef, data?.aiConfigured, data?.messages, truncateAndResend, truncatingRef],
  );

  const handleToggleDismissProposal = useCallback(
    (id: string) => {
      setDismissedProposals((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [setDismissedProposals],
  );

  const handleToggleActionIndex = useCallback(
    (messageId: string, idx: number) => {
      setDeselectedActions((prev) => {
        const nextSet = new Set(prev[messageId]);
        if (nextSet.has(idx)) nextSet.delete(idx);
        else nextSet.add(idx);
        return { ...prev, [messageId]: nextSet };
      });
    },
    [setDeselectedActions],
  );

  const applyProposal = useCallback(
    async (id: string, selectedIndices?: number[]) => {
      if (busyIdsRef.current.has(id) || !startBusy(id)) return;
      try {
        const currentData = dataRef.current;
        const proposal = currentData?.messages.find((m) => m.id === id)?.proposal || [];
        const indices = selectedIndices
          ? selectedIndices.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < proposal.length)
          : proposal.map((_, idx) => idx);
        const appliedSubset = indices.map((idx) => proposal[idx]);
        const snapshots = appliedSubset.length
          ? buildActionSnapshots(appliedSubset, currentData, tz, today, proposal)
          : [];
        const applyRes = await api<{
          ok?: boolean;
          linkedTrackers?: { taskId: string; metricId: string }[];
        }>("assistant/apply", "POST", {
          messageId: id,
          ...(selectedIndices ? { selectedIndices } : {}),
        });
        await syncAppliedLinkedTrackers(applyRes?.linkedTrackers);
        if (
          appliedSubset.some(
            (a) =>
              a.type === "profile" &&
              (a.mode === "replace" || (!a.mode && a.profile_md !== undefined)),
          )
        ) {
          profileInterviewModeRef.current = false;
        }
        if (snapshots.length) {
          setAppliedSnapshots((prev) => {
            const next = { ...prev, [id]: snapshots };
            saveSnapshotStore(next);
            return next;
          });
        }
        setDeselectedActions((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        await saved("Changes applied to your workspace");
        haptic("success");
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        stopBusy(id);
      }
    },
    [busyIdsRef, dataRef, profileInterviewModeRef, saved, setAppliedSnapshots, setDeselectedActions, startBusy, stopBusy, today, tz],
  );

  const undoProposal = useCallback(
    async (id: string) => {
      if (busyIdsRef.current.has(id) || !startBusy(id)) return;
      try {
        await api<{ ok?: boolean; count?: number }>("assistant/undo", "POST", {
          messageId: id,
        });
        setAppliedSnapshots((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          saveSnapshotStore(next);
          return next;
        });
        await saved("Changes undone");
        haptic("light");
      } catch (e) {
        toast.error((e as Error).message || "Could not undo changes.");
      } finally {
        stopBusy(id);
      }
    },
    [busyIdsRef, saved, setAppliedSnapshots, startBusy, stopBusy],
  );

  return {
    handleCopyReply,
    handleRegenerateReply,
    handleEditUserMessage,
    handleToggleDismissProposal,
    handleToggleActionIndex,
    applyProposal,
    undoProposal,
  };
}
