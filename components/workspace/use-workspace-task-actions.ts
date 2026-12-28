"use client";

import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { toast } from "sonner";
import { api } from "@/lib/client";
import { haptic } from "@/lib/haptics";
import { getLinkedTrackerId } from "@/lib/task-tracker-links";
import type { Metric } from "@/lib/tracking";
import type { AppData, Journal, Subtask, Task } from "@/lib/types";
import {
  computeOverdueTriageUpdates,
  computeSnoozeTarget,
  type createBusyLock,
} from "@/lib/workspace-helpers";

type BusyLock = ReturnType<typeof createBusyLock>;

export function useWorkspaceTaskActions({
  busyLock,
  busyIdsRef,
  setBusyIds,
  setData,
  load,
  metrics,
  overdueTasks,
  today,
  tz,
  triagingOverdue,
  setTriagingOverdue,
  setLogMetric,
}: {
  busyLock: BusyLock;
  busyIdsRef: RefObject<Set<string>>;
  setBusyIds: Dispatch<SetStateAction<Set<string>>>;
  setData: Dispatch<SetStateAction<AppData | null>>;
  load: () => Promise<void>;
  metrics: Metric[];
  overdueTasks: Task[];
  today: string;
  tz: string;
  triagingOverdue: boolean;
  setTriagingOverdue: Dispatch<SetStateAction<boolean>>;
  setLogMetric: Dispatch<SetStateAction<Metric | null>>;
}) {
  const subtaskRevRef = useRef<Map<string, number>>(new Map());

  const startBusy = useCallback(
    (id: string) => {
      if (!busyLock.acquire(id)) return false;
      setBusyIds((s) => new Set(s).add(id));
      return true;
    },
    [busyLock, setBusyIds],
  );

  const stopBusy = useCallback(
    (id: string) => {
      busyLock.release(id);
      setBusyIds((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    },
    [busyLock, setBusyIds],
  );

  const saved = useCallback(
    async (message: string) => {
      await load();
      toast.success(message);
    },
    [load],
  );

  const handleJournalUpdated = useCallback(
    (updated: Journal) => {
      setData((prev) =>
        prev
          ? {
              ...prev,
              journal: prev.journal.map((j) =>
                j.id === updated.id ? { ...j, ...updated } : j,
              ),
            }
          : prev,
      );
    },
    [setData],
  );

  const handleJournalDeleted = useCallback(
    (id: string) => {
      setData((prev) =>
        prev
          ? {
              ...prev,
              journal: prev.journal.filter((j) => j.id !== id),
              ...(prev.windowMeta
                ? {
                    windowMeta: {
                      ...prev.windowMeta,
                      totalJournalCount: Math.max(
                        0,
                        prev.windowMeta.totalJournalCount - 1,
                      ),
                    },
                  }
                : {}),
            }
          : prev,
      );
    },
    [setData],
  );

  const replaceTaskInState = useCallback(
    (taskId: string, nextTask: Task) => {
      setData((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.map((t) => (t.id === taskId ? nextTask : t)),
            }
          : prev,
      );
    },
    [setData],
  );

  const runOptimisticTaskPatch = useCallback(
    async ({
      task,
      optimisticTask,
      patch,
      undoPatch,
      onOptimisticApplied,
      onSuccess,
    }: {
      task: Task;
      optimisticTask: Task;
      patch: Record<string, unknown>;
      undoPatch: Record<string, unknown>;
      onOptimisticApplied?: () => void;
      onSuccess: (undoAction: { label: string; onClick: () => void }) => void;
    }) => {
      const previousTask: Task = { ...task };
      replaceTaskInState(task.id, optimisticTask);
      onOptimisticApplied?.();

      try {
        const updated = await api<Task>(`tasks/${task.id}`, "PATCH", patch);
        if (updated && updated.id) {
          replaceTaskInState(task.id, updated);
        }
        const undoAction = {
          label: "Undo",
          onClick: () => {
            if (!startBusy(task.id)) return;
            replaceTaskInState(task.id, previousTask);
            void api<Task>(`tasks/${task.id}`, "PATCH", undoPatch)
              .then((reconciled) => {
                if (reconciled && reconciled.id) {
                  replaceTaskInState(task.id, reconciled);
                }
              })
              .catch((e) => {
                replaceTaskInState(task.id, optimisticTask);
                toast.error((e as Error).message);
              })
              .finally(() => stopBusy(task.id));
          },
        };
        onSuccess(undoAction);
      } catch (e) {
        replaceTaskInState(task.id, previousTask);
        toast.error((e as Error).message);
      } finally {
        stopBusy(task.id);
      }
    },
    [replaceTaskInState, startBusy, stopBusy],
  );

  const runTaskDueBatch = useCallback(
    async (
      items: Array<{ id: string; due_at: string | null }>,
      rollbackDueById: Map<string, string | null>,
    ) => {
      const nextDueById = new Map(items.map((item) => [item.id, item.due_at]));
      setData((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.map((t) =>
                nextDueById.has(t.id)
                  ? { ...t, due_at: nextDueById.get(t.id) ?? t.due_at }
                  : t,
              ),
            }
          : prev,
      );
      const settled = await Promise.allSettled(
        items.map((item) =>
          api<Task>(`tasks/${item.id}`, "PATCH", { due_at: item.due_at }),
        ),
      );
      const reconciledMap = new Map<string, Task>();
      const succeededIds = new Set<string>();
      const failedIds = new Set<string>();
      let firstError: string | null = null;
      settled.forEach((outcome, index) => {
        const id = items[index].id;
        if (outcome.status === "fulfilled") {
          succeededIds.add(id);
          if (outcome.value && outcome.value.id) {
            reconciledMap.set(outcome.value.id, outcome.value);
          }
        } else {
          failedIds.add(id);
          if (!firstError) {
            firstError =
              outcome.reason instanceof Error
                ? outcome.reason.message
                : String(outcome.reason);
          }
        }
      });
      if (reconciledMap.size > 0 || failedIds.size > 0) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                tasks: prev.tasks.map((t) => {
                  const reconciled = reconciledMap.get(t.id);
                  if (reconciled) return reconciled;
                  if (failedIds.has(t.id) && rollbackDueById.has(t.id)) {
                    return { ...t, due_at: rollbackDueById.get(t.id) ?? t.due_at };
                  }
                  return t;
                }),
              }
            : prev,
        );
      }
      return { succeededIds, failedIds, firstError };
    },
    [setData],
  );

  const showCompletionToast = useCallback(
    (
      task: Task,
      completing: boolean,
      undoAction: { label: string; onClick: () => void },
    ) => {
      const linkedMetricId = completing ? getLinkedTrackerId(task.id) : "";
      const linkedMetric = linkedMetricId
        ? metrics.find((m) => m.id === linkedMetricId) || null
        : null;
      toast.success(
        completing ? "A little lighter. Task complete." : "Task reopened",
        linkedMetric
          ? {
              action: {
                label: `Log ${linkedMetric.title}`,
                onClick: () => {
                  haptic("light");
                  setLogMetric(linkedMetric);
                },
              },
              cancel: undoAction,
            }
          : { action: undoAction },
      );
    },
    [metrics, setLogMetric],
  );

  const toggle = useCallback(
    async (task: Task) => {
      if (busyIdsRef.current.has(task.id) || !startBusy(task.id)) return;
      const completing = !task.done;
      const prevSubtasks = task.subtasks ?? [];
      let nextSubtasks: Subtask[] | undefined;
      if (prevSubtasks.length > 0) {
        if (completing && prevSubtasks.some((s) => !s.done)) {
          nextSubtasks = prevSubtasks.map((s) => (s.done ? s : { ...s, done: true }));
        } else if (!completing && prevSubtasks.every((s) => s.done)) {
          nextSubtasks = prevSubtasks.map((s) => ({ ...s, done: false }));
        }
      }
      const optimisticTask: Task = {
        ...task,
        done: completing ? 1 : 0,
        completed_at: completing ? new Date().toISOString() : null,
        ...(nextSubtasks ? { subtasks: nextSubtasks } : {}),
      };
      await runOptimisticTaskPatch({
        task,
        optimisticTask,
        patch: {
          done: completing,
          ...(nextSubtasks ? { subtasks: nextSubtasks } : {}),
        },
        undoPatch: {
          done: !!task.done,
          ...(nextSubtasks ? { subtasks: prevSubtasks } : {}),
        },
        onOptimisticApplied: () => {
          if (completing) haptic("success");
        },
        onSuccess: (undoAction) => {
          showCompletionToast(task, completing, undoAction);
        },
      });
    },
    [busyIdsRef, runOptimisticTaskPatch, showCompletionToast, startBusy],
  );

  const snoozeToTomorrow = useCallback(
    async (task: Task) => {
      if (busyIdsRef.current.has(task.id) || !startBusy(task.id)) return;
      const previousDue = task.due_at;
      const previousCompletedAt = task.completed_at;
      const wasDone = !!task.done;
      const target = computeSnoozeTarget(task, today, tz);
      if (!target) {
        stopBusy(task.id);
        return;
      }
      const optimisticTask: Task = {
        ...task,
        due_at: target.nextDueAt,
        ...(wasDone ? { done: 0, completed_at: null } : {}),
      };
      await runOptimisticTaskPatch({
        task,
        optimisticTask,
        patch: {
          due_at: target.nextDueAt,
          ...(wasDone ? { done: false } : {}),
        },
        undoPatch: {
          due_at: previousDue,
          ...(wasDone
            ? {
                done: true,
                ...(previousCompletedAt
                  ? { completed_at: previousCompletedAt }
                  : {}),
              }
            : {}),
        },
        onSuccess: (undoAction) => {
          toast.success(target.toastLabel, { action: undoAction });
        },
      });
    },
    [busyIdsRef, runOptimisticTaskPatch, startBusy, stopBusy, today, tz],
  );

  const triageOverdueToToday = useCallback(async () => {
    if (triagingOverdue || !overdueTasks.length) return;
    setTriagingOverdue(true);
    const previousDueById = overdueTasks.map((t) => ({
      id: t.id,
      due_at: t.due_at,
    }));
    const previousMap = new Map(previousDueById.map((p) => [p.id, p.due_at]));
    const updates = computeOverdueTriageUpdates(overdueTasks, today, tz);
    const nextMap = new Map(updates.map((u) => [u.id, u.due_at]));
    try {
      const { succeededIds, failedIds, firstError } = await runTaskDueBatch(
        updates,
        previousMap,
      );
      if (succeededIds.size === 0) {
        toast.error(firstError || "Couldn't move overdue tasks.");
        return;
      }
      if (failedIds.size > 0) {
        toast.error(
          `Moved ${succeededIds.size} of ${updates.length} tasks; ${failedIds.size} failed.`,
        );
        return;
      }
      const movedPrevious = previousDueById.filter((p) => succeededIds.has(p.id));
      haptic("success");
      toast.success(
        `Moved ${succeededIds.size} overdue ${succeededIds.size === 1 ? "task" : "tasks"} to Today`,
        {
          duration: 5000,
          action: {
            label: "Undo",
            onClick: () => {
              void runTaskDueBatch(movedPrevious, nextMap).then(
                ({ failedIds: undoFailedIds, firstError: undoError }) => {
                  if (undoFailedIds.size > 0) {
                    toast.error(
                      undoError || "Couldn't undo all overdue task changes.",
                    );
                  }
                },
              );
            },
          },
        },
      );
    } finally {
      setTriagingOverdue(false);
    }
  }, [overdueTasks, runTaskDueBatch, setTriagingOverdue, today, triagingOverdue, tz]);

  const updateSubtasks = useCallback(
    async (task: Task, nextSubtasks: Subtask[]) => {
      const previous = task.subtasks ?? [];
      const hasSubtasks = nextSubtasks.length > 0;
      const allDone = hasSubtasks && nextSubtasks.every((s) => s.done);
      const shouldAutoComplete = !task.done && allDone;
      const shouldAutoReopen = !!task.done && hasSubtasks && !allDone;
      const nextRev = (subtaskRevRef.current.get(task.id) ?? 0) + 1;
      subtaskRevRef.current.set(task.id, nextRev);

      if (shouldAutoComplete || shouldAutoReopen) {
        if (busyIdsRef.current.has(task.id) || !startBusy(task.id)) return;
        const completing = shouldAutoComplete;
        const optimisticTask: Task = {
          ...task,
          subtasks: nextSubtasks,
          done: completing ? 1 : 0,
          completed_at: completing ? new Date().toISOString() : null,
        };
        await runOptimisticTaskPatch({
          task,
          optimisticTask,
          patch: { subtasks: nextSubtasks, done: completing },
          undoPatch: { subtasks: previous, done: !!task.done },
          onOptimisticApplied: () => {
            if (completing) haptic("success");
          },
          onSuccess: (undoAction) => {
            showCompletionToast(task, completing, undoAction);
          },
        });
        return;
      }

      setData((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.map((t) =>
                t.id === task.id ? { ...t, subtasks: nextSubtasks } : t,
              ),
            }
          : prev,
      );
      try {
        await api(`tasks/${task.id}`, "PATCH", { subtasks: nextSubtasks });
      } catch (err) {
        if (subtaskRevRef.current.get(task.id) === nextRev) {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  tasks: prev.tasks.map((t) =>
                    t.id === task.id ? { ...t, subtasks: previous } : t,
                  ),
                }
              : prev,
          );
        }
        toast.error(
          err instanceof Error ? err.message : "Couldn't update subtasks.",
        );
      }
    },
    [
      busyIdsRef,
      runOptimisticTaskPatch,
      setData,
      showCompletionToast,
      startBusy,
    ],
  );

  return {
    startBusy,
    stopBusy,
    saved,
    handleJournalUpdated,
    handleJournalDeleted,
    updateSubtasks,
    toggle,
    snoozeToTomorrow,
    triageOverdueToToday,
  };
}
