"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { api, type AiModelOption } from "@/lib/client";
import { MOTION_DURATION } from "@/lib/motion";
import { useSheetDrag } from "@/lib/use-sheet-drag";
import type { AppData, Profile } from "@/lib/types";
import { MemoryManager } from "./memory-manager";
import {
  getCachedAutomations,
  getCachedNotificationSettings,
  setCachedAutomations as writeCachedAutomations,
  setCachedNotificationSettings as writeCachedNotifSettings,
  type AutomationItem,
  type NotificationSettings,
} from "@/lib/automations-cache";
import { AutomationsSettings } from "./automations-settings";
import { SettingsModelTab } from "./settings-model-tab";
import { SettingsAppTab } from "./settings-app-tab";

type SettingsTab = "memories" | "automations" | "profile" | "model" | "app";

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "memories", label: "Memories" },
  { id: "automations", label: "Automations" },
  { id: "profile", label: "Profile" },
  { id: "model", label: "Model" },
  { id: "app", label: "App" },
];

function SettingsProfileTab({
  profile,
  timezoneOptions,
  error,
  onChangeProfile,
  onSubmit,
}: {
  profile: Profile;
  timezoneOptions: string[];
  error: string;
  onChangeProfile: (next: Profile) => void;
  onSubmit: (e?: React.FormEvent) => Promise<void>;
}) {
  return (
    <form
      key="profile"
      id="stProfileForm"
      role="tabpanel"
      className="st-form-stack st-tabpanel-enter"
      onSubmit={onSubmit}
    >
      <div className="st-field">
        <label className="st-label" htmlFor="stNameInput">
          Your name
        </label>
        <input
          id="stNameInput"
          className="st-input"
          required
          value={profile.name}
          maxLength={100}
          onChange={(e) => onChangeProfile({ ...profile, name: e.target.value })}
        />
      </div>

      <div className="st-field">
        <label className="st-label" htmlFor="stRoleInput">
          Role / focus
        </label>
        <input
          id="stRoleInput"
          className="st-input"
          value={profile.role}
          maxLength={100}
          onChange={(e) => onChangeProfile({ ...profile, role: e.target.value })}
          placeholder="Student, designer, figuring it out…"
        />
      </div>

      <div className="st-field">
        <label className="st-label" htmlFor="stWorldInput">
          Current world
        </label>
        <input
          id="stWorldInput"
          className="st-input"
          value={profile.context}
          maxLength={1000}
          onChange={(e) => onChangeProfile({ ...profile, context: e.target.value })}
          placeholder="School, college, work, or what’s keeping you busy"
        />
      </div>

      <div className="st-field">
        <label className="st-label" htmlFor="stGoalsInput">
          Goals
        </label>
        <textarea
          id="stGoalsInput"
          className="st-textarea"
          rows={3}
          value={profile.goals}
          maxLength={2000}
          onChange={(e) => onChangeProfile({ ...profile, goals: e.target.value })}
          placeholder="No goal is too small."
        />
      </div>

      <div className="st-field">
        <label className="st-label" htmlFor="stTzSelect">
          Planning timezone
        </label>
        <select
          id="stTzSelect"
          className="st-select"
          value={profile.timezone}
          onChange={(e) => onChangeProfile({ ...profile, timezone: e.target.value })}
        >
          {timezoneOptions.map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <p role="alert" className="st-feedback error">
          {error}
        </p>
      )}
    </form>
  );
}

export function SettingsSheet({
  data,
  models = [],
  selectedModel = "auto",
  onSelectModel,
  initialTab = "memories",
  onClose,
  onSaved,
  onChange,
  onOpenTour,
}: {
  data: AppData;
  models?: AiModelOption[];
  selectedModel?: string;
  onSelectModel?: (modelId: string) => void;
  initialTab?: SettingsTab;
  onClose: () => void;
  onSaved: (m: string) => Promise<void>;
  onChange: () => Promise<void>;
  onOpenTour?: () => void;
}) {
  const [draftProfile, setDraftProfile] = useState<Profile | null>(null);
  const profile = draftProfile ?? data.profile;
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const tabsNavRef = useRef<HTMLElement | null>(null);
  const tabBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumb, setThumb] = useState<{ x: number; width: number; ready: boolean }>({
    x: 0,
    width: 0,
    ready: false,
  });

  const memoriesCount = data.memories?.length ?? 0;
  useLayoutEffect(() => {
    const measure = () => {
      const btn = tabBtnRefs.current[tab];
      if (!btn) return;
      setThumb({
        x: btn.offsetLeft,
        width: btn.offsetWidth,
        ready: true,
      });
    };
    measure();
    const nav = tabsNavRef.current;
    if (!nav || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [tab, memoriesCount]);

  const [cachedAutomations, setCachedAutomations] = useState<AutomationItem[] | null>(() =>
    getCachedAutomations(),
  );
  const [cachedNotifSettings, setCachedNotifSettings] = useState<NotificationSettings | null>(() =>
    getCachedNotificationSettings(),
  );
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const { handleProps } = useSheetDrag({
    onClose,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    disabled: Boolean(busy),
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

  const isProfileDirty = useMemo(() => {
    if (!draftProfile) return false;
    const base = data.profile;
    return (
      draftProfile.name !== base.name ||
      draftProfile.role !== base.role ||
      draftProfile.context !== base.context ||
      draftProfile.goals !== base.goals ||
      draftProfile.timezone !== base.timezone
    );
  }, [draftProfile, data.profile]);

  const timezoneOptions = useMemo(
    () =>
      COMMON_TIMEZONES.includes(profile.timezone)
        ? COMMON_TIMEZONES
        : [profile.timezone, ...COMMON_TIMEZONES].filter(Boolean),
    [profile.timezone],
  );

  async function saveProfile(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy("profile");
    setError("");
    try {
      await api("profile", "PATCH", { ...profile, onboarded: true });
      setDraftProfile(null);
      await onSaved("Profile saved");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div
      ref={backdropRef}
      className={`st-backdrop ${closing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="stTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) requestClose();
      }}
    >
      <section ref={sheetRef} className={`st-sheet ${closing ? "is-closing" : ""}`}>
        <header className="st-header" {...handleProps}>
          <div className="mx-auto -mt-2.5 mb-2 flex justify-center sm:hidden" aria-hidden="true">
            <span className="h-1 w-9 rounded-full bg-[#dce0e7]" />
          </div>
          <div className="st-title-row">
            <div>
              <h2 id="stTitle" className="st-title">
                Settings
              </h2>
              <p className="st-subtitle">
                Customize your context, Markdown memories, and model connection.
              </p>
            </div>
            <button
              type="button"
              className="st-close-btn"
              aria-label="Close Settings"
              onClick={requestClose}
            >
              <X size={18} />
            </button>
          </div>

          <nav
            ref={tabsNavRef}
            className="st-tabs"
            role="tablist"
            aria-label="Workspace sections"
          >
            {thumb.ready && (
              <span
                className="st-tabs-thumb"
                aria-hidden="true"
                style={{
                  width: `${thumb.width}px`,
                  transform: `translate3d(${thumb.x}px, 0, 0)`,
                }}
              />
            )}
            {SETTINGS_TABS.map((item) => (
              <button
                key={item.id}
                ref={(el) => {
                  tabBtnRefs.current[item.id] = el;
                }}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className="st-tab"
                onClick={() => {
                  setTab(item.id);
                  setError("");
                }}
              >
                <span>{item.label}</span>
                {item.id === "memories" && memoriesCount > 0 && (
                  <span className="st-tab-count">{memoriesCount}</span>
                )}
              </button>
            ))}
          </nav>
        </header>

        <div className="st-body" ref={bodyRef}>
          {tab === "memories" && (
            <div role="tabpanel" key="memories" className="st-tabpanel-enter">
              <MemoryManager memories={data.memories || []} onChange={onChange} />
            </div>
          )}

          {tab === "automations" && (
            <div
              role="tabpanel"
              key="automations"
              className="st-tabpanel-enter"
              style={{ minHeight: 320 }}
            >
              <AutomationsSettings
                memories={data.memories || []}
                initialAutomations={cachedAutomations}
                initialNotifSettings={cachedNotifSettings}
                onAutomationsLoaded={(items) => {
                  writeCachedAutomations(items);
                  setCachedAutomations(items);
                }}
                onNotifSettingsLoaded={(next) => {
                  writeCachedNotifSettings(next);
                  setCachedNotifSettings(next);
                }}
              />
            </div>
          )}

          {tab === "profile" && (
            <SettingsProfileTab
              profile={profile}
              timezoneOptions={timezoneOptions}
              error={error}
              onChangeProfile={setDraftProfile}
              onSubmit={saveProfile}
            />
          )}

          {tab === "model" && (
            <SettingsModelTab
              data={data}
              models={models}
              selectedModel={selectedModel}
              onSelectModel={onSelectModel}
              busy={busy}
              error={error}
              setBusy={setBusy}
              setError={setError}
              onSaved={onSaved}
            />
          )}

          {tab === "app" && (
            <SettingsAppTab
              data={data}
              busy={busy}
              error={error}
              setBusy={setBusy}
              setError={setError}
              onSaved={onSaved}
              onClose={onClose}
              onOpenTour={onOpenTour}
            />
          )}
        </div>

        {tab === "profile" && (
          <footer className="st-footer">
            <span className={`st-save-status ${!isProfileDirty ? "saved" : ""}`}>
              {isProfileDirty ? (
                "Unsaved changes"
              ) : (
                <>
                  <Check size={14} /> Saved
                </>
              )}
            </span>
            <button
              type="submit"
              form="stProfileForm"
              className="st-btn st-btn-primary"
              disabled={!!busy || !isProfileDirty}
            >
              {busy === "profile" ? "Saving…" : "Save profile"}
            </button>
          </footer>
        )}
      </section>
    </div>
  );
}
