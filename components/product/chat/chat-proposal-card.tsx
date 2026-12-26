"use client";

import { memo, useMemo, type CSSProperties } from "react";
import { AlertCircle, AlertTriangle, Trash2 } from "lucide-react";
import type { Action, AppData } from "@/lib/types";
import {
  type TagColors,
  actionTitle,
  primaryCtaLabel,
} from "./chat-formatters";
import {
  DefaultProposalRow,
  JournalProposalRow,
  MemoryProposalRow,
  ReminderProposalRow,
  MetricEntryProposalRow,
  MetricProposalRow,
  ProfileProposalRow,
  TaskProposalRow,
  type ProposalRowBaseProps,
} from "./chat-proposal-rows";

type PendingProposalCardProps = {
  messageId: string;
  actions: Action[];
  data: AppData | null;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  todayIso: string;
  animateProposal: boolean;
  isApplying: boolean;
  deselectedIndices: Set<number> | undefined;
  onApply: (id: string, selectedIndices?: number[]) => void;
  onToggleIndex: (messageId: string, idx: number) => void;
  onDismiss: (id: string) => void;
};


function PendingProposalRow({
  action: a,
  actions,
  data,
  tagColorMap,
  tz,
  todayIso,
  checked,
  showCheck,
  isApplying,
  isLinkedParent,
  isBrokenTarget,
  isBrokenRef,
  onToggle,
}: {
  action: Action;
  actions: Action[];
  data: AppData | null;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  todayIso: string;
  checked: boolean;
  showCheck: boolean;
  isApplying: boolean;
  isLinkedParent: boolean;
  isBrokenTarget: boolean;
  isBrokenRef: boolean;
  onToggle: () => void;
}) {
  const title = actionTitle(a, data, actions);
  const baseProps: ProposalRowBaseProps = {
    action: a,
    title,
    checked,
    showCheck,
    isApplying,
    onToggle,
  };

  if (a.type === "task" || a.type === "task_update" || a.type === "task_delete") {
    return (
      <TaskProposalRow
        {...baseProps}
        data={data}
        tagColorMap={tagColorMap}
        tz={tz}
        todayIso={todayIso}
      />
    );
  }
  if (a.type === "metric" || a.type === "metric_update") {
    return (
      <MetricProposalRow
        {...baseProps}
        data={data}
        isLinkedParent={isLinkedParent}
        isBrokenTarget={isBrokenTarget}
      />
    );
  }
  if (
    a.type === "metric_entry" ||
    a.type === "metric_entry_update" ||
    a.type === "metric_entry_delete"
  ) {
    return (
      <MetricEntryProposalRow
        {...baseProps}
        actions={actions}
        data={data}
        tz={tz}
        todayIso={todayIso}
        isBroken={isBrokenRef}
      />
    );
  }
  if (a.type === "journal" || a.type === "journal_update") {
    return (
      <JournalProposalRow
        action={a}
        checked={checked}
        showCheck={showCheck}
        isApplying={isApplying}
        onToggle={onToggle}
      />
    );
  }
  if (a.type === "memory" || a.type === "memory_update") {
    return <MemoryProposalRow {...baseProps} />;
  }
  if (a.type === "reminder" || a.type === "reminder_update") {
    return <ReminderProposalRow {...baseProps} />;
  }
  if (a.type === "profile") {
    return <ProfileProposalRow {...baseProps} />;
  }
  return <DefaultProposalRow {...baseProps} />;
}

export const PendingProposalCard = memo(function PendingProposalCard({
  messageId,
  actions,
  data,
  tagColorMap,
  tz,
  todayIso,
  animateProposal,
  isApplying,
  deselectedIndices,
  onApply,
  onToggleIndex,
  onDismiss,
}: PendingProposalCardProps) {
  const total = actions.length;
  const {
    selectedIndices,
    hasAnyDelete,
    brokenRefs,
    brokenTargets,
    referencedMetricIndices,
  } = useMemo(() => {
    const selected: number[] = [];
    const broken = new Set<number>();
    const targets = new Set<number>();
    const referenced = new Set<number>();
    let anyDelete = false;
    actions.forEach((a, i) => {
      const isSelected = !deselectedIndices?.has(i);
      if (isSelected) selected.push(i);
      if (a.type.endsWith("_delete")) anyDelete = true;
      if (a.type === "metric_entry" && typeof a.metric_ref === "number") {
        referenced.add(a.metric_ref);
        if (isSelected && deselectedIndices?.has(a.metric_ref)) {
          broken.add(i);
          targets.add(a.metric_ref);
        }
      }
    });
    return {
      selectedIndices: selected,
      hasAnyDelete: anyDelete,
      brokenRefs: broken,
      brokenTargets: targets,
      referencedMetricIndices: referenced,
    };
  }, [actions, deselectedIndices]);
  const selectedCount = selectedIndices.length;
  const isSingleDelete = total === 1 && actions[0].type.endsWith("_delete");
  const hasBrokenLink = brokenRefs.size > 0;
  const canApply = !isApplying && selectedCount > 0 && !hasBrokenLink;
  const railColor = hasBrokenLink ? "#d97706" : "#93c5fd";

  return (
    <section
      className={`action-card ${isSingleDelete || hasAnyDelete ? "is-destructive" : ""} ${animateProposal ? "ai-proposal-enter" : ""}`}
      aria-label={total === 1 ? "Suggested change" : `${total} suggested changes`}
    >
      <div className="row-stack" style={{ "--link-rail": railColor } as CSSProperties}>
        {actions.map((a, i) => (
          <PendingProposalRow
            key={i}
            action={a}
            actions={actions}
            data={data}
            tagColorMap={tagColorMap}
            tz={tz}
            todayIso={todayIso}
            checked={!deselectedIndices?.has(i)}
            showCheck={total > 1}
            isApplying={isApplying}
            isLinkedParent={referencedMetricIndices.has(i)}
            isBrokenTarget={brokenTargets.has(i)}
            isBrokenRef={brokenRefs.has(i)}
            onToggle={() => onToggleIndex(messageId, i)}
          />
        ))}
      </div>

      {hasBrokenLink && (
        <div className="inline-note is-warn" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>Select the new tracker together with its entry to apply.</span>
        </div>
      )}

      {isSingleDelete && (
        <div className="inline-note is-danger">
          <AlertCircle size={14} aria-hidden="true" />
          <span>Permanently removes this item from your workspace.</span>
        </div>
      )}

      <div className="card-footer">
        {isSingleDelete ? (
          <>
            <button
              type="button"
              className="btn btn-delete-soft"
              disabled={!canApply}
              onClick={() => onApply(messageId)}
            >
              <Trash2 size={13.5} aria-hidden="true" />
              <span>{isApplying ? "Deleting…" : "Delete"}</span>
            </button>
            <button
              type="button"
              className="btn btn-quiet"
              disabled={isApplying}
              onClick={() => onDismiss(messageId)}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            {total > 1 ? (
              <span className="card-footer-status tabular">
                {selectedCount} of {total} selected
              </span>
            ) : actions[0].type === "journal" ? (
              <span className="card-footer-status">Verbatim kept</span>
            ) : (
              <span />
            )}
            <div className="card-footer-btns">
              <button
                type="button"
                className="btn btn-quiet"
                disabled={isApplying}
                onClick={() => onDismiss(messageId)}
              >
                Dismiss
              </button>
              <button
                type="button"
                className="btn btn-ink tabular"
                disabled={!canApply}
                onClick={() =>
                  onApply(messageId, selectedCount < total ? selectedIndices : undefined)
                }
              >
                {isApplying ? "Saving…" : primaryCtaLabel(actions, selectedCount, total)}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
});
