"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BellRing,
  BookMarked,
  Brain,
  Check,
  ChevronRight,
  Cpu,
  Eye,
  Globe,
  HardDriveDownload,
  Mic,
  Pencil,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import { api, type AiModelOption } from "@/lib/client";
import { MOTION_DURATION } from "@/lib/motion";
import {
  classifyProfileMd,
  PROFILE_MD_MAX_CHARS,
  PROFILE_MD_TEMPLATE,
} from "@/lib/profile";
import type { AppData, Profile } from "@/lib/types";
import { AssistantMarkdown } from "./assistant-markdown";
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
import { SettingsAutonomyTab } from "./settings-autonomy-tab";
import { SettingsVoiceTab } from "./settings-voice-tab";
import { SettingsSemanticBrainTab } from "./settings-semantic-brain-tab";
import { SettingsAppTab } from "./settings-app-tab";
import { SheetSelect } from "@/components/ui/native-pickers";

type SettingsTab = "memories" | "semantic" | "automations" | "autonomy" | "voice" | "profile" | "model" | "app";

type TimezoneOption = {
  value: string;
  label: string;
  description: string;
};

const TIMEZONE_OPTIONS: TimezoneOption[] = [
  { value: "Asia/Kolkata", label: "India (IST)", description: "Asia/Kolkata · UTC+5:30" },
  { value: "America/New_York", label: "United States · Eastern", description: "America/New_York · ET" },
  { value: "America/Chicago", label: "United States · Central", description: "America/Chicago · CT" },
  { value: "America/Denver", label: "United States · Mountain", description: "America/Denver · MT" },
  { value: "America/Los_Angeles", label: "United States · Pacific", description: "America/Los_Angeles · PT" },
  { value: "America/Toronto", label: "Canada · Eastern", description: "America/Toronto · ET" },
  { value: "America/Vancouver", label: "Canada · Pacific", description: "America/Vancouver · PT" },
  { value: "Europe/London", label: "United Kingdom", description: "Europe/London · GMT/BST" },
  { value: "Europe/Dublin", label: "Ireland", description: "Europe/Dublin · GMT/IST" },
  { value: "Europe/Berlin", label: "Germany", description: "Europe/Berlin · CET/CEST" },
  { value: "Europe/Paris", label: "France", description: "Europe/Paris · CET/CEST" },
  { value: "Europe/Amsterdam", label: "Netherlands", description: "Europe/Amsterdam · CET/CEST" },
  { value: "Europe/Madrid", label: "Spain", description: "Europe/Madrid · CET/CEST" },
  { value: "Europe/Rome", label: "Italy", description: "Europe/Rome · CET/CEST" },
  { value: "Europe/Zurich", label: "Switzerland", description: "Europe/Zurich · CET/CEST" },
  { value: "Europe/Stockholm", label: "Sweden", description: "Europe/Stockholm · CET/CEST" },
  { value: "Europe/Warsaw", label: "Poland", description: "Europe/Warsaw · CET/CEST" },
  { value: "Europe/Istanbul", label: "Turkey", description: "Europe/Istanbul · UTC+3" },
  { value: "Asia/Dubai", label: "United Arab Emirates", description: "Asia/Dubai · UTC+4" },
  { value: "Asia/Riyadh", label: "Saudi Arabia", description: "Asia/Riyadh · UTC+3" },
  { value: "Asia/Karachi", label: "Pakistan", description: "Asia/Karachi · UTC+5" },
  { value: "Asia/Dhaka", label: "Bangladesh", description: "Asia/Dhaka · UTC+6" },
  { value: "Asia/Colombo", label: "Sri Lanka", description: "Asia/Colombo · UTC+5:30" },
  { value: "Asia/Kathmandu", label: "Nepal", description: "Asia/Kathmandu · UTC+5:45" },
  { value: "Asia/Singapore", label: "Singapore", description: "Asia/Singapore · UTC+8" },
  { value: "Asia/Kuala_Lumpur", label: "Malaysia", description: "Asia/Kuala_Lumpur · UTC+8" },
  { value: "Asia/Bangkok", label: "Thailand", description: "Asia/Bangkok · UTC+7" },
  { value: "Asia/Jakarta", label: "Indonesia · Western", description: "Asia/Jakarta · UTC+7" },
  { value: "Asia/Manila", label: "Philippines", description: "Asia/Manila · UTC+8" },
  { value: "Asia/Hong_Kong", label: "Hong Kong", description: "Asia/Hong_Kong · UTC+8" },
  { value: "Asia/Shanghai", label: "China", description: "Asia/Shanghai · UTC+8" },
  { value: "Asia/Taipei", label: "Taiwan", description: "Asia/Taipei · UTC+8" },
  { value: "Asia/Tokyo", label: "Japan (JST)", description: "Asia/Tokyo · UTC+9" },
  { value: "Asia/Seoul", label: "South Korea (KST)", description: "Asia/Seoul · UTC+9" },
  { value: "Australia/Sydney", label: "Australia · Sydney", description: "Australia/Sydney · AEST/AEDT" },
  { value: "Australia/Melbourne", label: "Australia · Melbourne", description: "Australia/Melbourne · AEST/AEDT" },
  { value: "Australia/Perth", label: "Australia · Perth", description: "Australia/Perth · AWST" },
  { value: "Pacific/Auckland", label: "New Zealand", description: "Pacific/Auckland · NZST/NZDT" },
  { value: "America/Sao_Paulo", label: "Brazil · São Paulo", description: "America/Sao_Paulo · UTC-3" },
  { value: "America/Mexico_City", label: "Mexico · Central", description: "America/Mexico_City · CST" },
  { value: "America/Argentina/Buenos_Aires", label: "Argentina", description: "America/Argentina/Buenos_Aires · UTC-3" },
  { value: "Africa/Johannesburg", label: "South Africa", description: "Africa/Johannesburg · UTC+2" },
  { value: "Africa/Cairo", label: "Egypt", description: "Africa/Cairo · EET" },
  { value: "Africa/Lagos", label: "Nigeria", description: "Africa/Lagos · WAT" },
  { value: "Africa/Nairobi", label: "Kenya", description: "Africa/Nairobi · EAT" },
  { value: "Asia/Jerusalem", label: "Israel", description: "Asia/Jerusalem · IST/IDT" },
  { value: "UTC", label: "UTC (Coordinated Universal Time)", description: "UTC · UTC+0" },
];

const SETTINGS_SECTIONS: Array<{
  group: string;
  items: Array<{
    id: SettingsTab;
    title: string;
    subtitle: string;
    icon: typeof Cpu;
  }>;
}> = [
  {
    group: "Services",
    items: [
      {
        id: "model",
        title: "Providers & Model",
        subtitle: "AI providers, default model, and reply style",
        icon: Cpu,
      },
      {
        id: "voice",
        title: "Voice Input",
        subtitle: "Dictation, cloud & offline speech",
        icon: Mic,
      },
      {
        id: "autonomy",
        title: "AI Autonomy",
        subtitle: "What the assistant can do without asking",
        icon: ShieldCheck,
      },
      {
        id: "automations",
        title: "Automations & Alerts",
        subtitle: "Scheduled briefings and task reminders",
        icon: BellRing,
      },
    ],
  },
  {
    group: "Brain & Context",
    items: [
      {
        id: "memories",
        title: "Brain",
        subtitle: "Saved notes and reusable guides",
        icon: BookMarked,
      },
      {
        id: "semantic",
        title: "Semantic Brain",
        subtitle: "Smarter meaning-based search on your phone",
        icon: Brain,
      },
      {
        id: "profile",
        title: "Profile",
        subtitle: "Your name, timezone, and personal context",
        icon: UserRound,
      },
    ],
  },
  {
    group: "Data & App",
    items: [
      {
        id: "app",
        title: "Appearance & App",
        subtitle: "Theme, local backup, and app tour",
        icon: HardDriveDownload,
      },
    ],
  },
];

const SECTION_TITLE: Record<SettingsTab, string> = {
  model: "Providers & Model",
  voice: "Voice Input",
  autonomy: "AI Autonomy",
  automations: "Automations & Alerts",
  memories: "Brain",
  semantic: "Semantic Brain",
  profile: "Profile",
  app: "Appearance & App",
};

function SettingsProfileTab({
  profile,
  editorProfileMd,
  timezoneOptions,
  error,
  onChangeProfile,
  onSubmit,
  onBuildWithAI,
}: {
  profile: Profile;
  editorProfileMd: string;
  timezoneOptions: TimezoneOption[];
  error: string;
  onChangeProfile: (next: Profile) => void;
  onSubmit: (e?: React.FormEvent) => Promise<void>;
  onBuildWithAI?: () => void;
}) {
  const [mode, setMode] = useState<"read" | "edit">("read");
  const classification = useMemo(
    () => classifyProfileMd(editorProfileMd),
    [editorProfileMd],
  );
  const charCount = editorProfileMd.length;
  const nearLimit = charCount >= PROFILE_MD_MAX_CHARS - 150;
  const initials = useMemo(() => {
    const parts = (profile.name || "").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "?";
    if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }, [profile.name]);

  return (
    <form
      key="profile"
      id="stProfileForm"
      role="tabpanel"
      className="st-form-stack st-tabpanel-enter"
      onSubmit={onSubmit}
    >
      <header className="st-profile-hero">
        <div className="st-profile-hero-main">
          <div className="st-profile-avatar" aria-hidden="true">
            {initials}
          </div>
          <div className="st-profile-identity">
            <label className="st-profile-name-wrap" htmlFor="stNameInput">
              <input
                id="stNameInput"
                className="st-profile-name-input"
                aria-label="Display name"
                placeholder="Your name"
                required
                size={Math.max(6, Math.min(26, (profile.name || "Your name").length + 1))}
                value={profile.name}
                maxLength={100}
                onChange={(e) => onChangeProfile({ ...profile, name: e.target.value })}
              />
              <Pencil size={13} className="st-profile-name-pencil" aria-hidden="true" />
            </label>
            <div className="st-profile-meta-row">
              <span className="st-profile-tz-wrap">
                <Globe size={13} className="st-profile-tz-icon" aria-hidden="true" />
                <SheetSelect
                  id="stTzSelect"
                  className="st-profile-tz-trigger"
                  title="Planning timezone"
                  aria-label="Planning timezone"
                  searchable={true}
                  searchPlaceholder="Search country or city…"
                  value={profile.timezone}
                  onChange={(tz) => onChangeProfile({ ...profile, timezone: tz })}
                  options={timezoneOptions}
                />
              </span>
              <span className="st-stat-dot" aria-hidden="true">·</span>
              <span
                className={`st-profile-status-inline is-${classification.state}`}
                aria-label={`Profile status: ${classification.pillLabel}`}
              >
                <span className="st-profile-pill-dot" aria-hidden="true" />
                <span>{classification.pillLabel}</span>
              </span>
            </div>
          </div>
        </div>
        {onBuildWithAI && (
          <button
            type="button"
            className="st-profile-ai-btn"
            onClick={onBuildWithAI}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Build with AI</span>
          </button>
        )}
      </header>

      <div className="st-mem-editor-card st-profile-md-section">
        <div className="st-profile-editor-head">
          <div className="st-profile-editor-meta">
            <label className="st-profile-editor-title" htmlFor="stProfileMdInput">
              Profile.md
            </label>
            {mode === "edit" && (
              <span
                className={`st-mem-char-count tabular ${nearLimit ? "st-profile-char-count is-near-limit" : ""}`}
              >
                {charCount.toLocaleString()} / {PROFILE_MD_MAX_CHARS.toLocaleString()}
              </span>
            )}
          </div>
          <div className="st-brain-mode-toggle" role="tablist" aria-label="Profile view mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "read"}
              className={`st-brain-mode-btn ${mode === "read" ? "is-active" : ""}`}
              onClick={() => setMode("read")}
            >
              <Eye size={13} aria-hidden="true" /> Read
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "edit"}
              className={`st-brain-mode-btn ${mode === "edit" ? "is-active" : ""}`}
              onClick={() => setMode("edit")}
            >
              <Pencil size={13} aria-hidden="true" /> Edit
            </button>
          </div>
        </div>

        {mode === "read" ? (
          <div className="st-profile-md-reader">
            {editorProfileMd.trim() ? (
              <AssistantMarkdown content={editorProfileMd} />
            ) : (
              <p className="st-mem-preview">
                No profile notes yet. Switch to Edit or tap Build with AI.
              </p>
            )}
          </div>
        ) : (
          <textarea
            id="stProfileMdInput"
            aria-label="Profile.md"
            className="st-mem-body-textarea"
            value={editorProfileMd}
            maxLength={PROFILE_MD_MAX_CHARS}
            onChange={(e) =>
              onChangeProfile({ ...profile, profile_md: e.target.value })
            }
            placeholder={PROFILE_MD_TEMPLATE}
          />
        )}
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
  initialMemoryId = null,
  onConsumeInitialMemory,
  onClose,
  onSaved,
  onChange,
  onAutonomyChange,
  onOpenTour,
  onBuildProfileWithAI,
}: {
  data: AppData;
  models?: AiModelOption[];
  selectedModel?: string;
  onSelectModel?: (modelId: string) => void;
  initialTab?: SettingsTab;
  initialMemoryId?: string | null;
  onConsumeInitialMemory?: () => void;
  onClose: () => void;
  onSaved: (m: string) => Promise<void>;
  onChange: () => Promise<void>;
  onAutonomyChange?: (policy: import("@/lib/types").AutonomyPolicy) => void;
  onOpenTour?: () => void;
  onBuildProfileWithAI?: () => void;
}) {
  const [draftProfile, setDraftProfile] = useState<Profile | null>(null);
  const profile = draftProfile ?? data.profile;
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [section, setSection] = useState<SettingsTab | null>(
    initialMemoryId ? "memories" : initialTab && initialTab !== "memories" ? initialTab : null,
  );
  const memoriesCount = data.memories?.length ?? 0;
  const [cachedAutomations, setCachedAutomations] = useState<AutomationItem[] | null>(() =>
    getCachedAutomations(),
  );
  const [cachedNotifSettings, setCachedNotifSettings] = useState<NotificationSettings | null>(() =>
    getCachedNotificationSettings(),
  );
  const [closing, setClosing] = useState(false);
  const [memoryEditorMode, setMemoryEditorMode] = useState<"none" | "new" | "edit">("none");
  const closeMemoryEditorRef = useRef<(() => boolean) | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    window.__daydeskCloseSettingsStep = () => {
      if (busy) return true;
      if (section === "memories" && closeMemoryEditorRef.current?.()) {
        setMemoryEditorMode("none");
        bodyRef.current?.scrollTo({ top: 0 });
        return true;
      }
      if (section !== null) {
        setSection(null);
        setMemoryEditorMode("none");
        setError("");
        bodyRef.current?.scrollTo({ top: 0 });
        return true;
      }
      return false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || busy) return;
      if (document.querySelectorAll('[role="dialog"]').length > 1) return;
      e.preventDefault();
      if (window.__daydeskCloseSettingsStep?.()) return;
      if (!closing) {
        setClosing(true);
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null;
          onClose();
        }, MOTION_DURATION.exit);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      delete window.__daydeskCloseSettingsStep;
    };
  }, [busy, closing, onClose, section]);

  function requestClose() {
    if (closing || busy) return;
    setClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      onClose();
    }, MOTION_DURATION.exit);
  }

  const baseProfileMd = data.profile.profile_md || PROFILE_MD_TEMPLATE;
  const editorProfileMd = draftProfile ? draftProfile.profile_md : baseProfileMd;

  const isProfileDirty = useMemo(() => {
    if (!draftProfile) return false;
    const base = data.profile;
    return (
      draftProfile.name !== base.name ||
      draftProfile.timezone !== base.timezone ||
      draftProfile.profile_md !== baseProfileMd
    );
  }, [draftProfile, data.profile, baseProfileMd]);

  const timezoneOptions = useMemo(() => {
    if (!profile.timezone || TIMEZONE_OPTIONS.some((tz) => tz.value === profile.timezone)) {
      return TIMEZONE_OPTIONS;
    }
    return [
      { value: profile.timezone, label: profile.timezone, description: "Current timezone" },
      ...TIMEZONE_OPTIONS,
    ];
  }, [profile.timezone]);

  async function saveProfile(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy("profile");
    setError("");
    try {
      await api("profile", "PATCH", {
        name: profile.name,
        timezone: profile.timezone,
        profile_md: editorProfileMd,
        onboarded: true,
      });
      setDraftProfile(null);
      await onSaved("Profile saved");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  function handleBack() {
    if (busy) return;
    if (section === "memories" && closeMemoryEditorRef.current?.()) {
      setMemoryEditorMode("none");
      bodyRef.current?.scrollTo({ top: 0 });
      return;
    }
    if (section !== null) {
      setSection(null);
      setMemoryEditorMode("none");
      setError("");
      bodyRef.current?.scrollTo({ top: 0 });
    } else {
      requestClose();
    }
  }

  return (
    <div
      className={`st-page-overlay ${closing ? "is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="stTitle"
    >
      <section className="st-page">
        <header className="st-page-header">
          <div className="st-page-header-inner">
            <button
              type="button"
              className="st-back-icon-btn"
              aria-label={
                section === "memories" && memoryEditorMode !== "none"
                  ? "Back to Memories"
                  : section
                    ? "Back to Settings"
                    : "Close Settings"
              }
              onClick={handleBack}
            >
              <ArrowLeft size={19} aria-hidden="true" />
            </button>
            <h2 id="stTitle" className="st-page-title">
              {section === "memories" && memoryEditorMode === "new"
                ? "New Brain page"
                : section === "memories" && memoryEditorMode === "edit"
                  ? "Brain page"
                  : section
                    ? SECTION_TITLE[section]
                    : "Settings"}
            </h2>
          </div>
        </header>

        <div className="st-page-body" ref={bodyRef}>
          <div className="st-page-inner">
            {section === null ? (
              <div className="st-cat-list st-tabpanel-enter">
                {SETTINGS_SECTIONS.map((group) => (
                  <div key={group.group} className="st-cat-group">
                    <h3 className="st-cat-group-label">{group.group}</h3>
                    <div className="st-cat-card">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className="st-cat-row"
                            onClick={() => {
                              setSection(item.id);
                              setError("");
                              bodyRef.current?.scrollTo({ top: 0 });
                            }}
                          >
                            <span className="st-cat-copy">
                              <span className="st-cat-heading">
                                <span className="st-cat-icon" aria-hidden="true">
                                  <Icon size={15} strokeWidth={2.1} />
                                </span>
                                <span className="st-cat-title">{item.title}</span>
                              </span>
                              <span className="st-cat-sub">{item.subtitle}</span>
                            </span>
                            {item.id === "memories" && memoriesCount > 0 && (
                              <span className="st-cat-badge tabular">{memoriesCount}</span>
                            )}
                            <ChevronRight size={16} className="st-cat-chevron" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="st-subpage st-tabpanel-enter" key={section}>
                {section === "memories" && (
                  <MemoryManager
                    memories={data.memories || []}
                    onChange={onChange}
                    closeEditorRef={closeMemoryEditorRef}
                    onEditingChange={setMemoryEditorMode}
                    initialMemoryId={initialMemoryId}
                    onConsumeInitialMemory={onConsumeInitialMemory}
                  />
                )}

                {section === "voice" && <SettingsVoiceTab />}

                {section === "semantic" && <SettingsSemanticBrainTab />}

                {section === "autonomy" && <SettingsAutonomyTab onPolicyChange={onAutonomyChange} />}

                {section === "automations" && (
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
                )}

                {section === "profile" && (
                  <SettingsProfileTab
                    profile={profile}
                    editorProfileMd={editorProfileMd}
                    timezoneOptions={timezoneOptions}
                    error={error}
                    onChangeProfile={setDraftProfile}
                    onSubmit={saveProfile}
                    onBuildWithAI={
                      onBuildProfileWithAI
                        ? () => {
                            onClose();
                            onBuildProfileWithAI();
                          }
                        : undefined
                    }
                  />
                )}

                {section === "model" && (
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

                {section === "app" && (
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
            )}
          </div>
        </div>

        {section === "profile" && (
          <footer className="st-footer st-page-footer">
            <div className="st-page-footer-inner">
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
            </div>
          </footer>
        )}
      </section>
    </div>
  );
}
