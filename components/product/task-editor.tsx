"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  CalendarDays,
  Check,
  ChevronDown,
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
} from "@/components/ui/native-pickers";
import { MOTION_DURATION } from "@/lib/motion";
import { useSheetDrag } from "@/lib/use-sheet-drag";
import { fromZonedInput, zonedInput } from "@/lib/dates";
import { tagColors } from "@/lib/task-display";
import type { Metric } from "@/lib/tracking";
import type { Task } from "@/lib/types";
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const [tagTyping, setTagTyping] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tagWrapRef = useRef<HTMLDivElement>(null);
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

  function requestClose() {
    if (closing || busy) return;
    setClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, MOTION_DURATION.exit);
  }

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
  const visibleTags = tagTyping && normalizedQuery
    ? tags.filter((t) => t.toLowerCase().includes(normalizedQuery))
    : tags;
  const exactMatch = tags.some((t) => t.toLowerCase() === normalizedQuery);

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
      if (due && !dueAt) {
        throw new Error("Choose a valid date and time.");
      }
      const savedTask = await api<Task | undefined>(
        task ? `tasks/${task.id}` : "tasks",
        task ? "PATCH" : "POST",
        {
          title: trimmedTitle,
          notes,
          tag,
          kind,
          priority,
          due_at: dueAt,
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
    } catch (e) {
      setError((e as Error).message);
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
    } catch (e) {
      setError((e as Error).message);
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
        <div
          {...handleProps}
          className="mx-auto mt-2.5 flex justify-center sm:hidden"
          aria-hidden="true"
        >
          <span className="h-1 w-9 rounded-full bg-[#dce0e7]" />
        </div>
        <h2 id="captureModalTitle" className="sr-only">
          {task ? "Task details" : "New task"}
        </h2>
        <form onSubmit={save} autoComplete="off">
          <div className="cm-head" {...handleProps}>
            <div role="radiogroup" aria-label="Type" className="cm-type-group">
              <button
                type="button"
                role="radio"
                aria-checked={kind === "task"}
                className={`cm-type-btn ${kind === "task" ? "is-active" : ""}`}
                onClick={() => setKind("task")}
              >
                Task
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={kind === "event"}
                className={`cm-type-btn ${kind === "event" ? "is-active" : ""}`}
                onClick={() => setKind("event")}
              >
                Event
              </button>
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
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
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
                    setTag(e.target.value);
                    setTagMenuOpen(true);
                    setTagTyping(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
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
                      setTag("");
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
                          onClick={() => {
                            setTag(t);
                            setTagMenuOpen(false);
                            setTagTyping(false);
                          }}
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
                        onClick={() => {
                          setTag(trimmedTag);
                          setTagMenuOpen(false);
                          setTagTyping(false);
                        }}
                      >
                        <Plus size={13} className="cm-tag-create-icon" />
                        <span className="cm-tag-option-label">
                          Use “{trimmedTag}”
                        </span>
                      </button>
                    )}
                    {!visibleTags.length && !(trimmedTag && !exactMatch) && (
                      <div className="cm-tag-empty">No tags yet</div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="cm-prio-row">
              <span className="cm-prio-label">Priority</span>
              <div
                role="radiogroup"
                aria-label="Priority"
                className="cm-prio-group"
              >
                {(
                  [
                    ["low", "Low", "low"],
                    ["normal", "Medium", "med"],
                    ["high", "High", "high"],
                  ] as const
                ).map(([value, label, dotClass]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={priority === value}
                    className={`cm-prio-btn ${priority === value ? "is-active" : ""}`}
                    onClick={() => setPriority(value)}
                  >
                    <span
                      className={`cm-prio-dot ${dotClass}`}
                      aria-hidden="true"
                    />
                    <span>{label}</span>
                  </button>
                ))}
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
                  className="rounded-lg border border-[#e5e7eb] bg-[#f8fafc] px-2.5 py-1.5 text-[12.5px] font-medium text-[#111827] min-w-[132px] max-w-[200px]"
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
      </div>
    </div>
  );
}
