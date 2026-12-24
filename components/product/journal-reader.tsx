"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  ChevronLeft,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "@/lib/client";
import { formatDue } from "@/lib/dates";
import type { Journal } from "@/lib/types";
import {
  JOURNAL_MOODS,
  JournalMarkdown,
  attachJournalMood,
  parseJournalMood,
  type JournalMood,
} from "./journal-mood";

/** Split a journal body (without mood tag) into a display title and remaining body. */
export function splitJournalEntry(rawBody: string): {
  mood: JournalMood | null;
  title: string;
  preview: string;
  rest: string;
  content: string;
} {
  const { mood, content } = parseJournalMood(rawBody || "");
  const trimmed = content.trim();
  if (!trimmed) {
    return { mood, title: "Untitled thought", preview: "", rest: "", content: "" };
  }
  const lines = trimmed.split("\n");
  const firstIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstIdx < 0) {
    return { mood, title: "Untitled thought", preview: "", rest: "", content: trimmed };
  }
  const rawFirst = lines[firstIdx].trim();
  const title = rawFirst.replace(/^#{1,3}\s+/, "").replace(/^[-*•]\s+/, "").trim() || rawFirst;
  const remainingLines = lines.slice(firstIdx + 1);
  const rest = remainingLines.join("\n").trim();
  const previewLine =
    remainingLines
      .map((l) => l.trim())
      .find((l) => l.length > 0)
      ?.replace(/^#{1,3}\s+/, "")
      .replace(/^[-*•]\s+/, "") || "";
  return { mood, title, preview: previewLine, rest, content: trimmed };
}

function JournalReaderHeader({
  editing,
  busy,
  canSave,
  onCancel,
  onSave,
  onClose,
  onStartEdit,
}: {
  editing: boolean;
  busy: boolean;
  canSave: boolean;
  onCancel: () => void;
  onSave: () => void;
  onClose: () => void;
  onStartEdit: () => void;
}) {
  return (
    <div className="jn-reader-header-wrap">
      <header className="jn-reader-header">
        {editing ? (
          <>
            <button type="button" className="jn-nav-btn" disabled={busy} onClick={onCancel}>
              Cancel
            </button>
            <button
              type="button"
              className="jn-reader-save-btn"
              disabled={!canSave || busy}
              onClick={onSave}
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="jn-nav-btn" onClick={onClose}>
              <ChevronLeft size={18} aria-hidden="true" />
              <span>Journal</span>
            </button>
            <button type="button" className="jn-edit-btn" onClick={onStartEdit}>
              Edit
            </button>
          </>
        )}
      </header>
    </div>
  );
}

function JournalReaderFooter({
  editing,
  busy,
  wordCount,
  confirmDelete,
  entryBody,
  onClose,
  onReflect,
  onExtractActions,
  onDelete,
}: {
  editing: boolean;
  busy: boolean;
  wordCount: number;
  confirmDelete: boolean;
  entryBody: string;
  onClose: () => void;
  onReflect: (value: string) => void;
  onExtractActions: (value: string) => void;
  onDelete: () => void;
}) {
  return (
    <div className="jn-reader-footer-wrap">
      <footer className="jn-reader-footer">
        {editing ? (
          <>
            <span className="jn-edit-status">
              {wordCount} {wordCount === 1 ? "word" : "words"}
            </span>
            <button
              type="button"
              className={`jn-delete-btn ${confirmDelete ? "is-confirm" : ""}`}
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{confirmDelete ? "Confirm delete" : "Delete"}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="jn-footer-ai-btn"
              onClick={() => {
                onClose();
                onReflect(
                  `Help me reflect on this journal entry and suggest a small next step. Do not save a duplicate entry.\n\n${entryBody.slice(0, 5000)}`,
                );
              }}
            >
              <span>Reflect</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="jn-footer-ai-btn"
              onClick={() => {
                onClose();
                onExtractActions(
                  `Extract any concrete follow-up tasks (reminders/next steps mentioned) and/or tracker log entries (matching my existing trackers) from this journal entry as reviewable Proposal Cards. Do NOT create a duplicate journal entry.\n\n${entryBody.slice(0, 5000)}`,
                );
              }}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Extract actions</span>
            </button>
            <button
              type="button"
              className={`jn-delete-btn ${confirmDelete ? "is-confirm" : ""}`}
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{confirmDelete ? "Confirm" : "Delete"}</span>
            </button>
          </>
        )}
      </footer>
    </div>
  );
}

export function JournalReaderOverlay({
  entry,
  tz,
  onClose,
  onSaved,
  onReflect,
  onExtractActions,
  onJournalUpdated,
  onJournalDeleted,
}: {
  entry: Journal;
  tz: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
  onReflect: (value: string) => void;
  onExtractActions: (value: string) => void;
  onJournalUpdated?: (entry: Journal) => void;
  onJournalDeleted?: (id: string) => void;
}) {
  const parsed = useMemo(() => splitJournalEntry(entry.body), [entry.body]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(parsed.content);
  const [draftMood, setDraftMood] = useState<JournalMood | null>(parsed.mood);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const editingRef = useRef(editing);
  const lastEntryIdRef = useRef(entry.id);

  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  useEffect(() => {
    const switchedEntry = lastEntryIdRef.current !== entry.id;
    lastEntryIdRef.current = entry.id;
    if (!switchedEntry && editingRef.current) return;
    setDraft(parsed.content);
    setDraftMood(parsed.mood);
    setConfirmDelete(false);
    setError("");
  }, [entry.id, parsed.content, parsed.mood]);

  const cancelEdit = () => {
    setEditing(false);
    setDraft(parsed.content);
    setDraftMood(parsed.mood);
    setError("");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      if (editing) {
        setEditing(false);
        setDraft(parsed.content);
        setDraftMood(parsed.mood);
        setError("");
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, editing, onClose, parsed.content, parsed.mood]);

  async function saveChanges() {
    const trimmed = draft.trim();
    if (!trimmed) {
      setError("Write a thought before saving.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const nextBody = attachJournalMood(trimmed, draftMood);
      await api(`journal/${entry.id}`, "PATCH", {
        body: nextBody,
        ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
      });
      onJournalUpdated?.({ ...entry, body: nextBody });
      await onSaved("Thought updated");
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteEntry() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(`journal/${entry.id}`, "DELETE");
      onJournalDeleted?.(entry.id);
      await onSaved("Thought deleted");
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const wordCount = draft.trim() ? draft.trim().split(/\s+/).length : 0;
  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="jn-reader-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={editing ? "Edit thought" : parsed.title}
    >
      <JournalReaderHeader
        editing={editing}
        busy={busy}
        canSave={Boolean(draft.trim())}
        onCancel={cancelEdit}
        onSave={() => void saveChanges()}
        onClose={onClose}
        onStartEdit={() => {
          setEditing(true);
          setConfirmDelete(false);
        }}
      />

      <div className="jn-reader-scroll">
        {editing ? (
          <div className="jn-editor-wrap">
            <div
              className="jn-tag-row"
              style={{ marginTop: 0 }}
              role="group"
              aria-label="Mood or context tag"
            >
              {JOURNAL_MOODS.map((mood) => {
                const active = draftMood === mood;
                return (
                  <button
                    key={mood}
                    type="button"
                    aria-pressed={active}
                    className="jn-tag-pill"
                    onClick={() => setDraftMood((cur) => (cur === mood ? null : mood))}
                  >
                    {active && <span className="jn-tag-dot" aria-hidden="true" />}
                    <span>{mood}</span>
                  </button>
                );
              })}
            </div>
            {error && (
              <p className="jn-editor-error" role="alert">
                {error}
              </p>
            )}
            <textarea
              className="jn-editor-textarea"
              aria-label="Journal entry"
              maxLength={12000 - (draftMood ? attachJournalMood("x", draftMood).length - 1 : 0)}
              autoFocus
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                if (error) setError("");
              }}
              placeholder="Write your thought…"
            />
          </div>
        ) : (
          <>
            <div className="jn-reader-meta">
              <time dateTime={entry.created_at}>{formatDue(entry.created_at, tz)}</time>
              {parsed.mood && <span className="jn-reader-tag">{parsed.mood}</span>}
            </div>
            <h2 className="jn-reader-title">{parsed.title}</h2>
            {entry.summary && (
              <div className="jn-ai-summary">
                <Sparkles size={15} aria-hidden="true" />
                <p>{entry.summary}</p>
              </div>
            )}
            {parsed.rest ? (
              <div className="jn-reader-body">
                <JournalMarkdown text={parsed.rest} />
              </div>
            ) : null}
            {error && (
              <p className="jn-editor-error" role="alert" style={{ marginTop: "14px" }}>
                {error}
              </p>
            )}
          </>
        )}
      </div>

      <JournalReaderFooter
        editing={editing}
        busy={busy}
        wordCount={wordCount}
        confirmDelete={confirmDelete}
        entryBody={entry.body}
        onClose={onClose}
        onReflect={onReflect}
        onExtractActions={onExtractActions}
        onDelete={() => void deleteEntry()}
      />
    </div>,
    document.body,
  );
}
