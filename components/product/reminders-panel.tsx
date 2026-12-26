"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  BellOff,
  Cake,
  CalendarClock,
  Pencil,
  Plus,
  Repeat,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/client";
import { fromZonedInput, zonedInput } from "@/lib/dates";
import { haptic } from "@/lib/haptics";
import type { Reminder, ReminderRepeat } from "@/lib/types";
import { SheetSelect } from "@/components/ui/native-pickers";
import { Empty } from "./primitives";

const DEFAULT_SECTIONS = ["Birthdays", "Bills", "Health", "General"];

const REPEAT_LABELS: Record<ReminderRepeat, string> = {
  once: "One-time",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

const LEAD_TIME_OPTIONS = [
  { value: 0, label: "At reminder time" },
  { value: 15, label: "15 minutes before" },
  { value: 60, label: "1 hour before" },
  { value: 1440, label: "1 day before" },
];

function formatReminderTime(iso: string, tz: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

function defaultTriggerInput(tz: string): string {
  const next = new Date(Date.now() + 24 * 60 * 60 * 1000);
  next.setMinutes(0, 0, 0);
  const raw = zonedInput(next.toISOString(), tz);
  return raw || next.toISOString().slice(0, 16);
}

const CUSTOM_SECTIONS_KEY = "daydesk_custom_reminder_sections";

function loadCustomSections(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_SECTIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      .map((s) => s.trim());
  } catch {
    return [];
  }
}

function saveCustomSections(list: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CUSTOM_SECTIONS_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function RemindersPanel({
  reminders,
  tz,
  onChange,
}: {
  reminders: Reminder[];
  tz: string;
  onChange: () => Promise<void>;
}) {
  const [activeSection, setActiveSection] = useState<string>("All");
  const [customSections, setCustomSections] = useState<string[]>(() => loadCustomSections());
  const [addingTab, setAddingTab] = useState(false);
  const [newTabName, setNewTabName] = useState("");
  const [editing, setEditing] = useState<Reminder | null | undefined>(undefined);
  const [section, setSection] = useState("Birthdays");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [triggerInput, setTriggerInput] = useState("");
  const [repeatRule, setRepeatRule] = useState<ReminderRepeat>("yearly");
  const [leadTimeMins, setLeadTimeMins] = useState<number>(0);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const editorCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (editing !== undefined && editorCardRef.current) {
      editorCardRef.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [editing]);

  const sections = useMemo(() => {
    const seen = new Map<string, string>();
    const add = (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) seen.set(key, trimmed);
    };
    add("Birthdays");
    for (const s of customSections) add(s);
    for (const r of reminders) {
      if (r.section?.trim()) add(r.section);
    }
    return Array.from(seen.values());
  }, [reminders, customSections]);

  function handleAddTab() {
    const trimmed = newTabName.trim();
    if (!trimmed) return;
    const existing = sections.find((s) => s.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      setActiveSection(existing);
      setNewTabName("");
      setAddingTab(false);
      return;
    }
    haptic("light");
    const next = [...customSections, trimmed];
    setCustomSections(next);
    saveCustomSections(next);
    setActiveSection(trimmed);
    setNewTabName("");
    setAddingTab(false);
  }

  const visibleReminders = useMemo(() => {
    const list =
      activeSection === "All"
        ? reminders
        : reminders.filter((r) => r.section.toLowerCase() === activeSection.toLowerCase());
    return [...list].sort((a, b) => a.next_trigger_at.localeCompare(b.next_trigger_at));
  }, [reminders, activeSection]);

  const grouped = useMemo(() => {
    const map = new Map<string, Reminder[]>();
    for (const r of visibleReminders) {
      const key = r.section || "General";
      const bucket = map.get(key) || [];
      bucket.push(r);
      map.set(key, bucket);
    }
    return Array.from(map.entries());
  }, [visibleReminders]);

  function openNew(presetSection?: string) {
    haptic("light");
    const targetSection =
      presetSection && presetSection !== "All"
        ? presetSection
        : activeSection !== "All"
          ? activeSection
          : "Birthdays";
    setEditing(null);
    setSection(targetSection);
    setTitle("");
    setNotes("");
    setTriggerInput(defaultTriggerInput(tz));
    setRepeatRule(targetSection.toLowerCase() === "birthdays" ? "yearly" : "once");
    setLeadTimeMins(0);
    setEnabled(true);
    setError("");
    setDeletingId(null);
  }

  function openEdit(rem: Reminder) {
    setEditing(rem);
    setSection(rem.section || "General");
    setTitle(rem.title);
    setNotes(rem.notes || "");
    setTriggerInput(zonedInput(rem.next_trigger_at, tz) || rem.next_trigger_at.slice(0, 16));
    setRepeatRule(rem.repeat_rule);
    setLeadTimeMins(rem.lead_time_mins || 0);
    setEnabled(rem.enabled);
    setError("");
    setDeletingId(null);
  }

  async function save() {
    if (!title.trim()) {
      setError("Add a reminder title.");
      return;
    }
    if (!triggerInput.trim()) {
      setError("Choose a date and time.");
      return;
    }
    const utcIso = fromZonedInput(triggerInput, tz) || triggerInput;
    setBusy(true);
    setError("");
    try {
      const payload = {
        section: section.trim() || "General",
        title: title.trim(),
        notes: notes.trim(),
        next_trigger_at: utcIso,
        repeat_rule: repeatRule,
        lead_time_mins: leadTimeMins,
        enabled,
      };
      await api(
        editing ? `reminders/${editing.id}` : "reminders",
        editing ? "PATCH" : "POST",
        payload,
      );
      await onChange();
      setEditing(undefined);
    } catch (e) {
      setError((e as Error).message || "Could not save reminder.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(rem: Reminder) {
    setBusy(true);
    setError("");
    try {
      await api(`reminders/${rem.id}`, "PATCH", { enabled: !rem.enabled });
      await onChange();
    } catch (e) {
      setError((e as Error).message || "Could not update reminder.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(`reminders/${id}`, "DELETE");
      await onChange();
      setDeletingId(null);
      if (editing?.id === id) setEditing(undefined);
    } catch (e) {
      setError((e as Error).message || "Could not delete reminder.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rem-panel">
      <div className="rem-toolbar">
        <button
          type="button"
          className={`rem-add-tab-btn ${addingTab ? "is-active" : ""}`}
          aria-label={addingTab ? "Close new tab input" : "Add reminder tab"}
          title="Add new tab"
          aria-expanded={addingTab}
          onClick={() => {
            haptic("light");
            setAddingTab((prev) => !prev);
          }}
        >
          <Plus size={15} strokeWidth={2.2} />
        </button>
        <div className="rem-section-chips" role="tablist" aria-label="Reminder sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === "All"}
            className={`rem-chip ${activeSection === "All" ? "is-active" : ""}`}
            onClick={() => setActiveSection("All")}
          >
            All ({reminders.length})
          </button>
          {sections.map((sec) => {
            const count = reminders.filter(
              (r) => r.section.toLowerCase() === sec.toLowerCase(),
            ).length;
            return (
              <button
                key={sec}
                type="button"
                role="tab"
                aria-selected={activeSection === sec}
                className={`rem-chip ${activeSection === sec ? "is-active" : ""}`}
                onClick={() => setActiveSection(sec)}
              >
                {sec.toLowerCase() === "birthdays" && <Cake size={13} aria-hidden="true" />}
                <span>{sec}</span>
                {count > 0 && <span className="rem-chip-count">{count}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {addingTab && (
        <form
          className="rem-new-tab-row"
          onSubmit={(e) => {
            e.preventDefault();
            handleAddTab();
          }}
        >
          <input
            type="text"
            className="st-input"
            value={newTabName}
            maxLength={40}
            autoFocus
            placeholder="New tab (e.g. Bills)"
            aria-label="New reminder tab name"
            onChange={(e) => setNewTabName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setAddingTab(false);
                setNewTabName("");
              }
            }}
          />
          <button
            type="submit"
            className="st-btn st-btn-sm st-btn-primary"
            disabled={!newTabName.trim()}
          >
            Add
          </button>
          <button
            type="button"
            className="st-btn st-btn-sm st-btn-secondary"
            onClick={() => {
              setAddingTab(false);
              setNewTabName("");
            }}
          >
            Cancel
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="st-feedback error" style={{ marginBottom: 12 }}>
          {error}
        </p>
      )}

      {editing !== undefined && (
        <div ref={editorCardRef} className="rem-editor-card" role="dialog" aria-label={editing ? "Edit reminder" : "New reminder"}>
          <div className="rem-editor-head">
            <h3 className="st-gemini-title">{editing ? "Edit reminder" : "New reminder"}</h3>
            <button
              type="button"
              className="st-icon-action"
              aria-label="Close reminder form"
              onClick={() => setEditing(undefined)}
            >
              <X size={16} />
            </button>
          </div>

          <div className="rem-form-grid">
            <div className="st-field">
              <label className="st-label" htmlFor="remSection">
                Section
              </label>
              <input
                id="remSection"
                className="st-input"
                list="remSectionSuggestions"
                value={section}
                maxLength={80}
                onChange={(e) => setSection(e.target.value)}
                placeholder="Birthdays, Bills, Health…"
              />
              <datalist id="remSectionSuggestions">
                {Array.from(new Set([...DEFAULT_SECTIONS, ...sections])).map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div className="st-field">
              <label className="st-label" htmlFor="remTitle">
                Title
              </label>
              <input
                id="remTitle"
                className="st-input"
                value={title}
                maxLength={240}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Mom's Birthday"
              />
            </div>

            <div className="st-field">
              <label className="st-label" htmlFor="remWhen">
                Date &amp; time
              </label>
              <input
                id="remWhen"
                type="datetime-local"
                className="st-input"
                value={triggerInput}
                onChange={(e) => setTriggerInput(e.target.value)}
              />
            </div>

            <div className="rem-form-row-2">
              <div className="st-field">
                <label className="st-label" htmlFor="remRepeat">
                  Repeat
                </label>
                <SheetSelect
                  id="remRepeat"
                  className="st-select"
                  title="Repeat"
                  aria-label="Repeat"
                  value={repeatRule}
                  onChange={(val) => setRepeatRule(val as ReminderRepeat)}
                  options={(Object.keys(REPEAT_LABELS) as ReminderRepeat[]).map((key) => ({
                    value: key,
                    label: REPEAT_LABELS[key],
                  }))}
                />
              </div>

              <div className="st-field">
                <label className="st-label" htmlFor="remLead">
                  Alert before
                </label>
                <SheetSelect
                  id="remLead"
                  className="st-select"
                  title="Alert before"
                  aria-label="Alert before"
                  value={String(leadTimeMins)}
                  onChange={(val) => setLeadTimeMins(Number(val))}
                  options={LEAD_TIME_OPTIONS.map((opt) => ({
                    value: String(opt.value),
                    label: opt.label,
                  }))}
                />
              </div>
            </div>

            <div className="st-field">
              <label className="st-label" htmlFor="remNotes">
                Notes (optional)
              </label>
              <input
                id="remNotes"
                className="st-input"
                value={notes}
                maxLength={2000}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Gift ideas, phone number, or details…"
              />
            </div>
          </div>

          <div className="rem-editor-footer">
            <label className="rem-toggle-inline">
              <input
                type="checkbox"
                className="st-switch"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
              />
              <span>Notification enabled</span>
            </label>
            <div className="st-confirm-actions">
              <button
                type="button"
                className="st-btn st-btn-sm st-btn-secondary"
                disabled={busy}
                onClick={() => setEditing(undefined)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="st-btn st-btn-sm st-btn-primary"
                disabled={busy}
                onClick={() => void save()}
              >
                {busy ? "Saving…" : editing ? "Save changes" : "Add reminder"}
              </button>
            </div>
          </div>
        </div>
      )}

      {grouped.length === 0 ? (
        <Empty
          icon={<Bell size={24} />}
          heading={
            activeSection === "All"
              ? "No reminders yet"
              : `No reminders in ${activeSection}`
          }
          action={
            editing === undefined ? (
              <button
                type="button"
                className="empty-action-btn"
                onClick={() => openNew()}
              >
                <span>Add new reminder</span>
              </button>
            ) : undefined
          }
        >
          Keep birthdays, bills, and repeating pings separate from your daily tasks.
        </Empty>
      ) : (
        <div className="rem-groups">
          {grouped.map(([groupName, items]) => (
            <section className="up-day-section" key={groupName}>
              <div className="up-day-header">
                <h2 className="up-day-heading">{groupName}</h2>
                <span className="up-day-count">{items.length}</span>
              </div>
              <div className="rem-list">
                {items.map((rem) => (
                  <article
                    key={rem.id}
                    className={`rem-card ${!rem.enabled ? "is-muted" : ""}`}
                  >
                    <div className="rem-card-main">
                      <button
                        type="button"
                        className="rem-card-body"
                        onClick={() => openEdit(rem)}
                      >
                        <span className="rem-card-title-row">
                          <span className="rem-card-title">{rem.title}</span>
                          <span className="rem-badge">
                            {rem.repeat_rule !== "once" && (
                              <Repeat size={11} aria-hidden="true" />
                            )}
                            {REPEAT_LABELS[rem.repeat_rule]}
                          </span>
                        </span>
                        <span className="rem-card-meta">
                          <CalendarClock size={12} aria-hidden="true" />
                          <span>{formatReminderTime(rem.next_trigger_at, tz)}</span>
                          {rem.lead_time_mins > 0 && (
                            <span>· {rem.lead_time_mins}m early</span>
                          )}
                        </span>
                        {rem.notes && <span className="rem-card-notes">{rem.notes}</span>}
                      </button>

                      <div className="st-mem-row-actions">
                        <button
                          type="button"
                          className="st-icon-action"
                          title={rem.enabled ? "Pause reminder" : "Enable reminder"}
                          aria-label={rem.enabled ? `Pause ${rem.title}` : `Enable ${rem.title}`}
                          disabled={busy}
                          onClick={() => void toggleEnabled(rem)}
                        >
                          {rem.enabled ? <Bell size={15} /> : <BellOff size={15} />}
                        </button>
                        <button
                          type="button"
                          className="st-icon-action"
                          title="Edit reminder"
                          aria-label={`Edit ${rem.title}`}
                          disabled={busy}
                          onClick={() => openEdit(rem)}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          className="st-icon-action delete"
                          title="Delete reminder"
                          aria-label={`Delete ${rem.title}`}
                          disabled={busy}
                          onClick={() => setDeletingId(rem.id)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>

                    {deletingId === rem.id && (
                      <div className="st-confirm-bar">
                        <span>Delete this reminder?</span>
                        <div className="st-confirm-actions">
                          <button
                            type="button"
                            className="st-btn st-btn-sm st-btn-secondary"
                            onClick={() => setDeletingId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="st-btn st-btn-sm st-btn-danger"
                            disabled={busy}
                            onClick={() => void remove(rem.id)}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {editing === undefined && grouped.length > 0 && (
        <div className="rem-bottom-action">
          <button
            type="button"
            className="st-btn st-btn-primary rem-add-bottom-btn"
            disabled={busy}
            onClick={() => openNew()}
          >
            Add new reminder
          </button>
        </div>
      )}
    </div>
  );
}
