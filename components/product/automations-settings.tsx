"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  BellOff,
  Check,
  Clock,
  FileText,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { haptic } from "@/lib/haptics";
import type { Memory } from "@/lib/types";
import {
  BottomSheet,
  HOUR_ITEMS,
  MINUTE_ITEMS,
  PERIOD_ITEMS,
  WheelColumn,
} from "@/components/ui/native-pickers";

export type AutomationItem = {
  id: string;
  name: string;
  enabled: boolean;
  time_hhmm: string;
  days: string[];
  prompt: string;
  include_tasks: boolean;
  include_trackers: boolean;
  include_journal: boolean;
  memory_ids: string[];
  last_run_at: string | null;
  created_at?: string;
  updated_at?: string;
};

type NotificationSettings = {
  taskRemindersEnabled: boolean;
  aiNotificationsEnabled: boolean;
  hasPermission: boolean;
  canExactAlarms: boolean;
};

type AutomationDraft = {
  id?: string;
  name: string;
  enabled: boolean;
  hour12: number;
  minute: number;
  period: "AM" | "PM";
  days: string[];
  prompt: string;
  include_tasks: boolean;
  include_trackers: boolean;
  include_journal: boolean;
  memory_ids: string[];
};

const DAY_DEFS = [
  { key: "mon", short: "M", label: "Mon" },
  { key: "tue", short: "T", label: "Tue" },
  { key: "wed", short: "W", label: "Wed" },
  { key: "thu", short: "T", label: "Thu" },
  { key: "fri", short: "F", label: "Fri" },
  { key: "sat", short: "S", label: "Sat" },
  { key: "sun", short: "S", label: "Sun" },
] as const;

const ALL_DAYS = DAY_DEFS.map((d) => d.key);
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];
const WEEKENDS = ["sat", "sun"];

const DEFAULT_NOTIF_SETTINGS: NotificationSettings = {
  taskRemindersEnabled: true,
  aiNotificationsEnabled: true,
  hasPermission: true,
  canExactAlarms: true,
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const s = value.trim().toLowerCase();
    if (s === "true" || s === "1") return true;
    if (s === "false" || s === "0") return false;
  }
  return fallback;
}

function parseStringArray(raw: unknown, fallback: string[]): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function normalizeAutomation(raw: Record<string, unknown>): AutomationItem {
  const days = parseStringArray(raw.days_json ?? raw.days, ALL_DAYS).map((d) =>
    d.toLowerCase(),
  );
  const validDays = days.filter((d) => ALL_DAYS.includes(d as (typeof ALL_DAYS)[number]));
  return {
    id: String(raw.id || ""),
    name: String(raw.name || "Automation"),
    enabled: toBoolean(raw.enabled, true),
    time_hhmm:
      typeof raw.time_hhmm === "string" && /^\d{2}:\d{2}$/.test(raw.time_hhmm)
        ? raw.time_hhmm
        : "08:00",
    days: validDays.length > 0 ? validDays : [...ALL_DAYS],
    prompt: String(raw.prompt || ""),
    include_tasks: toBoolean(raw.include_tasks, true),
    include_trackers: toBoolean(raw.include_trackers, true),
    include_journal: toBoolean(raw.include_journal, false),
    memory_ids: parseStringArray(raw.memory_ids_json ?? raw.memory_ids, []),
    last_run_at: typeof raw.last_run_at === "string" && raw.last_run_at ? raw.last_run_at : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : undefined,
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : undefined,
  };
}

function hhmmTo12h(hhmm: string): { hour12: number; minute: number; period: "AM" | "PM" } {
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  const h24 = match ? Math.min(23, Math.max(0, Number(match[1]))) : 8;
  const minute = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;
  const period: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute, period };
}

function to24hHhmm(hour12: number, minute: number, period: "AM" | "PM"): string {
  const base = hour12 % 12;
  const h24 = period === "PM" ? base + 12 : base;
  return `${pad2(h24)}:${pad2(minute)}`;
}

function formatTime12h(hhmm: string): string {
  const { hour12, minute, period } = hhmmTo12h(hhmm);
  return `${hour12}:${pad2(minute)} ${period}`;
}

function formatCadence(days: string[]): string {
  const set = new Set(days.map((d) => d.toLowerCase()));
  if (set.size === 0 || set.size === 7) return "Daily";
  if (set.size === 5 && WEEKDAYS.every((d) => set.has(d))) return "Weekdays";
  if (set.size === 2 && WEEKENDS.every((d) => set.has(d))) return "Weekends";
  return DAY_DEFS.filter((d) => set.has(d.key))
    .map((d) => d.label)
    .join(", ");
}

function formatLastRun(iso: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return "";
  const diffMs = Date.now() - dt.getTime();
  if (diffMs >= 0 && diffMs < 60_000) return "Just now";
  if (diffMs >= 0 && diffMs < 3_600_000) {
    return `${Math.max(1, Math.floor(diffMs / 60_000))}m ago`;
  }
  if (diffMs >= 0 && diffMs < 86_400_000) {
    return `${Math.floor(diffMs / 3_600_000)}h ago`;
  }
  return dt.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function makeDraft(item?: AutomationItem): AutomationDraft {
  if (!item) {
    return {
      name: "",
      enabled: true,
      hour12: 8,
      minute: 0,
      period: "AM",
      days: [...ALL_DAYS],
      prompt: "",
      include_tasks: true,
      include_trackers: true,
      include_journal: false,
      memory_ids: [],
    };
  }
  const t = hhmmTo12h(item.time_hhmm);
  return {
    id: item.id,
    name: item.name,
    enabled: item.enabled,
    hour12: t.hour12,
    minute: t.minute,
    period: t.period,
    days: item.days.length > 0 ? [...item.days] : [...ALL_DAYS],
    prompt: item.prompt,
    include_tasks: item.include_tasks,
    include_trackers: item.include_trackers,
    include_journal: item.include_journal,
    memory_ids: [...item.memory_ids],
  };
}

function ToggleSwitch({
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

export function AutomationsSettings({ memories }: { memories: Memory[] }) {
  const isNative =
    typeof window !== "undefined" &&
    typeof window.AndroidBridge?.listAutomations === "function";

  const [automations, setAutomations] = useState<AutomationItem[]>([]);
  const [notif, setNotif] = useState<NotificationSettings>(DEFAULT_NOTIF_SETTINGS);
  const [runningIds, setRunningIds] = useState<Set<string>>(() => new Set());
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<AutomationDraft>(() => makeDraft());
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState("");
  const runTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const permTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const memoryMap = useMemo(
    () => new Map(memories.map((m) => [m.id, m])),
    [memories],
  );

  const loadNotificationSettings = useCallback(() => {
    if (typeof window === "undefined" || !window.AndroidBridge?.getNotificationSettings) {
      return;
    }
    try {
      const raw = window.AndroidBridge.getNotificationSettings();
      const parsed = JSON.parse(raw || "{}") as Partial<NotificationSettings>;
      setNotif({
        taskRemindersEnabled: toBoolean(parsed.taskRemindersEnabled, true),
        aiNotificationsEnabled: toBoolean(parsed.aiNotificationsEnabled, true),
        hasPermission: toBoolean(parsed.hasPermission, true),
        canExactAlarms: toBoolean(parsed.canExactAlarms, true),
      });
    } catch {
      // Keep current state if bridge payload is malformed.
    }
  }, []);

  const loadAutomations = useCallback(() => {
    if (typeof window === "undefined" || !window.AndroidBridge?.listAutomations) {
      return;
    }
    try {
      const raw = window.AndroidBridge.listAutomations();
      const parsed = JSON.parse(raw || "[]");
      if (Array.isArray(parsed)) {
        setAutomations(
          parsed
            .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
            .map(normalizeAutomation),
        );
      }
    } catch {
      toast.error("Could not load automations.");
    }
  }, []);

  useEffect(() => {
    if (!isNative) return;
    loadNotificationSettings();
    loadAutomations();

    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        loadNotificationSettings();
        loadAutomations();
      }
    };
    const onRefresh = () => {
      loadAutomations();
      loadNotificationSettings();
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("daydesk:refresh", onRefresh);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("daydesk:refresh", onRefresh);
    };
  }, [isNative, loadAutomations, loadNotificationSettings]);

  useEffect(() => {
    const timers = runTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      if (permTimerRef.current) clearTimeout(permTimerRef.current);
    };
  }, []);

  function updateNotificationToggle(
    key: "taskRemindersEnabled" | "aiNotificationsEnabled",
  ) {
    haptic("selection");
    const nextValue = !notif[key];
    setNotif((prev) => ({ ...prev, [key]: nextValue }));
    try {
      const raw = window.AndroidBridge?.saveNotificationSettings?.(
        JSON.stringify({ [key]: nextValue }),
      );
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<NotificationSettings> & {
          error?: string;
        };
        if (parsed.error) throw new Error(parsed.error);
        setNotif({
          taskRemindersEnabled: toBoolean(parsed.taskRemindersEnabled, nextValue),
          aiNotificationsEnabled: toBoolean(parsed.aiNotificationsEnabled, nextValue),
          hasPermission: toBoolean(parsed.hasPermission, notif.hasPermission),
          canExactAlarms: toBoolean(parsed.canExactAlarms, notif.canExactAlarms),
        });
      }
    } catch (err) {
      setNotif((prev) => ({ ...prev, [key]: !nextValue }));
      toast.error((err as Error).message || "Could not save notification setting.");
    }
  }

  function handleRequestPermission() {
    haptic("light");
    try {
      window.AndroidBridge?.requestNotificationPermission?.();
      if (permTimerRef.current) clearTimeout(permTimerRef.current);
      permTimerRef.current = setTimeout(() => {
        permTimerRef.current = null;
        loadNotificationSettings();
      }, 900);
    } catch {
      toast.error("Could not request notification permission.");
    }
  }

  function toggleAutomationEnabled(item: AutomationItem) {
    haptic("selection");
    const nextEnabled = !item.enabled;
    setAutomations((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, enabled: nextEnabled } : a)),
    );
    try {
      const payload = {
        id: item.id,
        name: item.name,
        enabled: nextEnabled,
        time_hhmm: item.time_hhmm,
        days: item.days,
        days_json: JSON.stringify(item.days),
        prompt: item.prompt,
        include_tasks: item.include_tasks,
        include_trackers: item.include_trackers,
        include_journal: item.include_journal,
        memory_ids: item.memory_ids,
        memory_ids_json: JSON.stringify(item.memory_ids),
      };
      const raw = window.AndroidBridge?.saveAutomation?.(JSON.stringify(payload));
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed.error) throw new Error(String(parsed.error));
        const savedItem = normalizeAutomation(parsed);
        setAutomations((prev) =>
          prev.map((a) => (a.id === item.id ? savedItem : a)),
        );
      }
    } catch (err) {
      setAutomations((prev) =>
        prev.map((a) => (a.id === item.id ? { ...a, enabled: !nextEnabled } : a)),
      );
      toast.error((err as Error).message || "Could not update automation.");
    }
  }

  function handleRunNow(item: AutomationItem) {
    if (runningIds.has(item.id)) return;
    haptic("success");
    setRunningIds((prev) => new Set(prev).add(item.id));
    try {
      const raw = window.AndroidBridge?.runAutomationNow?.(item.id);
      if (raw) {
        const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
        if (parsed.error) throw new Error(parsed.error);
      }
      toast.success(`Running "${item.name}"…`);
    } catch (err) {
      toast.error((err as Error).message || "Could not run automation.");
      setRunningIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      return;
    }
    const existing = runTimersRef.current.get(item.id);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      runTimersRef.current.delete(item.id);
      setRunningIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      loadAutomations();
    }, 3000);
    runTimersRef.current.set(item.id, timer);
  }

  function openNew() {
    haptic("light");
    setFormError("");
    setConfirmDelete(false);
    setDraft(makeDraft());
    setEditorOpen(true);
  }

  function openEdit(item: AutomationItem) {
    haptic("light");
    setFormError("");
    setConfirmDelete(false);
    setDraft(makeDraft(item));
    setEditorOpen(true);
  }

  function toggleDraftDay(dayKey: string) {
    haptic("selection");
    setDraft((prev) => {
      const has = prev.days.includes(dayKey);
      if (has && prev.days.length === 1) return prev;
      const nextDays = has
        ? prev.days.filter((d) => d !== dayKey)
        : ALL_DAYS.filter((d) => d === dayKey || prev.days.includes(d));
      return { ...prev, days: nextDays };
    });
  }

  function toggleDraftMemory(memoryId: string) {
    haptic("selection");
    setDraft((prev) => {
      const has = prev.memory_ids.includes(memoryId);
      return {
        ...prev,
        memory_ids: has
          ? prev.memory_ids.filter((id) => id !== memoryId)
          : [...prev.memory_ids, memoryId],
      };
    });
  }

  function handleSaveDraft() {
    const trimmedName = draft.name.trim();
    const trimmedPrompt = draft.prompt.trim();
    if (!trimmedName) {
      setFormError("Give this automation a short name.");
      return;
    }
    if (!trimmedPrompt) {
      setFormError("Add instructions for what Daydesk should do.");
      return;
    }
    if (draft.days.length === 0) {
      setFormError("Pick at least one repeat day.");
      return;
    }

    setSaving(true);
    setFormError("");
    try {
      const payload = {
        ...(draft.id ? { id: draft.id } : {}),
        name: trimmedName,
        enabled: draft.enabled,
        time_hhmm: to24hHhmm(draft.hour12, draft.minute, draft.period),
        days: draft.days,
        days_json: JSON.stringify(draft.days),
        prompt: trimmedPrompt,
        include_tasks: draft.include_tasks,
        include_trackers: draft.include_trackers,
        include_journal: draft.include_journal,
        memory_ids: draft.memory_ids,
        memory_ids_json: JSON.stringify(draft.memory_ids),
      };
      const raw = window.AndroidBridge?.saveAutomation?.(JSON.stringify(payload));
      if (!raw) throw new Error("Automations require the Android app.");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed.error) throw new Error(String(parsed.error));

      haptic("success");
      loadAutomations();
      setEditorOpen(false);
      toast.success(draft.id ? "Automation updated" : "Automation scheduled");
    } catch (err) {
      setFormError((err as Error).message || "Could not save automation.");
    } finally {
      setSaving(false);
    }
  }

  function handleDeleteDraft() {
    if (!draft.id) return;
    if (!confirmDelete) {
      haptic("selection");
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const raw = window.AndroidBridge?.deleteAutomation?.(draft.id);
      if (raw) {
        const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
        if (parsed.error) throw new Error(parsed.error);
      }
      haptic("warning");
      loadAutomations();
      setEditorOpen(false);
      setConfirmDelete(false);
      toast.success("Automation deleted");
    } catch (err) {
      setFormError((err as Error).message || "Could not delete automation.");
    } finally {
      setSaving(false);
    }
  }

  if (!isNative) {
    return (
      <div className="auto-stack">
        <div className="auto-card auto-web-note">
          <div className="auto-web-icon" aria-hidden="true">
            <Bell size={18} />
          </div>
          <div>
            <h3 className="auto-card-title">Automations run on Android</h3>
            <p className="auto-muted-copy">
              Scheduled briefings, exact task reminders, and background AI replies
              run natively in the Daydesk Android app. Open this tab on your phone
              to manage schedules and notifications.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auto-stack">
      {/* Notifications Card */}
      <section className="auto-card" aria-label="Notification preferences">
        {!notif.hasPermission && (
          <div className="auto-perm-bar" role="status">
            <div className="auto-perm-copy">
              <BellOff size={15} aria-hidden="true" />
              <span>Notifications are off</span>
            </div>
            <button
              type="button"
              className="auto-pill-btn auto-pill-btn-dark"
              onClick={handleRequestPermission}
            >
              Enable
            </button>
          </div>
        )}

        {notif.hasPermission && !notif.canExactAlarms && (
          <p className="auto-exact-hint">
            <AlertCircle size={13} aria-hidden="true" />
            <span>
              Exact timing needs <em>Alarms &amp; reminders</em> enabled in Android settings.
            </span>
          </p>
        )}

        <div className="auto-notif-row">
          <div className="auto-notif-text">
            <span className="auto-row-title">Task due reminders</span>
            <span className="auto-row-sub">
              Notify at scheduled task times with 1-tap Mark Done
            </span>
          </div>
          <ToggleSwitch
            checked={notif.taskRemindersEnabled}
            label="Task due reminders"
            onChange={() => updateNotificationToggle("taskRemindersEnabled")}
          />
        </div>

        <div className="auto-divider" />

        <div className="auto-notif-row">
          <div className="auto-notif-text">
            <span className="auto-row-title">AI reply notifications</span>
            <span className="auto-row-sub">
              Notify when automations or background replies finish
            </span>
          </div>
          <ToggleSwitch
            checked={notif.aiNotificationsEnabled}
            label="AI reply notifications"
            onChange={() => updateNotificationToggle("aiNotificationsEnabled")}
          />
        </div>
      </section>

      {/* Scheduled Automations Section */}
      <section className="auto-section" aria-label="Scheduled automations">
        <div className="auto-section-head">
          <h3 className="auto-section-title">Automations</h3>
          <button
            type="button"
            className="auto-new-btn"
            onClick={openNew}
          >
            <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
            <span>New</span>
          </button>
        </div>

        {automations.length === 0 ? (
          <div className="auto-empty-card">
            <Sparkles size={18} aria-hidden="true" className="auto-empty-icon" />
            <p className="auto-empty-title">No scheduled briefings yet</p>
            <p className="auto-muted-copy">
              Create a morning briefing, evening check-in, or routine prompt that runs automatically.
            </p>
          </div>
        ) : (
          <div className="auto-list">
            {automations.map((item) => {
              const isRunning = runningIds.has(item.id);
              const lastRunLabel = formatLastRun(item.last_run_at);
              const attachedMemories = item.memory_ids
                .map((id) => memoryMap.get(id))
                .filter((m): m is Memory => Boolean(m));

              return (
                <article
                  key={item.id}
                  className={`auto-card auto-item-card ${!item.enabled ? "is-paused" : ""}`}
                >
                  <div className="auto-item-top">
                    <h4 className="auto-item-name">{item.name}</h4>
                    <ToggleSwitch
                      checked={item.enabled}
                      label={`Toggle ${item.name}`}
                      onChange={() => toggleAutomationEnabled(item)}
                    />
                  </div>

                  <div className="auto-pill-row">
                    <span className="auto-meta-pill auto-meta-time tabular">
                      <Clock size={11.5} aria-hidden="true" />
                      {formatTime12h(item.time_hhmm)}
                    </span>
                    <span className="auto-meta-pill">
                      {formatCadence(item.days)}
                    </span>
                    {item.include_tasks && (
                      <span className="auto-ctx-pill">Tasks</span>
                    )}
                    {item.include_trackers && (
                      <span className="auto-ctx-pill">Trackers</span>
                    )}
                    {item.include_journal && (
                      <span className="auto-ctx-pill">Journal</span>
                    )}
                    {attachedMemories.map((mem) => (
                      <span key={mem.id} className="auto-ctx-pill auto-ctx-memory">
                        <FileText size={10.5} aria-hidden="true" />
                        <span className="truncate max-w-[140px]">
                          {mem.filename || mem.title}
                        </span>
                      </span>
                    ))}
                  </div>

                  <p className="auto-prompt-preview">{item.prompt}</p>

                  <div className="auto-item-footer">
                    <span className="auto-last-run tabular">
                      {lastRunLabel ? `Last run ${lastRunLabel}` : ""}
                    </span>
                    <div className="auto-item-actions">
                      <button
                        type="button"
                        className="auto-pill-btn auto-pill-btn-subtle"
                        onClick={() => openEdit(item)}
                      >
                        <Pencil size={12} aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        className="auto-pill-btn auto-pill-btn-run"
                        disabled={isRunning}
                        onClick={() => handleRunNow(item)}
                      >
                        <Play size={11.5} aria-hidden="true" />
                        <span>{isRunning ? "Running…" : "Run now"}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Create / Edit Automation Sheet */}
      <BottomSheet
        open={editorOpen}
        title={draft.id ? "Edit automation" : "New automation"}
        onClose={() => {
          if (!saving) setEditorOpen(false);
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
                    onClick={() => toggleDraftDay(day.key)}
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
              <button
                type="button"
                aria-pressed={draft.include_tasks}
                onClick={() => {
                  haptic("selection");
                  setDraft((prev) => ({ ...prev, include_tasks: !prev.include_tasks }));
                }}
                className={`auto-select-pill ${draft.include_tasks ? "is-active" : ""}`}
              >
                {draft.include_tasks && <Check size={12.5} strokeWidth={2.6} aria-hidden="true" />}
                <span>Today&apos;s Tasks</span>
              </button>
              <button
                type="button"
                aria-pressed={draft.include_trackers}
                onClick={() => {
                  haptic("selection");
                  setDraft((prev) => ({
                    ...prev,
                    include_trackers: !prev.include_trackers,
                  }));
                }}
                className={`auto-select-pill ${draft.include_trackers ? "is-active" : ""}`}
              >
                {draft.include_trackers && (
                  <Check size={12.5} strokeWidth={2.6} aria-hidden="true" />
                )}
                <span>Trackers</span>
              </button>
              <button
                type="button"
                aria-pressed={draft.include_journal}
                onClick={() => {
                  haptic("selection");
                  setDraft((prev) => ({
                    ...prev,
                    include_journal: !prev.include_journal,
                  }));
                }}
                className={`auto-select-pill ${draft.include_journal ? "is-active" : ""}`}
              >
                {draft.include_journal && (
                  <Check size={12.5} strokeWidth={2.6} aria-hidden="true" />
                )}
                <span>Recent Journal</span>
              </button>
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
                        onClick={() => toggleDraftMemory(mem.id)}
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
              onClick={handleDeleteDraft}
              className={`auto-delete-btn ${confirmDelete ? "is-confirm" : ""}`}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>{confirmDelete ? "Confirm delete" : "Delete"}</span>
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveDraft}
            className="auto-save-btn"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}
