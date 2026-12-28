import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Mic,
  Sparkles,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import {
  cancelVoiceModelDownloadApi,
  deleteVoiceModelApi,
  disconnectGroqVoiceApi,
  downloadVoiceModelApi,
  getVoiceSettingsApi,
  hasNativeBridge,
  saveVoiceSettingsApi,
  selectVoiceModelApi,
  type VoiceSettingsStatus,
} from "@/lib/client";

const MODE_OPTIONS: Array<{
  value: "auto" | "online" | "offline";
  label: string;
  description: string;
}> = [
  {
    value: "auto",
    label: "Auto",
    description: "Uses fast cloud speech when online, and switches to your on-device model offline.",
  },
  {
    value: "online",
    label: "Online",
    description: "Uses cloud speech for the fastest, most accurate Hindi, Hinglish, and English dictation.",
  },
  {
    value: "offline",
    label: "Offline",
    description: "Transcribes privately on your phone — no internet or API key required.",
  },
];

function cleanModelName(name: string): string {
  return name.replace(/\s*\(int8\)\s*/gi, " ").replace(/\s+/g, " ").trim();
}

export function SettingsVoiceTab() {
  const native = hasNativeBridge();
  const [status, setStatus] = useState<VoiceSettingsStatus | null>(null);
  const [loading, setLoading] = useState(native);
  const [busy, setBusy] = useState("");
  const [groqInput, setGroqInput] = useState("");
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [confirmDeleteModelId, setConfirmDeleteModelId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!native) return;
    let active = true;
    getVoiceSettingsApi()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch((e) => {
        if (active) setError((e as Error).message || "Could not load voice settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [native]);

  useEffect(() => {
    if (!native || !status?.downloadingModelId) return;
    const id = setInterval(() => {
      getVoiceSettingsApi()
        .then((res) => setStatus(res))
        .catch(() => {});
    }, 1200);
    return () => clearInterval(id);
  }, [native, status?.downloadingModelId]);

  async function saveGroqKey(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = groqInput.trim();
    if (!trimmed) return;
    setBusy("groq");
    setError("");
    setNotice("");
    try {
      const next = await saveVoiceSettingsApi({ groqApiKey: trimmed });
      setStatus(next);
      setGroqInput("");
      setNotice("Speech key saved.");
    } catch (err) {
      setError((err as Error).message || "Could not save speech key.");
    } finally {
      setBusy("");
    }
  }

  async function disconnectGroq() {
    setBusy("groq");
    setError("");
    setNotice("");
    try {
      const next = await disconnectGroqVoiceApi();
      setStatus(next);
      setNotice("Speech key removed.");
    } catch (err) {
      setError((err as Error).message || "Could not remove speech key.");
    } finally {
      setBusy("");
    }
  }

  async function updatePatch(patch: {
    mode?: "auto" | "online" | "offline";
    aiCleanup?: boolean;
    vadEnabled?: boolean;
  }) {
    setBusy("patch");
    setError("");
    try {
      const next = await saveVoiceSettingsApi(patch);
      setStatus(next);
    } catch (err) {
      setError((err as Error).message || "Could not update voice setting.");
    } finally {
      setBusy("");
    }
  }

  async function handleDownload(modelId: string) {
    setBusy(`dl:${modelId}`);
    setError("");
    try {
      const next = await downloadVoiceModelApi(modelId);
      setStatus(next);
    } catch (err) {
      setError((err as Error).message || "Could not start offline model download.");
    } finally {
      setBusy("");
    }
  }

  async function handleCancelDownload() {
    setBusy("cancel");
    try {
      const next = await cancelVoiceModelDownloadApi();
      setStatus(next);
    } catch {
      // ignore
    } finally {
      setBusy("");
    }
  }

  async function handleSelect(modelId: string) {
    setBusy(`sel:${modelId}`);
    setError("");
    try {
      const next = await selectVoiceModelApi(modelId);
      setStatus(next);
    } catch (err) {
      setError((err as Error).message || "Could not select offline model.");
    } finally {
      setBusy("");
    }
  }

  async function handleDelete(modelId: string) {
    setBusy(`del:${modelId}`);
    setError("");
    try {
      const next = await deleteVoiceModelApi(modelId);
      setStatus(next);
      setConfirmDeleteModelId(null);
    } catch (err) {
      setError((err as Error).message || "Could not delete offline model.");
    } finally {
      setBusy("");
    }
  }

  if (!native) {
    return (
      <div role="tabpanel" className="st-pref-stack st-tabpanel-enter">
        <section className="st-pref-card">
          <div className="st-pref-head">
            <span className="st-pref-heading">
              <span className="st-pref-icon" aria-hidden="true">
                <Mic size={15} strokeWidth={2.1} />
              </span>
              <h3 className="st-pref-title">Voice Input</h3>
            </span>
            <p className="st-pref-sub">
              Voice dictation is available in the Daydesk Android app.
            </p>
          </div>
        </section>
      </div>
    );
  }

  const currentMode = status?.mode ?? "auto";
  const activeModeMeta = MODE_OPTIONS.find((opt) => opt.value === currentMode) ?? MODE_OPTIONS[0];
  const offlineModels = status?.offlineModels ?? [];
  const selectedOfflineModel = offlineModels.find((m) => m.selected && m.downloaded);
  const downloadedCount = offlineModels.filter((m) => m.downloaded).length;
  const isAnyDownloading = Boolean(status?.downloadingModelId);
  const showOfflineCatalog =
    modelsOpen || isAnyDownloading || (currentMode === "offline" && downloadedCount === 0);
  const showCloudSection = currentMode !== "offline";
  const showVadToggle = status?.vadSupported !== false;

  return (
    <div role="tabpanel" className="st-pref-stack st-tabpanel-enter">
      {/* 1. Primary intent: how voice should work */}
      <section className="st-pref-card">
        <div className="st-pref-head">
          <span className="st-pref-heading">
            <span className="st-pref-icon" aria-hidden="true">
              <Mic size={15} strokeWidth={2.1} />
            </span>
            <h3 className="st-pref-title">Dictation mode</h3>
          </span>
          <p className="st-pref-sub">{activeModeMeta.description}</p>
        </div>

        <div className="st-theme-grid" role="radiogroup" aria-label="Voice dictation mode">
          {MODE_OPTIONS.map((opt) => {
            const active = currentMode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                className={`st-theme-option ${active ? "is-active" : ""}`}
                disabled={loading || busy !== ""}
                onClick={() => void updatePatch({ mode: opt.value })}
              >
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <p role="alert" className="st-feedback error" style={{ padding: "8px 2px" }}>
          {error}
        </p>
      )}
      {status?.error && !error && (
        <p role="alert" className="st-feedback error" style={{ padding: "8px 2px" }}>
          {status.error}
        </p>
      )}
      {notice && (
        <p role="status" className="st-feedback" style={{ padding: "8px 2px" }}>
          {notice}
        </p>
      )}

      {/* 2. Cloud dictation key — surfaced only when online/auto is active */}
      {showCloudSection && (
        <section className="st-pref-card">
          <div className="st-pref-head">
            <span className="st-pref-heading">
              <span className="st-pref-icon" aria-hidden="true">
                <KeyRound size={15} strokeWidth={2.1} />
              </span>
              <h3 className="st-pref-title">Cloud dictation (Groq)</h3>
            </span>
            <p className="st-pref-sub">
              Fast online speech for Hindi, Hinglish, and English. Your key stays encrypted on this phone.
            </p>
          </div>

          {status?.groqConfigured ? (
            <div className="st-inline-status-row">
              <span className="st-status-pill connected">
                <Check size={12} strokeWidth={2.6} aria-hidden="true" />
                Connected
              </span>
              <button
                type="button"
                className="st-btn st-btn-sm st-btn-secondary"
                disabled={busy !== ""}
                onClick={() => void disconnectGroq()}
              >
                Remove key
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void saveGroqKey(e)} className="st-inline-key-form" style={{ marginTop: 0 }}>
              <div className="st-input-toggle-wrap" style={{ flex: 1, minWidth: 0 }}>
                <input
                  type={showGroqKey ? "text" : "password"}
                  className="st-input st-input-mono"
                  placeholder="Paste Groq API key (gsk_…)"
                  value={groqInput}
                  onChange={(e) => setGroqInput(e.target.value)}
                  aria-label="Groq API key"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="st-eye-btn"
                  aria-label={showGroqKey ? "Hide Groq API key" : "Show Groq API key"}
                  onClick={() => setShowGroqKey((v) => !v)}
                >
                  {showGroqKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <button
                type="submit"
                className="st-btn st-btn-sm st-btn-primary"
                disabled={busy !== "" || !groqInput.trim()}
              >
                {busy === "groq" ? "Saving…" : "Save"}
              </button>
            </form>
          )}
        </section>
      )}

      {/* 3. Working enhancement toggles only (hide unsupported Silero VAD) */}
      {(showCloudSection || showVadToggle) && (
        <section className="st-pref-card" style={{ gap: 0, paddingBlock: 6 }}>
          {showCloudSection && (
            <label className="st-autonomy-row">
              <span className="st-autonomy-copy">
                <span className="st-cat-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Sparkles size={14} aria-hidden="true" />
                  <span>Polish dictated text</span>
                </span>
                <span className="st-cat-sub">
                  Removes filler words (&ldquo;umm&rdquo;, &ldquo;matlab&rdquo;) and fixes punctuation automatically.
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="st-switch"
                checked={status?.aiCleanup ?? true}
                disabled={loading || busy !== ""}
                aria-label="Polish dictated text"
                onChange={() => void updatePatch({ aiCleanup: !(status?.aiCleanup ?? true) })}
              />
            </label>
          )}

          {showVadToggle && (
            <label className="st-autonomy-row">
              <span className="st-autonomy-copy">
                <span className="st-cat-title">Trim long pauses</span>
                <span className="st-cat-sub">
                  Automatically trims dead silence before transcribing.
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="st-switch"
                checked={status?.vadEnabled ?? true}
                disabled={loading || busy !== ""}
                aria-label="Trim long pauses"
                onChange={() => void updatePatch({ vadEnabled: !(status?.vadEnabled ?? true) })}
              />
            </label>
          )}
        </section>
      )}

      {/* 4. Offline models — progressive disclosure */}
      {currentMode !== "online" && (
        <section className="st-pref-card">
          <button
            type="button"
            className="st-disclosure-trigger"
            aria-expanded={showOfflineCatalog}
            onClick={() => setModelsOpen((v) => !v)}
          >
            <div className="st-pref-head">
              <span className="st-pref-heading">
                <span className="st-pref-icon" aria-hidden="true">
                  <WifiOff size={15} strokeWidth={2.1} />
                </span>
                <h3 className="st-pref-title">Offline speech</h3>
              </span>
              <p className="st-pref-sub">
                {selectedOfflineModel
                  ? `Active: ${cleanModelName(selectedOfflineModel.name)}`
                  : downloadedCount > 0
                    ? `${downloadedCount} downloaded · tap to choose`
                    : "Download a model to dictate without internet"}
              </p>
            </div>
            <ChevronDown
              size={16}
              className={`st-accordion-chevron ${showOfflineCatalog ? "is-open" : ""}`}
              aria-hidden="true"
            />
          </button>

          {showOfflineCatalog && (
            <div className="st-disclosure-body" aria-busy={loading}>
              {loading && !offlineModels.length ? (
                <div className="st-skeleton-list" role="status" aria-label="Loading voice models">
                  {[0, 1].map((i) => (
                    <div key={i} className="st-skeleton-row" />
                  ))}
                </div>
              ) : (
                offlineModels.map((model) => {
                  const isDownloading = status?.downloadingModelId === model.id;
                  const pct = Math.max(0, Math.min(100, status?.downloadPercent ?? 0));
                  const isConfirmingDelete = confirmDeleteModelId === model.id;
                  return (
                    <div key={model.id} className="st-voice-model-item">
                      <div className="st-voice-model-row">
                        <span className="st-autonomy-copy" style={{ flex: 1 }}>
                          <span className="st-cat-title">{cleanModelName(model.name)}</span>
                          <span className="st-cat-sub tabular">
                            {model.badge}
                            <span className="st-stat-dot" aria-hidden="true">·</span>
                            {model.sizeLabel}
                            <span className="st-stat-dot" aria-hidden="true">·</span>
                            {model.languages}
                          </span>
                          {isDownloading && (
                            <div className="st-dl-progress">
                              <span className="st-cat-sub tabular" style={{ fontWeight: 500 }}>
                                {status?.downloadPhase === "extracting"
                                  ? "Preparing model…"
                                  : `Downloading… ${pct}%`}
                              </span>
                              <div
                                className="st-progress-track"
                                role="progressbar"
                                aria-label={`Downloading ${model.name}`}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={pct}
                              >
                                <div className="st-progress-fill" style={{ width: `${pct}%` }} />
                              </div>
                            </div>
                          )}
                        </span>

                        <div className="st-voice-model-actions">
                          {isDownloading ? (
                            <button
                              type="button"
                              className="st-btn st-btn-sm st-btn-secondary"
                              onClick={() => void handleCancelDownload()}
                              aria-label="Cancel download"
                            >
                              <X size={14} aria-hidden="true" />
                              <span>Cancel</span>
                            </button>
                          ) : model.downloaded ? (
                            <>
                              <button
                                type="button"
                                className={`st-btn st-btn-sm ${model.selected ? "st-btn-primary" : "st-btn-secondary"}`}
                                disabled={busy !== "" || model.selected}
                                onClick={() => void handleSelect(model.id)}
                              >
                                {model.selected ? "Active" : "Use"}
                              </button>
                              <button
                                type="button"
                                className="st-btn st-btn-sm st-btn-secondary"
                                disabled={busy !== ""}
                                aria-label={`Delete ${model.name}`}
                                onClick={() =>
                                  setConfirmDeleteModelId(isConfirmingDelete ? null : model.id)
                                }
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="st-btn st-btn-sm st-btn-secondary"
                              disabled={busy !== "" || isAnyDownloading}
                              onClick={() => void handleDownload(model.id)}
                            >
                              <Download size={14} aria-hidden="true" />
                              <span>Download</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {isConfirmingDelete && (
                        <div className="st-confirm-bar">
                          <span>Delete {cleanModelName(model.name)} ({model.sizeLabel})?</span>
                          <div className="st-confirm-actions">
                            <button
                              type="button"
                              className="st-btn st-btn-sm st-btn-secondary"
                              disabled={busy !== ""}
                              onClick={() => setConfirmDeleteModelId(null)}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="st-btn st-btn-sm st-btn-danger"
                              disabled={busy !== ""}
                              onClick={() => void handleDelete(model.id)}
                            >
                              {busy === `del:${model.id}` ? "Deleting…" : "Delete"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
