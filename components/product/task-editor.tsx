"use client";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardPaste,
  Link2,
  LoaderCircle,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { api, hasNativeBridge, setTaskTrackerLinkApi } from "@/lib/client";
import { toast } from "sonner";
import {
  DateTimeSheetPicker,
  SheetSelect,
  SheetStepProvider,
  SheetStepRoot,
  SheetStepSlot,
} from "@/components/ui/native-pickers";
import { MOTION_DURATION } from "@/lib/motion";
import { useSheetDrag } from "@/lib/use-sheet-drag";
import { fromZonedInput, zonedInput } from "@/lib/dates";
import { tagColors } from "@/lib/task-display";
import {
  appendLinkToNotes,
  classifyNoteLink,
  extractNoteLinks,
  normalizeLinkInput,
  removeLinkFromNotes,
} from "@/lib/note-links";
import { NoteLinkChip } from "./note-link-chip";
import type { Metric } from "@/lib/tracking";
import type { Subtask, Task } from "@/lib/types";
import {
  TASK_TRACKER_LINKS_KEY,
  loadTaskTrackerLinks,
  getLinkedTrackerId,
  hydrateTaskTrackerLinks,
  setLinkedTrackerId,
} from "@/lib/task-tracker-links";

export {
  TASK_TRACKER_LINKS_KEY,
  loadTaskTrackerLinks,
  getLinkedTrackerId,
  setLinkedTrackerId,
};

function TaskTagField({
  tag,
  tags,
  onChange,
}: {
  tag: string;
  tags: string[];
  onChange: (value: string) => void;
}) {
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [tagTyping, setTagTyping] = useState(false);
  const tagWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!tagMenuOpen) return;
    function onPointerDown(e: MouseEvent) {
      if (tagWrapRef.current && !tagWrapRef.current.contains(e.target as Node)) {
        setTagMenuOpen(false);
        setTagTyping(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [tagMenuOpen]);

  const trimmedTag = tag.trim();
  const normalizedQuery = trimmedTag.toLowerCase();
  const visibleTags =
    tagTyping && normalizedQuery
      ? tags.filter((t) => t.toLowerCase().includes(normalizedQuery))
      : tags;
  const exactMatch = tags.some((t) => t.toLowerCase() === normalizedQuery);
  const selectTag = (next: string) => {
    onChange(next);
    setTagMenuOpen(false);
    setTagTyping(false);
  };

  return (
    <div className="cm-tag-wrap" ref={tagWrapRef}>
      {trimmedTag ? (
        <span
          className="cm-tag-dot"
          aria-hidden="true"
          style={tagColors(trimmedTag, tags) as CSSProperties}
        />
      ) : (
        <span className="cm-tag-hash" aria-hidden="true">
          #
        </span>
      )}
      <input
        type="text"
        maxLength={60}
        className="cm-tag-input"
        placeholder="Tag (e.g. college)"
        aria-label="Tag"
        aria-expanded={tagMenuOpen}
        aria-haspopup="listbox"
        value={tag}
        onFocus={() => {
          setTagMenuOpen(true);
          setTagTyping(false);
        }}
        onClick={() => {
          setTagMenuOpen(true);
          setTagTyping(false);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setTagMenuOpen(true);
          setTagTyping(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && tagMenuOpen) {
            e.preventDefault();
            e.stopPropagation();
            setTagMenuOpen(false);
            setTagTyping(false);
          }
        }}
      />
      {tag && (
        <button
          type="button"
          className="cm-clear-btn"
          aria-label="Clear tag"
          onClick={() => {
            onChange("");
            setTagTyping(false);
            setTagMenuOpen(true);
          }}
        >
          <X size={12} />
        </button>
      )}
      <button
        type="button"
        className={`cm-tag-chevron ${tagMenuOpen ? "is-open" : ""}`}
        aria-label="Toggle tags menu"
        onClick={() => {
          setTagMenuOpen((open) => !open);
          setTagTyping(false);
        }}
      >
        <ChevronDown size={14} />
      </button>
      {tagMenuOpen && (
        <div className="cm-tag-menu" role="listbox" aria-label="Tags">
          {visibleTags.map((t) => {
            const active = t.toLowerCase() === normalizedQuery;
            return (
              <button
                key={t}
                type="button"
                role="option"
                aria-selected={active}
                className={`cm-tag-option ${active ? "is-selected" : ""}`}
                style={tagColors(t, tags) as CSSProperties}
                onClick={() => selectTag(t)}
              >
                <span className="cm-tag-option-dot" aria-hidden="true" />
                <span className="cm-tag-option-label">{t}</span>
                {active && <Check size={14} className="cm-tag-check" />}
              </button>
            );
          })}
          {trimmedTag && !exactMatch && (
            <button
              type="button"
              className="cm-tag-option cm-tag-create"
              style={tagColors(trimmedTag, tags) as CSSProperties}
              onClick={() => selectTag(trimmedTag)}
            >
              <Plus size={13} className="cm-tag-create-icon" />
              <span className="cm-tag-option-label">Use “{trimmedTag}”</span>
            </button>
          )}
          {!visibleTags.length && !(trimmedTag && !exactMatch) && (
            <div className="cm-tag-empty">No tags yet</div>
          )}
        </div>
      )}
    </div>
  );
}

const MAX_SUBTASKS = 30;

function createSubtaskItem(title: string): Subtask {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `sub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return { id, title, done: false };
}

const PRIORITY_OPTIONS = [
  ["low", "Low", "low"],
  ["normal", "Medium", "med"],
  ["high", "High", "high"],
] as const;

export function TaskEditor({
  task,
  tags,
  metrics = [],
  defaultDate,
  timezone = "Asia/Kolkata",
  onClose,
  onSaved,
}: {
  task: Task | null;
  tags: string[];
  metrics?: Metric[];
  defaultDate: string;
  timezone?: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(task?.title || "");
  const [notes, setNotes] = useState(task?.notes || "");
  const detectedLinks = useMemo(() => extractNoteLinks(notes), [notes]);
  const [linkComposerOpen, setLinkComposerOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState("");
  const [linkLabelInput, setLinkLabelInput] = useState("");
  const [linkInputError, setLinkInputError] = useState("");
  const linkUrlInputRef = useRef<HTMLInputElement>(null);
  const normalizedDraftUrl = useMemo(() => normalizeLinkInput(linkUrlInput), [linkUrlInput]);
  const draftLinkPreview = useMemo(
    () =>
      normalizedDraftUrl
        ? classifyNoteLink(normalizedDraftUrl, {
            customLabel: linkLabelInput.trim() || undefined,
          })
        : null,
    [normalizedDraftUrl, linkLabelInput],
  );
  const draftAutoLabel = useMemo(
    () => (normalizedDraftUrl ? classifyNoteLink(normalizedDraftUrl).label : ""),
    [normalizedDraftUrl],
  );
  const [tag, setTag] = useState(task?.tag || "");
  const [linkedMetricId, setLinkedMetricId] = useState<string>(() =>
    task ? getLinkedTrackerId(task.id) : "",
  );
  const [kind, setKind] = useState<"task" | "event">(task?.kind || "task");
  const [priority, setPriority] = useState<Task["priority"]>(
    task?.priority || "normal",
  );
  const [dueValue, setDueValue] = useState(() =>
    zonedInput(task?.due_at || defaultDate || null, timezone),
  );
  const [subtasks, setSubtasks] = useState<Subtask[]>(() =>
    Array.isArray(task?.subtasks) ? task.subtasks.map((s) => ({ ...s })) : [],
  );
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const { handleProps } = useSheetDrag({
    onClose,
    sheetRef: modalRef,
    backdropRef,
    scrollRef: modalRef,
    disabled: busy,
    active: !closing,
  });

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !closing) {
        if (e.defaultPrevented) return;
        e.preventDefault();
        setClosing(true);
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
        }, MOTION_DURATION.exit);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, closing, onClose]);

  function requestClose() {
    if (closing || busy) return;
    setClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, MOTION_DURATION.exit);
  }

  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Add a title to capture this.");
      return;
    }
    const due = dueValue.trim();
    setBusy(true);
    setError("");
    try {
      const dueAt = due ? fromZonedInput(due, timezone) : null;
      if (due && !dueAt) throw new Error("Choose a valid date and time.");
      const finalNotes =
        linkComposerOpen && normalizedDraftUrl
          ? appendLinkToNotes(notes, normalizedDraftUrl, linkLabelInput)
          : notes;
      const pendingSub = newSubtaskTitle.trim();
      const finalSubtasks =
        pendingSub && subtasks.length < MAX_SUBTASKS
          ? [...subtasks, createSubtaskItem(pendingSub)]
          : subtasks.slice(0, MAX_SUBTASKS);
      const savedTask = await api<Task | undefined>(
        task ? `tasks/${task.id}` : "tasks",
        task ? "PATCH" : "POST",
        {
          title: trimmedTitle,
          notes: finalNotes,
          tag,
          kind,
          priority,
          due_at: dueAt,
          subtasks: finalSubtasks,
        },
      );
      const savedId = savedTask?.id || task?.id || "";
      if (savedId) {
        setLinkedTrackerId(savedId, linkedMetricId);
        if (hasNativeBridge()) {
          const updated = await setTaskTrackerLinkApi(savedId, linkedMetricId || null);
          hydrateTaskTrackerLinks(updated);
        }
      }
      await onSaved(task ? "Changes saved" : "Task added");
      if (dueAt && Date.parse(dueAt) <= Date.now()) {
        toast.info("Saved — past due time won't trigger a reminder");
      }
      requestClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api(`tasks/${task!.id}`, "DELETE");
      setLinkedTrackerId(task!.id, "");
      await onSaved("Task deleted");
      requestClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div
      ref={backdropRef}
      className={`capture-modal-backdrop ${closing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="captureModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) requestClose();
      }}
    >
      <div ref={modalRef} className={`capture-modal ${closing ? "is-closing" : ""}`}>
        <SheetStepProvider>
        <SheetStepRoot>
        <div
          {...handleProps}
          className="mx-auto mt-2.5 flex justify-center sm:hidden"
          aria-hidden="true"
        >
          <span className="h-1 w-9 rounded-full bg-[var(--border-strong)]" />
        </div>
        <h2 id="captureModalTitle" className="sr-only">
          {task ? "Task details" : "New task"}
        </h2>
        <form onSubmit={save} autoComplete="off">
          <div className="cm-head" {...handleProps}>
            <div role="radiogroup" aria-label="Type" className="cm-type-group">
              {(["task", "event"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  className={`cm-type-btn ${kind === k ? "is-active" : ""}`}
                  onClick={() => setKind(k)}
                >
                  {k === "task" ? "Task" : "Event"}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="cm-close-btn"
              aria-label="Close dialog"
              onClick={requestClose}
            >
              <X size={16} />
            </button>
          </div>

          <div className="cm-surface">
            <textarea
              autoFocus
              rows={1}
              maxLength={240}
              className="cm-title-input"
              placeholder="What needs doing?"
              aria-label="Task title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            {error && (
              <p role="alert" className="form-error" style={{ marginTop: "4px" }}>
                {error}
              </p>
            )}
            <textarea
              rows={2}
              maxLength={5000}
              className="cm-notes-input"
              placeholder="A next step, a link, anything helpful…"
              aria-label="Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
            <div className="cm-link-bar">
              {detectedLinks.length > 0 && (
                <div className="cm-detected-links" aria-label="Detected links">
                  {detectedLinks.map((link) => (
                    <NoteLinkChip
                      key={`${link.href}-${link.raw}`}
                      link={link}
                      onRemove={() => setNotes((prev) => removeLinkFromNotes(prev, link.raw))}
                    />
                  ))}
                </div>
              )}
              {!linkComposerOpen ? (
                <button
                  type="button"
                  className="cm-add-link-trigger"
                  onClick={() => {
                    setLinkComposerOpen(true);
                    setLinkInputError("");
                    requestAnimationFrame(() => linkUrlInputRef.current?.focus());
                  }}
                >
                  <Link2 size={13} strokeWidth={2.2} aria-hidden="true" />
                  <span>Add link</span>
                </button>
              ) : (
                <div className="cm-link-composer" role="group" aria-label="Add a link">
                  <div className="cm-link-url-row">
                    <Link2 size={14} className="cm-link-url-icon" aria-hidden="true" />
                    <input
                      ref={linkUrlInputRef}
                      type="url"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      maxLength={1000}
                      className="cm-link-input"
                      placeholder="Paste or type a URL (e.g. google.com)"
                      aria-label="Link URL"
                      value={linkUrlInput}
                      onChange={(e) => {
                        setLinkUrlInput(e.target.value);
                        if (linkInputError) setLinkInputError("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (!normalizedDraftUrl) {
                            setLinkInputError("Enter a valid website address (like google.com).");
                            return;
                          }
                          setNotes((prev) =>
                            appendLinkToNotes(prev, normalizedDraftUrl, linkLabelInput),
                          );
                          setLinkUrlInput("");
                          setLinkLabelInput("");
                          setLinkInputError("");
                          setLinkComposerOpen(false);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setLinkComposerOpen(false);
                          setLinkInputError("");
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="cm-link-paste-btn"
                      aria-label="Paste link from clipboard"
                      title="Paste from clipboard"
                      onClick={async () => {
                        try {
                          const text = (await navigator.clipboard.readText()).trim();
                          if (!text) {
                            toast.info("Clipboard is empty");
                            return;
                          }
                          setLinkUrlInput(text);
                          setLinkInputError("");
                          linkUrlInputRef.current?.focus();
                        } catch {
                          toast.info("Long-press the URL box to paste");
                          linkUrlInputRef.current?.focus();
                        }
                      }}
                    >
                      <ClipboardPaste size={13} aria-hidden="true" />
                      <span>Paste</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={80}
                    className="cm-link-label-input"
                    placeholder={
                      draftAutoLabel
                        ? `Label (optional · defaults to ${draftAutoLabel})`
                        : "Label (optional · auto-detected from site)"
                    }
                    aria-label="Link label"
                    value={linkLabelInput}
                    onChange={(e) => setLinkLabelInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (!normalizedDraftUrl) {
                          setLinkInputError("Enter a valid website address (like google.com).");
                          return;
                        }
                        setNotes((prev) =>
                          appendLinkToNotes(prev, normalizedDraftUrl, linkLabelInput),
                        );
                        setLinkUrlInput("");
                        setLinkLabelInput("");
                        setLinkInputError("");
                        setLinkComposerOpen(false);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        setLinkComposerOpen(false);
                        setLinkInputError("");
                      }
                    }}
                  />
                  {linkInputError && (
                    <p className="cm-link-error" role="alert">
                      {linkInputError}
                    </p>
                  )}
                  <div className="cm-link-composer-foot">
                    <div className="cm-link-preview-slot">
                      {draftLinkPreview && <NoteLinkChip link={draftLinkPreview} previewOnly />}
                    </div>
                    <div className="cm-link-composer-actions">
                      <button
                        type="button"
                        className="cm-link-cancel-btn"
                        onClick={() => {
                          setLinkComposerOpen(false);
                          setLinkUrlInput("");
                          setLinkLabelInput("");
                          setLinkInputError("");
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="cm-link-confirm-btn"
                        disabled={!normalizedDraftUrl}
                        onClick={() => {
                          if (!normalizedDraftUrl) {
                            setLinkInputError("Enter a valid website address (like google.com).");
                            return;
                          }
                          setNotes((prev) =>
                            appendLinkToNotes(prev, normalizedDraftUrl, linkLabelInput),
                          );
                          setLinkUrlInput("");
                          setLinkLabelInput("");
                          setLinkInputError("");
                          setLinkComposerOpen(false);
                        }}
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="cm-meta">
            <div className="cm-meta-row">
              <div className="cm-when-pill">
                <CalendarDays size={14} aria-hidden="true" />
                <DateTimeSheetPicker
                  value={dueValue}
                  onChange={setDueValue}
                  timezone={timezone}
                  title="Due date & time"
                  placeholder="Set date & time"
                  aria-label="When"
                  className="cm-when-input"
                />
                {dueValue && (
                  <button
                    type="button"
                    className="cm-clear-btn"
                    aria-label="Clear date and time"
                    onClick={() => setDueValue("")}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <TaskTagField tag={tag} tags={tags} onChange={setTag} />
            </div>

            <div className="cm-prio-row">
              <span className="cm-prio-label">Priority</span>
              <div role="radiogroup" aria-label="Priority" className="cm-prio-group">
                {PRIORITY_OPTIONS.map(([value, label, dotClass]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={priority === value}
                    className={`cm-prio-btn ${priority === value ? "is-active" : ""}`}
                    onClick={() => setPriority(value)}
                  >
                    <span className={`cm-prio-dot ${dotClass}`} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="cm-subtasks-section">
              <div className="cm-subtasks-head">
                <span className="cm-prio-label">Subtasks</span>
                {subtasks.length > 0 && (
                  <span className="cm-subtasks-count tabular">
                    {subtasks.filter((s) => s.done).length}/{subtasks.length}
                  </span>
                )}
              </div>
              {subtasks.length > 0 && (
                <ul className="cm-subtasks-list">
                  {subtasks.map((sub) => (
                    <li
                      key={sub.id}
                      className={`cm-subtask-row ${sub.done ? "is-done" : ""}`}
                    >
                      <span className="cm-subtask-text">{sub.title}</span>
                      <button
                        type="button"
                        className="cm-subtask-remove"
                        aria-label={`Delete ${sub.title}`}
                        onClick={() =>
                          setSubtasks((prev) => prev.filter((item) => item.id !== sub.id))
                        }
                      >
                        <Trash2 size={14} strokeWidth={2} />
                      </button>
                      <button
                        type="button"
                        className="cm-subtask-check-btn"
                        aria-label={`${sub.done ? "Uncheck" : "Check"} ${sub.title}`}
                        aria-pressed={sub.done}
                        onClick={() =>
                          setSubtasks((prev) =>
                            prev.map((item) =>
                              item.id === sub.id ? { ...item, done: !item.done } : item,
                            ),
                          )
                        }
                      >
                        <span className="subtask-check">
                          {sub.done && <Check size={10} strokeWidth={3} />}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="cm-subtask-add">
                <input
                  type="text"
                  maxLength={200}
                  className="cm-subtask-input"
                  disabled={subtasks.length >= MAX_SUBTASKS}
                  placeholder={
                    subtasks.length >= MAX_SUBTASKS
                      ? `Maximum ${MAX_SUBTASKS} subtasks reached`
                      : "Add a subtask…"
                  }
                  value={newSubtaskTitle}
                  onChange={(e) => setNewSubtaskTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const trimmed = newSubtaskTitle.trim();
                      if (!trimmed || subtasks.length >= MAX_SUBTASKS) return;
                      setSubtasks((prev) =>
                        prev.length >= MAX_SUBTASKS ? prev : [...prev, createSubtaskItem(trimmed)],
                      );
                      setNewSubtaskTitle("");
                    }
                  }}
                />
                <button
                  type="button"
                  className="cm-subtask-add-btn"
                  disabled={!newSubtaskTitle.trim() || subtasks.length >= MAX_SUBTASKS}
                  onClick={() => {
                    const trimmed = newSubtaskTitle.trim();
                    if (!trimmed || subtasks.length >= MAX_SUBTASKS) return;
                    setSubtasks((prev) =>
                      prev.length >= MAX_SUBTASKS ? prev : [...prev, createSubtaskItem(trimmed)],
                    );
                    setNewSubtaskTitle("");
                  }}
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>

            {metrics.length > 0 && (
              <div className="cm-prio-row">
                <span className="cm-prio-label">Link tracker</span>
                <SheetSelect
                  value={linkedMetricId}
                  onChange={setLinkedMetricId}
                  title="Link tracker"
                  aria-label="Link tracker"
                  placeholder="None"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] min-w-[132px] max-w-[200px]"
                  options={[
                    { value: "", label: "None" },
                    ...metrics.map((m) => ({
                      value: m.id,
                      label: m.title,
                      description: m.unit ? `Unit: ${m.unit}` : undefined,
                    })),
                  ]}
                />
              </div>
            )}
          </div>

          <div className="cm-foot">
            {task ? (
              <button
                type="button"
                className="cm-btn-danger"
                onClick={() => (deleting ? void remove() : setDeleting(true))}
                disabled={busy}
              >
                <Trash2 size={14} />
                <span>{deleting ? "Confirm delete" : "Delete"}</span>
              </button>
            ) : (
              <span className="cm-hint">Enter to save · {timezone}</span>
            )}
            <button type="submit" className="cm-btn-submit" disabled={busy}>
              {busy && <LoaderCircle size={15} className="spin" />}
              <span>{task ? "Save changes" : "Add task"}</span>
            </button>
          </div>
        </form>
        </SheetStepRoot>
        <SheetStepSlot onCloseSheet={() => { if (!busy) requestClose(); }} />
        </SheetStepProvider>
      </div>
    </div>
  );
}
