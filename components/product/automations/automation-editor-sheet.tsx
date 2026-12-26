"use client";

import { Check, FileText, Trash2 } from "lucide-react";
import { haptic } from "@/lib/haptics";
import type { Memory, SkillCatalogItem } from "@/lib/types";
import {
  BottomSheet,
  HOUR_ITEMS,
  MINUTE_ITEMS,
  PERIOD_ITEMS,
  SheetSelect,
  WheelColumn,
} from "@/components/ui/native-pickers";
import { DAY_DEFS, type AutomationDraft } from "./automation-helpers";

export function AutomationEditorSheet({
  open,
  draft,
  setDraft,
  memories,
  skills = [],
  saving,
  confirmDelete,
  formError,
  onClose,
  onToggleDay,
  onToggleMemory,
  onSave,
  onDelete,
}: {
  open: boolean;
  draft: AutomationDraft;
  setDraft: React.Dispatch<React.SetStateAction<AutomationDraft>>;
  memories: Memory[];
  skills?: SkillCatalogItem[];
  saving: boolean;
  confirmDelete: boolean;
  formError: string;
  onClose: () => void;
  onToggleDay: (dayKey: string) => void;
  onToggleMemory: (memoryId: string) => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  return (
    <BottomSheet
      open={open}
      title={draft.id ? "Edit automation" : "New automation"}
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      <div className="auto-sheet-body">
        <div className="auto-field">
          <label className="auto-label" htmlFor="autoNameInput">
            Name
          </label>
          <input
            id="autoNameInput"
            type="text"
            className="auto-input"
            maxLength={120}
            value={draft.name}
            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
            placeholder="Morning Briefing, Evening Wind-down…"
          />
        </div>

        <div className="auto-field">
          <span className="auto-label">Time</span>
          <div className="auto-wheel-wrap">
            <div aria-hidden="true" className="auto-wheel-band" />
            <div className="auto-wheel-cols">
              <WheelColumn
                items={HOUR_ITEMS}
                selectedValue={draft.hour12}
                ariaLabel="Hour"
                onSelect={(hour12) => setDraft((prev) => ({ ...prev, hour12 }))}
              />
              <span className="auto-wheel-colon" aria-hidden="true">:</span>
              <WheelColumn
                items={MINUTE_ITEMS}
                selectedValue={draft.minute}
                ariaLabel="Minute"
                onSelect={(minute) => setDraft((prev) => ({ ...prev, minute }))}
              />
              <WheelColumn
                items={PERIOD_ITEMS}
                selectedValue={draft.period}
                ariaLabel="AM or PM"
                onSelect={(period) => setDraft((prev) => ({ ...prev, period }))}
              />
            </div>
          </div>
        </div>

        <div className="auto-field">
          <span className="auto-label">Repeat days</span>
          <div className="auto-days-row" role="group" aria-label="Repeat days">
            {DAY_DEFS.map((day) => {
              const active = draft.days.includes(day.key);
              return (
                <button
                  key={day.key}
                  type="button"
                  aria-label={day.label}
                  aria-pressed={active}
                  onClick={() => onToggleDay(day.key)}
                  className={`auto-day-chip ${active ? "is-active" : ""}`}
                >
                  {day.short}
                </button>
              );
            })}
          </div>
        </div>

        <div className="auto-field">
          <span className="auto-label">Context &amp; Files</span>
          <div className="auto-chip-group">
            {(
              [
                ["include_tasks", "Today's Tasks"],
                ["include_trackers", "Trackers"],
                ["include_journal", "Recent Journal"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={draft[key]}
                onClick={() => {
                  haptic("selection");
                  setDraft((prev) => ({ ...prev, [key]: !prev[key] }));
                }}
                className={`auto-select-pill ${draft[key] ? "is-active" : ""}`}
              >
                {draft[key] && <Check size={12.5} strokeWidth={2.6} aria-hidden="true" />}
                <span>{label}</span>
              </button>
            ))}
          </div>

          {memories.length > 0 && (
            <div className="auto-memories-block">
              <span className="auto-sublabel">Memory files</span>
              <div className="auto-chip-group">
                {memories.map((mem) => {
                  const active = draft.memory_ids.includes(mem.id);
                  return (
                    <button
                      key={mem.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onToggleMemory(mem.id)}
                      className={`auto-select-pill auto-memory-pill ${active ? "is-active" : ""}`}
                    >
                      {active ? (
                        <Check size={12} strokeWidth={2.6} aria-hidden="true" />
                      ) : (
                        <FileText size={11.5} aria-hidden="true" />
                      )}
                      <span className="truncate max-w-[190px]">
                        {mem.filename || mem.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="auto-field">
          <span className="auto-label">Actions &amp; Workflow</span>
          <div className="auto-chip-group">
            <button
              type="button"
              aria-pressed={draft.allow_proposals}
              onClick={() => {
                haptic("selection");
                setDraft((prev) => ({ ...prev, allow_proposals: !prev.allow_proposals }));
              }}
              className={`auto-select-pill ${draft.allow_proposals ? "is-active" : ""}`}
            >
              {draft.allow_proposals && <Check size={12.5} strokeWidth={2.6} aria-hidden="true" />}
              <span>Allow AI to propose changes</span>
            </button>
          </div>
          <span className="auto-sublabel">
            Staged changes always wait in chat for your review and never auto-apply.
          </span>
          {skills.length > 0 && (
            <div className="auto-memories-block">
              <label className="auto-sublabel" htmlFor="autoSkillSelect">
                Workflow skill (optional)
              </label>
              <SheetSelect
                id="autoSkillSelect"
                aria-label="Workflow skill"
                title="Workflow skill"
                value={draft.skill_slug}
                onChange={(val) => setDraft((prev) => ({ ...prev, skill_slug: val }))}
                options={[
                  { value: "", label: "None (custom prompt only)" },
                  ...skills.map((sk) => ({
                    value: sk.slug,
                    label: sk.title,
                    description: sk.description,
                  })),
                ]}
              />
            </div>
          )}
        </div>

        <div className="auto-field">
          <label className="auto-label" htmlFor="autoPromptInput">
            Prompt
          </label>
          <textarea
            id="autoPromptInput"
            rows={4}
            maxLength={4000}
            className="auto-textarea"
            value={draft.prompt}
            onChange={(e) => setDraft((prev) => ({ ...prev, prompt: e.target.value }))}
            placeholder="Summarize my top priorities for today and flag any schedule conflicts."
          />
        </div>

        {formError && (
          <p role="alert" className="st-feedback error">
            {formError}
          </p>
        )}
      </div>

      <div className="auto-sheet-footer">
        {draft.id ? (
          <button
            type="button"
            disabled={saving}
            onClick={onDelete}
            className={`auto-delete-btn ${confirmDelete ? "is-confirm" : ""}`}
          >
            <Trash2 size={14} aria-hidden="true" />
            <span>{confirmDelete ? "Confirm delete" : "Delete"}</span>
          </button>
        ) : (
          <span />
        )}
        <button type="button" disabled={saving} onClick={onSave} className="auto-save-btn">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </BottomSheet>
  );
}

