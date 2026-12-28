"use client";

import { Clock, FileText, Pencil, Play } from "lucide-react";
import type { AutomationItem } from "@/lib/automations-cache";
import type { Memory } from "@/lib/types";
import { formatCadence, formatLastRun, formatTime12h } from "./automation-helpers";

export function ToggleSwitch({
  checked,
  label,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`pin-switch auto-switch ${checked ? "is-on" : ""}`}
    >
      <span className="pin-switch-thumb" aria-hidden="true" />
    </button>
  );
}


export function AutomationItemCard({
  item,
  isRunning,
  memoryMap,
  onToggleEnabled,
  onEdit,
  onRunNow,
}: {
  item: AutomationItem;
  isRunning: boolean;
  memoryMap: Map<string, Memory>;
  onToggleEnabled: (item: AutomationItem) => void;
  onEdit: (item: AutomationItem) => void;
  onRunNow: (item: AutomationItem) => void;
}) {
  const lastRunLabel = formatLastRun(item.last_run_at);
  const attachedMemories = item.memory_ids
    .map((id) => memoryMap.get(id))
    .filter((m): m is Memory => Boolean(m));

  return (
    <article className={`auto-card auto-item-card ${!item.enabled ? "is-paused" : ""}`}>
      <div className="auto-item-top">
        <h4 className="auto-item-name">{item.name}</h4>
        <ToggleSwitch
          checked={item.enabled}
          label={`Toggle ${item.name}`}
          onChange={() => onToggleEnabled(item)}
        />
      </div>

      <p className="auto-meta-inline tabular">
        <span className="auto-meta-inline-time">
          <Clock size={12} aria-hidden="true" />
          {formatTime12h(item.time_hhmm)}
        </span>
        <span className="st-stat-dot" aria-hidden="true">·</span>
        <span>{formatCadence(item.days)}</span>
        {item.include_tasks && (
          <>
            <span className="st-stat-dot" aria-hidden="true">·</span>
            <span>Tasks</span>
          </>
        )}
        {item.include_trackers && (
          <>
            <span className="st-stat-dot" aria-hidden="true">·</span>
            <span>Trackers</span>
          </>
        )}
        {item.include_journal && (
          <>
            <span className="st-stat-dot" aria-hidden="true">·</span>
            <span>Journal</span>
          </>
        )}
        {attachedMemories.map((mem) => (
          <span key={mem.id} className="auto-meta-inline-mem">
            <span className="st-stat-dot" aria-hidden="true">·</span>
            <FileText size={11} aria-hidden="true" />
            <span className="truncate max-w-[140px]">{mem.filename || mem.title}</span>
          </span>
        ))}
      </p>

      <p className="auto-prompt-preview">{item.prompt}</p>

      <div className="auto-item-footer">
        <span className="auto-last-run tabular">
          {lastRunLabel ? `Last run ${lastRunLabel}` : ""}
        </span>
        <div className="auto-item-actions">
          <button
            type="button"
            className="auto-pill-btn auto-pill-btn-run"
            disabled={isRunning}
            onClick={() => onRunNow(item)}
          >
            <Play size={11.5} aria-hidden="true" />
            <span>{isRunning ? "Running…" : "Run now"}</span>
          </button>
          <button
            type="button"
            className="auto-pill-btn auto-pill-btn-subtle"
            onClick={() => onEdit(item)}
          >
            <Pencil size={12} aria-hidden="true" />
            <span>Edit</span>
          </button>
        </div>
      </div>
    </article>
  );
}

