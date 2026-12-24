"use client";
import { useState } from "react";
import { Modal } from "./primitives";
import { api } from "@/lib/client";
import type { Journal } from "@/lib/types";
export {
  JOURNAL_MOODS,
  parseJournalMood,
  attachJournalMood,
  JournalEntryBody,
  type JournalMood,
} from "./journal-mood";

export function JournalEditor({
  entry,
  onClose,
  onSaved,
  onJournalUpdated,
  onJournalDeleted,
}: {
  entry: Journal;
  onClose: () => void;
  onSaved: (m: string) => Promise<void>;
  onJournalUpdated?: (entry: Journal) => void;
  onJournalDeleted?: (id: string) => void;
}) {
  const [body, setBody] = useState(entry.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function save(remove = false) {
    const trimmed = body.trim();
    if (!remove && !trimmed) {
      setError("Write a thought before saving.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(
        `journal/${entry.id}`,
        remove ? "DELETE" : "PATCH",
        remove ? undefined : { body: trimmed },
      );
      if (remove) onJournalDeleted?.(entry.id);
      else onJournalUpdated?.({ ...entry, body: trimmed });
      await onSaved(remove ? "Thought deleted" : "Thought updated");
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose();
      }}
      title="Your thought"
      description="Keep the words that matter to you."
    >
      <form
        className="editor-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          Journal entry
          <textarea
            className="resize-none"
            rows={8}
            maxLength={12000}
            required
            autoFocus
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (error) setError("");
            }}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button
            className={`button ${confirm ? "danger" : "quiet"}`}
            type="button"
            disabled={busy}
            onClick={() => (confirm ? save(true) : setConfirm(true))}
          >
            {confirm ? "Confirm delete" : "Delete"}
          </button>
          <button
            className="button secondary"
            type="button"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
