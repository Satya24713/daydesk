"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  BellOff,
  Plus,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import {
  deleteAutomationApi,
  getNotificationSettingsApi,
  hasNativeBridge,
  listAutomationsApi,
  listSkillsApi,
  requestNotificationPermission,
  runAutomationNowApi,
  saveAutomationApi,
  saveNotificationSettingsApi,
} from "@/lib/client";
import { haptic } from "@/lib/haptics";
import type { Memory, SkillCatalogItem } from "@/lib/types";

import {
  DEFAULT_NOTIF_SETTINGS,
  getCachedAutomations,
  getCachedNotificationSettings,
  normalizeAutomation,
  normalizeNotificationSettings,
  setCachedAutomations,
  setCachedNotificationSettings,
  toBoolean,
  type AutomationItem,
  type NotificationSettings,
} from "@/lib/automations-cache";
import {
  ALL_DAYS,
  makeDraft,
  to24hHhmm,
  type AutomationDraft,
} from "./automations/automation-helpers";
import { AutomationItemCard, ToggleSwitch } from "./automations/automation-item-card";
import { AutomationEditorSheet } from "./automations/automation-editor-sheet";
export type { AutomationItem, NotificationSettings };

function AutomationNotificationsCard({
  notif,
  onRequestPermission,
  onToggle,
}: {
  notif: NotificationSettings;
  onRequestPermission: () => void;
  onToggle: (key: "taskRemindersEnabled" | "aiNotificationsEnabled") => void;
}) {
  return (
    <section className="auto-notif-stack" aria-label="Notification preferences">
      <p className="st-section-kicker">Alerts</p>
      {!notif.hasPermission && (
        <div className="auto-perm-bar" role="status">
          <div className="auto-perm-copy">
            <BellOff size={15} aria-hidden="true" />
            <span>Notifications are off</span>
          </div>
          <button
            type="button"
            className="auto-pill-btn auto-pill-btn-dark"
            onClick={onRequestPermission}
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

      <div className="st-group-card auto-notif-group">
        <article className={`auto-card auto-notif-card ${!notif.taskRemindersEnabled ? "is-paused" : ""}`}>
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
              onChange={() => onToggle("taskRemindersEnabled")}
            />
          </div>
        </article>

        <article className={`auto-card auto-notif-card ${!notif.aiNotificationsEnabled ? "is-paused" : ""}`}>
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
              onChange={() => onToggle("aiNotificationsEnabled")}
            />
          </div>
        </article>
      </div>
    </section>
  );
}

export function AutomationsSettings({
  memories,
  initialAutomations = null,
  initialNotifSettings = null,
  onAutomationsLoaded,
  onNotifSettingsLoaded,
}: {
  memories: Memory[];
  initialAutomations?: AutomationItem[] | null;
  initialNotifSettings?: NotificationSettings | null;
  onAutomationsLoaded?: (items: AutomationItem[]) => void;
  onNotifSettingsLoaded?: (settings: NotificationSettings) => void;
}) {
  const isNative = hasNativeBridge();
  const [automations, setAutomations] = useState<AutomationItem[]>(
    () => initialAutomations ?? getCachedAutomations() ?? [],
  );
  const [hasLoaded, setHasLoaded] = useState(
    () => initialAutomations !== null || getCachedAutomations() !== null,
  );
  const [notif, setNotif] = useState<NotificationSettings>(
    () => initialNotifSettings ?? getCachedNotificationSettings() ?? DEFAULT_NOTIF_SETTINGS,
  );
  const [skills, setSkills] = useState<SkillCatalogItem[]>([]);
  const [runningIds, setRunningIds] = useState<Set<string>>(() => new Set());
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<AutomationDraft>(() => makeDraft());
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [formError, setFormError] = useState("");
  const runTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const memoryMap = useMemo(() => new Map(memories.map((m) => [m.id, m])), [memories]);

  const loadNotificationSettings = useCallback(async () => {
    if (!hasNativeBridge()) return;
    try {
      const parsed = (await getNotificationSettingsApi()) as Partial<NotificationSettings>;
      if (!parsed || typeof parsed !== "object") return;
      const nextNotif = normalizeNotificationSettings(parsed);
      setCachedNotificationSettings(nextNotif);
      setNotif(nextNotif);
      onNotifSettingsLoaded?.(nextNotif);
    } catch (err) {
      // Keep current state if bridge payload is malformed.
      console.debug("Ignored malformed notification settings payload", err);
    }
  }, [onNotifSettingsLoaded]);

  const loadAutomations = useCallback(async () => {
    if (!hasNativeBridge()) return;
    try {
      const parsed = await listAutomationsApi();
      if (Array.isArray(parsed)) {
        const nextItems = parsed
          .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
          .map(normalizeAutomation);
        setCachedAutomations(nextItems);
        setAutomations(nextItems);
        setHasLoaded(true);
        onAutomationsLoaded?.(nextItems);
      }
    } catch {
      setHasLoaded(true);
      toast.error("Could not load automations.");
    }
  }, [onAutomationsLoaded]);

  useEffect(() => {
    if (!isNative) return;
    const initTimer = window.setTimeout(() => {
      void loadNotificationSettings();
      void loadAutomations();
      void listSkillsApi()
        .then((list) => {
          if (Array.isArray(list)) {
            setSkills(
              list
                .filter((s) => s && typeof s.slug === "string")
                .map((s) => ({
                  slug: s.slug,
                  title: s.title || s.slug,
                  description: s.description || "",
                  source: s.source === "user" ? "user" : "builtin",
                })),
            );
          }
        })
        .catch(() => {});
    }, 0);
    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        void loadNotificationSettings();
        void loadAutomations();
      }
    };
    const onRefresh = () => {
      void loadAutomations();
      void loadNotificationSettings();
    };
    const onPermissionResult = () => void loadNotificationSettings();
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener("daydesk:refresh", onRefresh);
    window.addEventListener("daydesk:notification-permission-result", onPermissionResult);
    return () => {
      window.clearTimeout(initTimer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener("daydesk:refresh", onRefresh);
      window.removeEventListener("daydesk:notification-permission-result", onPermissionResult);
    };
  }, [isNative, loadAutomations, loadNotificationSettings]);

  useEffect(() => {
    const timers = runTimersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  async function updateNotificationToggle(
    key: "taskRemindersEnabled" | "aiNotificationsEnabled",
  ) {
    haptic("selection");
    const nextValue = !notif[key];
    setNotif((prev) => ({ ...prev, [key]: nextValue }));
    try {
      const parsed = (await saveNotificationSettingsApi({
        [key]: nextValue,
      })) as Partial<NotificationSettings>;
      if (parsed && typeof parsed === "object") {
        const nextNotif: NotificationSettings = {
          taskRemindersEnabled: toBoolean(
            parsed.taskRemindersEnabled,
            key === "taskRemindersEnabled" ? nextValue : notif.taskRemindersEnabled,
          ),
          aiNotificationsEnabled: toBoolean(
            parsed.aiNotificationsEnabled,
            key === "aiNotificationsEnabled" ? nextValue : notif.aiNotificationsEnabled,
          ),
          hasPermission: toBoolean(parsed.hasPermission, notif.hasPermission),
          canExactAlarms: toBoolean(parsed.canExactAlarms, notif.canExactAlarms),
        };
        setCachedNotificationSettings(nextNotif);
        setNotif(nextNotif);
        onNotifSettingsLoaded?.(nextNotif);
      }
    } catch (err) {
      setNotif((prev) => ({ ...prev, [key]: !nextValue }));
      toast.error((err as Error).message || "Could not save notification setting.");
    }
  }

  function handleRequestPermission() {
    haptic("light");
    try {
      requestNotificationPermission();
    } catch {
      toast.error("Could not request notification permission.");
    }
  }

  async function toggleAutomationEnabled(item: AutomationItem) {
    haptic("selection");
    const nextEnabled = !item.enabled;
    setAutomations((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, enabled: nextEnabled } : a)),
    );
    try {
      const parsed = await saveAutomationApi({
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
        allow_proposals: item.allow_proposals,
        skill_slug: item.skill_slug,
      });
      if (parsed && typeof parsed === "object") {
        const savedItem = normalizeAutomation(parsed);
        setAutomations((prev) => {
          const next = prev.map((a) => (a.id === item.id ? savedItem : a));
          setCachedAutomations(next);
          return next;
        });
      }
    } catch (err) {
      setAutomations((prev) =>
        prev.map((a) => (a.id === item.id ? { ...a, enabled: !nextEnabled } : a)),
      );
      toast.error((err as Error).message || "Could not update automation.");
    }
  }

  async function handleRunNow(item: AutomationItem) {
    if (runningIds.has(item.id)) return;
    haptic("success");
    setRunningIds((prev) => new Set(prev).add(item.id));
    try {
      await runAutomationNowApi(item.id);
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
      void loadAutomations();
    }, 3000);
    runTimersRef.current.set(item.id, timer);
  }

  function openEditor(item?: AutomationItem) {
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

  async function handleSaveDraft() {
    const trimmedName = draft.name.trim();
    const trimmedPrompt = draft.prompt.trim();
    if (!trimmedName) return setFormError("Give this automation a short name.");
    if (!trimmedPrompt) return setFormError("Add instructions for what Daydesk should do.");
    if (draft.days.length === 0) return setFormError("Pick at least one repeat day.");

    setSaving(true);
    setFormError("");
    try {
      if (!hasNativeBridge()) throw new Error("Automations require the Android app.");
      await saveAutomationApi({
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
        allow_proposals: draft.allow_proposals,
        skill_slug: draft.skill_slug,
      });
      haptic("success");
      void loadAutomations();
      setEditorOpen(false);
      toast.success(draft.id ? "Automation updated" : "Automation scheduled");
    } catch (err) {
      setFormError((err as Error).message || "Could not save automation.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteDraft() {
    if (!draft.id) return;
    if (!confirmDelete) {
      haptic("selection");
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      await deleteAutomationApi(draft.id);
      haptic("warning");
      void loadAutomations();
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
          <span className="st-gemini-heading">
            <span className="auto-web-icon" aria-hidden="true">
              <Bell size={15} strokeWidth={2.1} />
            </span>
            <h3 className="auto-card-title">Automations run on Android</h3>
          </span>
          <p className="auto-muted-copy">
            Scheduled briefings, exact task reminders, and background AI replies
            run natively in the Daydesk Android app. Open this tab on your phone
            to manage schedules and notifications.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="auto-stack">
      <AutomationNotificationsCard
        notif={notif}
        onRequestPermission={handleRequestPermission}
        onToggle={(key) => void updateNotificationToggle(key)}
      />

      <section className="auto-section" aria-label="Scheduled automations">
        <div className="auto-section-head">
          <h3 className="auto-section-title">Automations</h3>
          <button type="button" className="auto-new-btn" onClick={() => openEditor()}>
            <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
            <span>New</span>
          </button>
        </div>

        {!hasLoaded ? (
          <div className="auto-list" aria-hidden="true">
            <div className="auto-card" style={{ height: 112 }} />
          </div>
        ) : automations.length === 0 ? (
          <div className="auto-empty-card">
            <Sparkles size={18} aria-hidden="true" className="auto-empty-icon" />
            <p className="auto-empty-title">No scheduled briefings yet</p>
            <p className="auto-muted-copy">
              Create a morning briefing, evening check-in, or routine prompt that runs automatically.
            </p>
          </div>
        ) : (
          <div className="auto-list">
            {automations.map((item) => (
              <AutomationItemCard
                key={item.id}
                item={item}
                isRunning={runningIds.has(item.id)}
                memoryMap={memoryMap}
                onToggleEnabled={(it) => void toggleAutomationEnabled(it)}
                onEdit={openEditor}
                onRunNow={(it) => void handleRunNow(it)}
              />
            ))}
          </div>
        )}
      </section>

      <AutomationEditorSheet
        open={editorOpen}
        draft={draft}
        setDraft={setDraft}
        memories={memories}
        skills={skills}
        saving={saving}
        confirmDelete={confirmDelete}
        formError={formError}
        onClose={() => setEditorOpen(false)}
        onToggleDay={toggleDraftDay}
        onToggleMemory={toggleDraftMemory}
        onSave={() => void handleSaveDraft()}
        onDelete={() => void handleDeleteDraft()}
      />
    </div>
  );
}