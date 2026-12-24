"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Compass,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  HardDriveDownload,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { api, type AiModelOption } from "@/lib/client";
import { exportWorkspaceBackup, readBackupZip } from "@/lib/backup";
import { replaceTaskTrackerLinks } from "@/lib/task-tracker-links";
import { MOTION_DURATION } from "@/lib/motion";
import { useSheetDrag } from "@/lib/use-sheet-drag";
import type { AppData, Memory, Profile } from "@/lib/types";
import { MemoryManager } from "./memory-manager";
import { SheetSelect } from "@/components/ui/native-pickers";
import {
  getCachedAutomations,
  getCachedNotificationSettings,
  setCachedAutomations as writeCachedAutomations,
  setCachedNotificationSettings as writeCachedNotifSettings,
  type AutomationItem,
  type NotificationSettings,
} from "@/lib/automations-cache";

import { AutomationsSettings } from "./automations-settings";

type SettingsTab = "memories" | "automations" | "profile" | "model" | "app";
const OPENAI_BASE_URL_PLACEHOLDER = "https://api.example.com/v1";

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
  const [draftBaseUrl, setDraftBaseUrl] = useState<string | null>(null);
  const baseUrl = draftBaseUrl ?? data.aiBaseUrl ?? "";
  const [geminiKey, setGeminiKey] = useState("");
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [confirmGeminiDisconnect, setConfirmGeminiDisconnect] = useState(false);
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [geminiConnectedOverride, setGeminiConnectedOverride] = useState<{
    forDataValue: boolean;
    value: boolean;
  } | null>(null);
  const [connectedOverride, setConnectedOverride] = useState<{
    forDataValue: boolean;
    value: boolean;
  } | null>(null);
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
  const [cachedAutomations, setCachedAutomations] = useState<AutomationItem[] | null>(
    () => getCachedAutomations(),
  );
  const [cachedNotifSettings, setCachedNotifSettings] = useState<NotificationSettings | null>(
    () => getCachedNotificationSettings(),
  );
  const [closing, setClosing] = useState(false);
  const [confirmImport, setConfirmImport] = useState<File | "native" | null>(null);
  const [guideOpen, setGuideOpen] = useState<{ gemini: boolean; openai: boolean }>({
    gemini: false,
    openai: false,
  });
  const [expandedModelCard, setExpandedModelCard] = useState<
    Record<"gemini" | "openai" | "advanced", boolean>
  >(() => {
    const initialGemini = data.geminiConfigured ?? false;
    const initialOpenAi = data.openAiConfigured ?? data.aiConfigured;
    const activeProvider = initialOpenAi && !initialGemini ? "openai" : "gemini";
    return {
      gemini: activeProvider === "gemini",
      openai: activeProvider === "openai",
      advanced: false,
    };
  });
  function toggleModelCard(id: "gemini" | "openai" | "advanced") {
    setExpandedModelCard((prev) => ({ ...prev, [id]: !prev[id] }));
  }
  const importInputRef = useRef<HTMLInputElement | null>(null);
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

  const dataGeminiConnected = data.geminiConfigured ?? false;
  const dataOpenAiConnected = data.openAiConfigured ?? data.aiConfigured;
  const geminiConnected =
    geminiConnectedOverride && geminiConnectedOverride.forDataValue === dataGeminiConnected
      ? geminiConnectedOverride.value
      : dataGeminiConnected;
  const connected =
    connectedOverride && connectedOverride.forDataValue === dataOpenAiConnected
      ? connectedOverride.value
      : dataOpenAiConnected;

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

  async function connectGemini() {
    setBusy("gemini");
    setError("");
    try {
      await api("settings/gemini", "PUT", { key: geminiKey.trim() });
      setGeminiKey("");
      setShowGeminiKey(false);
      setGeminiConnectedOverride({ forDataValue: dataGeminiConnected, value: true });
      await onSaved("Gemini connected");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function disconnectGemini() {
    setBusy("gemini");
    setError("");
    try {
      await api("settings/gemini", "DELETE");
      setConfirmGeminiDisconnect(false);
      setGeminiConnectedOverride({ forDataValue: dataGeminiConnected, value: false });
      await onSaved("Gemini disconnected");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function connect() {
    setBusy("key");
    setError("");
    try {
      await api("settings/ai", "PUT", {
        baseUrl: baseUrl.trim(),
        key: key.trim(),
      });
      setKey("");
      setDraftBaseUrl(null);
      setShowKey(false);
      setConnectedOverride({ forDataValue: dataOpenAiConnected, value: true });
      await onSaved("OpenAI-compatible connected");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function disconnect() {
    setBusy("key");
    setError("");
    try {
      await api("settings/ai", "DELETE");
      setConfirmDisconnect(false);
      setDraftBaseUrl(null);
      setConnectedOverride({ forDataValue: dataOpenAiConnected, value: false });
      await onSaved("OpenAI-compatible disconnected");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function exportBackup() {
    setBusy("backup");
    setError("");
    try {
      const result = await exportWorkspaceBackup(data, (id) =>
        api<Memory>(`memories/${id}`, "GET"),
      );
      // On native Android, SAF opens immediately and MainActivity displays the "Backup saved" toast on completion.
      if (result.mode !== "native") {
        await onSaved(`Backup saved (${result.filename})`);
      }
    } catch (err) {
      setError((err as Error).message || "Could not export backup.");
    } finally {
      setBusy("");
    }
  }

  function triggerImportPicker() {
    setError("");
    if (typeof window !== "undefined" && window.AndroidBridge?.importBackupFile) {
      setConfirmImport("native");
      return;
    }
    importInputRef.current?.click();
  }

  async function runImport(file: File) {
    setBusy("import");
    setError("");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const payload = await readBackupZip(bytes);
      await api("backup/import", "POST", payload);
      if (
        payload.taskTrackerLinks &&
        typeof payload.taskTrackerLinks === "object" &&
        !Array.isArray(payload.taskTrackerLinks)
      ) {
        replaceTaskTrackerLinks(
          payload.taskTrackerLinks as Record<string, unknown>,
        );
      }
      setConfirmImport(null);
      await onSaved("Backup restored");
    } catch (err) {
      setError((err as Error).message || "Could not import backup.");
    } finally {
      setBusy("");
      if (importInputRef.current) importInputRef.current.value = "";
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
            <button
              ref={(el) => {
                tabBtnRefs.current.memories = el;
              }}
              type="button"
              role="tab"
              aria-selected={tab === "memories"}
              className="st-tab"
              onClick={() => {
                setTab("memories");
                setError("");
              }}
            >
              <span>Memories</span>
              {(data.memories?.length ?? 0) > 0 && (
                <span className="st-tab-count">{data.memories?.length}</span>
              )}
            </button>
            <button
              ref={(el) => {
                tabBtnRefs.current.automations = el;
              }}
              type="button"
              role="tab"
              aria-selected={tab === "automations"}
              className="st-tab"
              onClick={() => {
                setTab("automations");
                setError("");
              }}
            >
              <span>Automations</span>
            </button>
            <button
              ref={(el) => {
                tabBtnRefs.current.profile = el;
              }}
              type="button"
              role="tab"
              aria-selected={tab === "profile"}
              className="st-tab"
              onClick={() => {
                setTab("profile");
                setError("");
              }}
            >
              <span>Profile</span>
            </button>
            <button
              ref={(el) => {
                tabBtnRefs.current.model = el;
              }}
              type="button"
              role="tab"
              aria-selected={tab === "model"}
              className="st-tab"
              onClick={() => {
                setTab("model");
                setError("");
              }}
            >
              <span>Model</span>
            </button>
            <button
              ref={(el) => {
                tabBtnRefs.current.app = el;
              }}
              type="button"
              role="tab"
              aria-selected={tab === "app"}
              className="st-tab"
              onClick={() => {
                setTab("app");
                setError("");
              }}
            >
              <span>App</span>
            </button>
          </nav>
        </header>

        <div className="st-body" ref={bodyRef}>
          {tab === "memories" && (
            <div role="tabpanel" key="memories" className="st-tabpanel-enter">
              <MemoryManager
                memories={data.memories || []}
                onChange={onChange}
              />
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
            <form
              key="profile"
              id="stProfileForm"
              role="tabpanel"
              className="st-form-stack st-tabpanel-enter"
              onSubmit={saveProfile}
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
                  onChange={(e) =>
                    setDraftProfile({ ...profile, name: e.target.value })
                  }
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
                  onChange={(e) =>
                    setDraftProfile({ ...profile, role: e.target.value })
                  }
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
                  onChange={(e) =>
                    setDraftProfile({ ...profile, context: e.target.value })
                  }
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
                  onChange={(e) =>
                    setDraftProfile({ ...profile, goals: e.target.value })
                  }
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
                  onChange={(e) =>
                    setDraftProfile({ ...profile, timezone: e.target.value })
                  }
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
          )}

          {tab === "model" && (
            <div role="tabpanel" key="model" className="st-pref-stack st-tabpanel-enter">
              <div className="st-gemini-card">
                <button
                  type="button"
                  className="st-accordion-head"
                  aria-expanded={expandedModelCard.gemini}
                  onClick={() => toggleModelCard("gemini")}
                >
                  <div className="st-gemini-identity">
                    <span className="st-gemini-icon" aria-hidden="true">
                      <Sparkles size={18} />
                    </span>
                    <div>
                      <h3 className="st-gemini-title">Gemini</h3>
                      <p className="st-gemini-sub">
                        Google Gemini &amp; Gemma models
                      </p>
                    </div>
                  </div>
                  <div className="st-accordion-right">
                    <span
                      className={`st-status-pill ${geminiConnected ? "connected" : "disconnected"}`}
                    >
                      {geminiConnected && <Check size={12} strokeWidth={2.6} />}
                      {geminiConnected ? "Configured" : "Off"}
                    </span>
                    <ChevronDown
                      size={16}
                      className={`st-accordion-chevron ${expandedModelCard.gemini ? "is-open" : ""}`}
                      aria-hidden="true"
                    />
                  </div>
                </button>

                {expandedModelCard.gemini && (
                  <>
                <p className="st-gemini-privacy">
                  Your key is encrypted locally and safe.
                </p>

                <div className="st-field">
                  <label className="st-label" htmlFor="stGeminiKey">
                    Gemini API key
                  </label>
                  <div className="st-input-toggle-wrap">
                    <input
                      id="stGeminiKey"
                      className="st-input st-input-mono"
                      type={showGeminiKey ? "text" : "password"}
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      placeholder={
                        geminiConnected
                          ? "Enter a new key to replace it"
                          : "Paste your Gemini API key"
                      }
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="st-eye-btn"
                      aria-label={showGeminiKey ? "Hide Gemini API key" : "Show Gemini API key"}
                      onClick={() => setShowGeminiKey((v) => !v)}
                    >
                      {showGeminiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div className="st-gemini-actions" style={{ justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="st-btn st-btn-primary"
                    disabled={!geminiKey.trim() || !!busy || !data.keyStorageReady}
                    onClick={connectGemini}
                  >
                    {busy === "gemini"
                      ? "Saving…"
                      : geminiConnected
                        ? "Replace key"
                        : "Connect"}
                  </button>
                </div>

                <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--muted)]/60">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium text-[var(--foreground)]"
                    aria-expanded={guideOpen.gemini}
                    onClick={() =>
                      setGuideOpen((prev) => ({ ...prev, gemini: !prev.gemini }))
                    }
                  >
                    <span>How to get a free Gemini API key</span>
                    <ChevronDown
                      size={14}
                      className={`shrink-0 text-[var(--muted-foreground)] transition-transform ${guideOpen.gemini ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                  {guideOpen.gemini && (
                    <div className="border-t border-[var(--border)] px-3 py-2.5 text-[12px] text-[var(--muted-foreground)]">
                      <ol className="list-decimal space-y-1 pl-4">
                        <li>Sign in with Google</li>
                        <li>Click &ldquo;Create API key&rdquo;</li>
                        <li>Copy &amp; paste above</li>
                      </ol>
                      <div className="mt-2.5 flex flex-wrap gap-3">
                        <a
                          href="https://aistudio.google.com/apikey"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-[var(--accent-foreground)] hover:underline"
                        >
                          Get API Key
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                        <a
                          href="https://aistudio.google.com/docs/api-key"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-[var(--accent-foreground)] hover:underline"
                        >
                          Official Docs
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>

                {geminiConnected && (
                  <div className="st-disconnect-row">
                    {!confirmGeminiDisconnect ? (
                      <>
                        <span className="st-key-mask">Key stored on device</span>
                        <button
                          type="button"
                          className="st-btn st-btn-sm st-btn-danger-ghost"
                          disabled={!!busy}
                          onClick={() => setConfirmGeminiDisconnect(true)}
                        >
                          Disconnect
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="st-key-mask">Disconnect Gemini?</span>
                        <div className="st-confirm-actions">
                          <button
                            type="button"
                            className="st-btn st-btn-sm st-btn-secondary"
                            disabled={!!busy}
                            onClick={() => setConfirmGeminiDisconnect(false)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="st-btn st-btn-sm st-btn-danger"
                            disabled={!!busy}
                            onClick={disconnectGemini}
                          >
                            Confirm
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                  </>
                )}
              </div>

              <div className="st-gemini-card">
                <button
                  type="button"
                  className="st-accordion-head"
                  aria-expanded={expandedModelCard.openai}
                  onClick={() => toggleModelCard("openai")}
                >
                  <div className="st-gemini-identity">
                    <span className="st-gemini-icon" aria-hidden="true">
                      <Sparkles size={18} />
                    </span>
                    <div>
                      <h3 className="st-gemini-title">OpenAI-compatible</h3>
                      <p className="st-gemini-sub">
                        OpenRouter, Groq, or any custom /v1 URL
                      </p>
                    </div>
                  </div>
                  <div className="st-accordion-right">
                    <span
                      className={`st-status-pill ${connected ? "connected" : "disconnected"}`}
                    >
                      {connected && <Check size={12} strokeWidth={2.6} />}
                      {connected ? "Configured" : "Off"}
                    </span>
                    <ChevronDown
                      size={16}
                      className={`st-accordion-chevron ${expandedModelCard.openai ? "is-open" : ""}`}
                      aria-hidden="true"
                    />
                  </div>
                </button>

                {expandedModelCard.openai && (
                  <>
                <p className="st-gemini-privacy">
                  Your key is encrypted locally and safe.
                </p>

                <div className="st-field">
                  <label className="st-label" htmlFor="stAiBaseUrl">
                    Base URL
                  </label>
                  <input
                    id="stAiBaseUrl"
                    className="st-input st-input-mono"
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setDraftBaseUrl(e.target.value)}
                    placeholder={OPENAI_BASE_URL_PLACEHOLDER}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>

                <div className="st-field">
                  <label className="st-label" htmlFor="stAiKey">
                    API key
                  </label>
                  <div className="st-input-toggle-wrap">
                    <input
                      id="stAiKey"
                      className="st-input st-input-mono"
                      type={showKey ? "text" : "password"}
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      placeholder={
                        connected
                          ? "Leave blank to keep saved key"
                          : "Paste your API key"
                      }
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="st-eye-btn"
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      onClick={() => setShowKey((v) => !v)}
                    >
                      {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div className="st-gemini-actions" style={{ justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="st-btn st-btn-primary"
                    disabled={
                      !baseUrl.trim() ||
                      (!key.trim() && !connected) ||
                      !!busy ||
                      !data.keyStorageReady
                    }
                    onClick={connect}
                  >
                    {busy === "key"
                      ? "Saving…"
                      : connected
                        ? "Save & test"
                        : "Connect"}
                  </button>
                </div>

                <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--muted)]/60">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium text-[var(--foreground)]"
                    aria-expanded={guideOpen.openai}
                    onClick={() =>
                      setGuideOpen((prev) => ({ ...prev, openai: !prev.openai }))
                    }
                  >
                    <span>How to connect an OpenAI-compatible API</span>
                    <ChevronDown
                      size={14}
                      className={`shrink-0 text-[var(--muted-foreground)] transition-transform ${guideOpen.openai ? "rotate-180" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                  {guideOpen.openai && (
                    <div className="border-t border-[var(--border)] px-3 py-2.5 text-[12px] text-[var(--muted-foreground)]">
                      <ol className="list-decimal space-y-1 pl-4">
                        <li>
                          Enter your provider&apos;s base URL ending in <code>/v1</code>
                        </li>
                        <li>Paste your API key from your provider&apos;s dashboard</li>
                        <li>
                          Tap Connect &mdash; Daydesk loads available models automatically from <code>/models</code>
                        </li>
                      </ol>
                    </div>
                  )}
                </div>

                {connected && (
                  <div className="st-disconnect-row">
                    {!confirmDisconnect ? (
                      <>
                        <span className="st-key-mask">Key stored on device</span>
                        <button
                          type="button"
                          className="st-btn st-btn-sm st-btn-danger-ghost"
                          disabled={!!busy}
                          onClick={() => setConfirmDisconnect(true)}
                        >
                          Disconnect
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="st-key-mask">Disconnect endpoint?</span>
                        <div className="st-confirm-actions">
                          <button
                            type="button"
                            className="st-btn st-btn-sm st-btn-secondary"
                            disabled={!!busy}
                            onClick={() => setConfirmDisconnect(false)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="st-btn st-btn-sm st-btn-danger"
                            disabled={!!busy}
                            onClick={disconnect}
                          >
                            Confirm
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                  </>
                )}
              </div>

              <div className="st-gemini-card">
                <button
                  type="button"
                  className="st-accordion-head"
                  aria-expanded={expandedModelCard.advanced}
                  onClick={() => toggleModelCard("advanced")}
                >
                  <div className="st-gemini-identity">
                    <span className="st-gemini-icon" aria-hidden="true">
                      <Sparkles size={18} />
                    </span>
                    <div>
                      <h3 className="st-gemini-title">Advanced · AI Model</h3>
                      <p className="st-gemini-sub">
                        Auto (Recommended) or pick a specific model
                      </p>
                    </div>
                  </div>
                  <div className="st-accordion-right">
                    <span
                      className={`st-status-pill ${selectedModel !== "auto" ? "connected" : "disconnected"}`}
                    >
                      {selectedModel !== "auto" ? "Configured" : "Off"}
                    </span>
                    <ChevronDown
                      size={16}
                      className={`st-accordion-chevron ${expandedModelCard.advanced ? "is-open" : ""}`}
                      aria-hidden="true"
                    />
                  </div>
                </button>
                {expandedModelCard.advanced && (
                <div className="st-field">
                  <label className="st-label" htmlFor="stAiModelSelect">
                    AI Model
                  </label>
                  <SheetSelect
                    id="stAiModelSelect"
                    className="st-select"
                    title="AI Model"
                    aria-label="AI Model"
                    searchable={true}
                    searchPlaceholder="Search models…"
                    value={selectedModel}
                    onChange={(val) => onSelectModel?.(val)}
                    options={[
                      {
                        value: "auto",
                        label: "Auto (Recommended)",
                        description: "Best available model + fallback",
                      },
                      ...(selectedModel !== "auto" &&
                      !models.some((m) => m.id === selectedModel)
                        ? [{ value: selectedModel, label: selectedModel }]
                        : []),
                      ...models.map((m) => ({
                        value: m.id,
                        label: `${m.name} (${m.supportsImages ? "Vision" : "Text"})`,
                        description: m.id,
                      })),
                    ]}
                  />
                </div>
                )}
              </div>

              {!data.keyStorageReady && (
                <p className="st-feedback error">
                  Secure key storage is being set up. Try again shortly.
                </p>
              )}

              {error && (
                <p role="alert" className="st-feedback error">
                  {error}
                </p>
              )}

              <div className="st-info-box">
                Gentle reminders appear while this app is open. Your dated tasks
                stay in Today and Upcoming when you return.
              </div>

              <p className="st-version-footer">
                {typeof window !== "undefined" && window.AndroidBridge
                  ? "Daydesk for Android · Offline Ready"
                  : "Daydesk · Local Preview"}
              </p>
            </div>
          )}

          {tab === "app" && (
            <div role="tabpanel" key="app" className="st-pref-stack st-tabpanel-enter">
              <div className="st-pref-card">
                <div className="st-pref-head">
                  <span className="st-pref-icon" aria-hidden="true">
                    <HardDriveDownload size={17} />
                  </span>
                  <div>
                    <h3 className="st-pref-title">Safe copy of your data</h3>
                    <p className="st-pref-sub">
                      Android cloud backup is off for privacy. Save a local .zip
                      copy anytime.
                    </p>
                  </div>
                </div>
                <div className="st-backup-stats tabular">
                  {(() => {
                    const totalTasks =
                      data.tasks.length +
                      (data.windowMeta?.archivedTaskCount ?? 0);
                    const totalEntries =
                      data.windowMeta?.totalMetricEntryCount ??
                      data.metricEntries.length;
                    const totalJournal =
                      data.windowMeta?.totalJournalCount ??
                      data.journal.length;
                    return (
                      <>
                        <span className="st-backup-pill">
                          {totalTasks} {totalTasks === 1 ? "task" : "tasks"}
                        </span>
                        <span className="st-backup-pill">
                          {data.metrics.length}{" "}
                          {data.metrics.length === 1 ? "tracker" : "trackers"}
                        </span>
                        <span className="st-backup-pill">
                          {totalEntries}{" "}
                          {totalEntries === 1 ? "entry" : "entries"}
                        </span>
                        <span className="st-backup-pill">
                          {totalJournal} journal
                        </span>
                        <span className="st-backup-pill">
                          {data.memories.length}{" "}
                          {data.memories.length === 1 ? "memory" : "memories"}
                        </span>
                      </>
                    );
                  })()}
                </div>
                <input
                  ref={importInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="sr-only"
                  aria-label="Choose backup zip file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      setError("");
                      setConfirmImport(file);
                    }
                  }}
                />
                {confirmImport ? (
                  <div className="st-backup-confirm">
                    <p className="st-backup-confirm-text">
                      {confirmImport === "native" ? (
                        <>Restoring a backup replaces all current Daydesk data. Continue?</>
                      ) : (
                        <>
                          Restoring replaces all current Daydesk data with{" "}
                          <strong>{confirmImport.name}</strong>. Continue?
                        </>
                      )}
                    </p>
                    <div className="st-backup-actions">
                      <button
                        type="button"
                        className="st-btn st-btn-secondary st-backup-btn"
                        disabled={!!busy}
                        onClick={() => {
                          setConfirmImport(null);
                          if (importInputRef.current) importInputRef.current.value = "";
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="st-btn st-btn-danger st-backup-btn"
                        disabled={!!busy}
                        onClick={() => {
                          if (confirmImport === "native") {
                            setConfirmImport(null);
                            window.AndroidBridge?.importBackupFile?.();
                            return;
                          }
                          void runImport(confirmImport);
                        }}
                      >
                        {busy === "import" ? "Restoring…" : "Restore backup"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="st-backup-actions">
                    <button
                      type="button"
                      className="st-btn st-btn-primary st-backup-btn"
                      disabled={!!busy}
                      onClick={() => void exportBackup()}
                    >
                      <Upload size={15} aria-hidden="true" />
                      <span>
                        {busy === "backup" ? "Saving…" : "Export (.zip)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="st-btn st-btn-secondary st-backup-btn"
                      disabled={!!busy}
                      onClick={triggerImportPicker}
                    >
                      <Download size={15} aria-hidden="true" />
                      <span>Import (.zip)</span>
                    </button>
                  </div>
                )}
                <p className="st-backup-note">
                  {typeof window !== "undefined" && window.AndroidBridge?.exportBackupFile
                    ? "Saves your Daydesk database, manifest.json, and all Markdown memories. API key stays locked in Android Keystore."
                    : "Downloads workspace.json, manifest.json, and all Markdown memories in a single .zip file. Never includes your API key."}
                </p>
              </div>

              {onOpenTour && (
                <div className="st-pref-card">
                  <div className="st-pref-head">
                    <span className="st-pref-icon" aria-hidden="true">
                      <Compass size={17} />
                    </span>
                    <div>
                      <h3 className="st-pref-title">Interactive App Tour</h3>
                      <p className="st-pref-sub">
                        Take a quick 5-card walkthrough of tasks, journal, trackers, AI, and widgets.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="st-btn st-btn-secondary w-full"
                    onClick={() => {
                      onClose();
                      onOpenTour();
                    }}
                  >
                    <Compass size={15} aria-hidden="true" />
                    <span>Launch Interactive App Tour</span>
                  </button>
                </div>
              )}

              {error && (
                <p role="alert" className="st-feedback error">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>

        {tab === "profile" && (
          <footer className="st-footer">
            <span
              className={`st-save-status ${!isProfileDirty ? "saved" : ""}`}
            >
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
