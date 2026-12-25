"use client";

import { Check, XCircle } from "lucide-react";
import type { AiModelOption } from "@/lib/client";
import { stubSummary } from "./chat-formatters";
import { AppliedReceiptList } from "./chat-receipts";
import { PendingProposalCard } from "./chat-proposal-card";
import type { ChatMessageItemProps } from "./chat-user-message";

export function AssistantProposalSection({
  message: m,
  data,
  tagColorMap,
  tz,
  todayIso,
  animateProposal,
  isApplying,
  isDismissed,
  deselectedIndices,
  actionSnapshots,
  onApplyProposal,
  onToggleActionIndex,
  onToggleDismissProposal,
}: Pick<
  ChatMessageItemProps,
  | "message"
  | "data"
  | "tagColorMap"
  | "tz"
  | "todayIso"
  | "animateProposal"
  | "isApplying"
  | "isDismissed"
  | "deselectedIndices"
  | "actionSnapshots"
  | "onApplyProposal"
  | "onToggleActionIndex"
  | "onToggleDismissProposal"
>) {
  if (!m.proposal?.length) return null;
  if (m.applied) {
    return (
      <AppliedReceiptList
        actions={m.proposal}
        snapshots={actionSnapshots}
        data={data}
        tz={tz}
        todayIso={todayIso}
      />
    );
  }
  if (isDismissed) {
    return (
      <div className="dismissed-stub">
        <div className="dismissed-stub-text">
          <XCircle size={13.5} aria-hidden="true" />
          <span>Hidden · {stubSummary(m.proposal, data)}</span>
        </div>
        <button
          type="button"
          className="stub-restore"
          onClick={() => onToggleDismissProposal(m.id)}
        >
          Restore
        </button>
      </div>
    );
  }
  return (
    <PendingProposalCard
      messageId={m.id}
      actions={m.proposal}
      data={data}
      tagColorMap={tagColorMap}
      tz={tz}
      todayIso={todayIso}
      animateProposal={animateProposal}
      isApplying={isApplying}
      deselectedIndices={deselectedIndices}
      onApply={onApplyProposal}
      onToggleIndex={onToggleActionIndex}
      onDismiss={onToggleDismissProposal}
    />
  );
}


export function ModelPickerPopover({
  isAutoModel,
  activeModel,
  selectedModel,
  onSelectAuto,
  onClose,
  onOpenAllModels,
}: {
  isAutoModel: boolean;
  activeModel: AiModelOption | undefined;
  selectedModel: string;
  onSelectAuto: () => void;
  onClose: () => void;
  onOpenAllModels: () => void;
}) {
  return (
    <div className="model-popover" role="listbox" aria-label="AI models">
      <div className="model-pop-head">AI model</div>
      <button
        type="button"
        role="option"
        aria-selected={isAutoModel}
        className={`model-pop-item ${isAutoModel ? "is-selected" : ""}`}
        onClick={onSelectAuto}
      >
        <span className="model-pop-copy">
          <span className="model-pop-name">Auto (Recommended)</span>
          <span className="model-pop-meta">Best available model + fallback</span>
        </span>
        <span className="model-pop-right">
          <span className="model-pop-badge is-vision">Vision</span>
          {isAutoModel && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
        </span>
      </button>
      {!isAutoModel && (
        <button
          type="button"
          role="option"
          aria-selected={true}
          className="model-pop-item is-selected"
          onClick={onClose}
        >
          <span className="model-pop-copy">
            <span className="model-pop-name">
              {activeModel ? activeModel.name : selectedModel}
            </span>
            <span className="model-pop-meta">{selectedModel}</span>
          </span>
          <span className="model-pop-right">
            {activeModel && (
              <span className={`model-pop-badge ${activeModel.supportsImages ? "is-vision" : ""}`}>
                {activeModel.supportsImages ? "Vision" : "Text"}
              </span>
            )}
            <Check size={14} strokeWidth={2.5} aria-hidden="true" />
          </span>
        </button>
      )}
      <button type="button" className="model-pop-item" onClick={onOpenAllModels}>
        <span className="model-pop-copy">
          <span className="model-pop-name">All models…</span>
          <span className="model-pop-meta">Search and pick any model</span>
        </span>
      </button>
    </div>
  );
}

