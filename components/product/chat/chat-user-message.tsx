"use client";

import { useState } from "react";
import { Check, Copy, FileText, Paperclip, Pencil } from "lucide-react";
import type { AppliedActionSnapshot } from "@/lib/action-snapshots";
import type { AppData, Message } from "@/lib/types";
import type { TagColors } from "./chat-formatters";

export type ChatMessageItemProps = {
  message: Message;
  previousUserContent: string | null;
  previousUserId: string | null;
  data: AppData | null;
  tagColorMap: Map<string, TagColors>;
  tz: string;
  todayIso: string;
  isStreaming: boolean;
  isApplying: boolean;
  isLastAssistant: boolean;
  aiBusy: boolean;
  aiConfigured: boolean;
  animateEnter: boolean;
  animateProposal: boolean;
  isCopied: boolean;
  isRegenerating: boolean;
  isDismissed: boolean;
  deselectedIndices: Set<number> | undefined;
  actionSnapshots: AppliedActionSnapshot[] | undefined;
  onCopy: (id: string, text: string) => void;
  onRegenerate: (id: string, userText: string, userMessageId?: string | null) => void;
  onEditMessage: (id: string, nextText: string) => void;
  onApplyProposal: (id: string, selectedIndices?: number[]) => void;
  onUndoProposal?: (id: string) => void;
  onToggleActionIndex: (messageId: string, idx: number) => void;
  onToggleDismissProposal: (id: string) => void;
};

function UserMessageEditor({
  draft,
  aiBusy,
  onChange,
  onCancel,
  onSubmit,
}: {
  draft: string;
  aiBusy: boolean;
  onChange: (next: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="msg-edit-box">
      <textarea
        className="msg-edit-input"
        value={draft}
        rows={Math.min(6, Math.max(2, draft.split("\n").length))}
        autoFocus
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onCancel();
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
      <div className="msg-edit-actions">
        <button type="button" className="msg-edit-cancel" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="msg-edit-save"
          disabled={aiBusy || !draft.trim()}
          onClick={onSubmit}
        >
          Send
        </button>
      </div>
    </div>
  );
}

export function UserMessageItem({
  message: m,
  timeLabel,
  aiBusy,
  aiConfigured,
  animateEnter,
  isCopied,
  onCopy,
  onEditMessage,
}: {
  message: Message;
  timeLabel: string;
  aiBusy: boolean;
  aiConfigured: boolean;
  animateEnter: boolean;
  isCopied: boolean;
  onCopy: (id: string, content: string) => void;
  onEditMessage: (id: string, nextContent: string) => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(m.content);

  const cancelEdit = () => {
    setIsEditing(false);
    setEditDraft(m.content);
  };

  const submitEdit = () => {
    const next = editDraft.trim();
    if (!next || aiBusy) return;
    setIsEditing(false);
    onEditMessage(m.id, next);
  };

  return (
    <div className={`msg-user-group ${animateEnter ? "ai-msg-enter" : ""}`}>
      {!!m.images?.length && (
        <div className="msg-user-images">
          {m.images.map((img, idx) => (
            <img
              key={`${m.id}-img-${idx}`}
              src={img.previewUrl}
              alt={img.name}
              className="msg-user-thumb"
            />
          ))}
        </div>
      )}
      {!!m.documents?.length && (
        <div className="msg-user-memories">
          {m.documents.map((doc, idx) => (
            <span key={`${m.id}-doc-${idx}`} className="msg-user-memory msg-user-file">
              <Paperclip size={14} strokeWidth={2} aria-hidden="true" />
              <span className="msg-user-memory-label">
                {doc.name}
                {doc.kind === "pdf" && doc.pageCount ? ` · ${doc.pageCount}p` : ""}
              </span>
            </span>
          ))}
        </div>
      )}
      {!!m.memories?.length && (
        <div className="msg-user-memories">
          {m.memories.map((mem) => (
            <span key={`${m.id}-mem-${mem.id}`} className="msg-user-memory">
              <FileText size={16} strokeWidth={2} aria-hidden="true" />
              <span className="msg-user-memory-label">{mem.title}</span>
            </span>
          ))}
        </div>
      )}
      {isEditing ? (
        <UserMessageEditor
          draft={editDraft}
          aiBusy={aiBusy}
          onChange={setEditDraft}
          onCancel={cancelEdit}
          onSubmit={submitEdit}
        />
      ) : (
        <div className="msg-user">{m.content}</div>
      )}
      {!isEditing && (
        <div className="msg-footer msg-footer-user">
          {!!m.content && (
            <div
              className={`msg-actions ${isCopied ? "is-visible" : ""}`}
              role="group"
              aria-label="Message actions"
            >
              {aiConfigured && (
                <button
                  type="button"
                  className="icon-action"
                  disabled={aiBusy}
                  aria-label="Edit message"
                  title="Edit message"
                  onClick={() => {
                    setEditDraft(m.content);
                    setIsEditing(true);
                  }}
                >
                  <Pencil size={13.5} strokeWidth={1.9} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className={`icon-action ${isCopied ? "is-done" : ""}`}
                aria-label={isCopied ? "Copied" : "Copy message"}
                title={isCopied ? "Copied" : "Copy message"}
                onClick={() => onCopy(m.id, m.content)}
              >
                {isCopied ? (
                  <Check size={13.5} strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <Copy size={14} strokeWidth={1.9} aria-hidden="true" />
                )}
              </button>
            </div>
          )}
          <time className="msg-time tabular" dateTime={m.created_at}>
            {timeLabel}
          </time>
        </div>
      )}
    </div>
  );
}
