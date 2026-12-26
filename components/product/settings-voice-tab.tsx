import { useEffect, useState } from "react";
import {
  Check,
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
    label: "Auto (Groq online + offline fallback)",
    description: "Uses fast Groq Whisper when online and switches to your offline model when offline.",
  },
  {
    value: "online",
    label: "Online only (Groq Whisper)",
    description: "Always uses Groq whisper-large-v3-turbo for highest speed and accuracy.",
  },
  {
    value: "offline",
    label: "Offline only (On-device)",
    description: "Runs 100% locally via sherpa-onnx. No internet or API key required.",
  },
];

export function SettingsVoiceTab() {
  const native = hasNativeBridge();
  const [status, setStatus] = useState<VoiceSettingsStatus | null>(null);
  const [loading, setLoading] = useState(native);
  const [busy, setBusy] = useState("");
  const [groqInput, setGroqInput] = useState("");
  const [showGroqKey, setShowGroqKey] = useState(false);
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
      setNotice("Groq API key saved securely.");
    } catch (err) {
      setError((err as Error).message || "Could not save Groq API key.");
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
      setNotice("Groq API key removed.");
    } catch (err) {
      setError((err as Error).message || "Could not remove Groq API key.");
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
        <div className="st-gemini-card">
          <div className="st-gemini-identity">
            <span className="st-gemini-icon" aria-hidden="true">
              <Mic size={17} />
            </span>
            <div>
              <h3 className="st-gemini-title">Voice Input (Android)</h3>
              <p className="st-gemini-sub">
                Groq Whisper + offline sherpa-onnx voice dictation is available in the Daydesk Android app.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div role="tabpanel" className="st-pref-stack st-tabpanel-enter">
      {/* 1. Groq Whisper Online API Card */}
      <div className="st-gemini-card">
        <div className="st-gemini-identity">
          <span className="st-gemini-icon" aria-hidden="true">
            <KeyRound size={17} />
          </span>
          <div>
            <h3 className="st-gemini-title">Groq Whisper (Online Dictation)</h3>
            <p className="st-gemini-sub">
              Ultra-fast whisper-large-v3-turbo for Hindi, Hinglish &amp; English. Stored encrypted in Android Keystore.
            </p>
          </div>
        </div>

        {status?.groqConfigured ? (
          <div className="st-autonomy-quick-actions" style={{ marginTop: 12, justifyContent: "space-between", alignItems: "center" }}>
            <span className="st-cat-badge" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Check size={13} aria-hidden="true" />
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
          <form onSubmit={(e) => void saveGroqKey(e)} className="st-inline-key-form">
            <div className="st-input-toggle-wrap" style={{ flex: 1, minWidth: 0 }}>
              <input
                type={showGroqKey ? "text" : "password"}
                className="st-input st-input-mono"
                placeholder="gsk_..."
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
      </div>

      {error && (
        <p role="alert" className="st-feedback error">
          {error}
        </p>
      )}
      {status?.error && !error && (
        <p role="alert" className="st-feedback error">
          {status.error}
        </p>
      )}
      {notice && (
        <p role="status" className="st-feedback">
          {notice}
        </p>
      )}

      {/* 2. Mode & Smart Features */}
      <div className="st-cat-card" role="radiogroup" aria-label="Voice dictation mode">
        {MODE_OPTIONS.map((opt) => {
          const active = (status?.mode ?? "auto") === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              className={`st-autonomy-row st-mode-option ${active ? "is-active" : ""}`}
              disabled={loading || busy !== ""}
              onClick={() => void updatePatch({ mode: opt.value })}
            >
              <span className="st-autonomy-copy">
                <span className="st-cat-title">{opt.label}</span>
                <span className="st-cat-sub">{opt.description}</span>
              </span>
              <span className={`st-status-pill ${active ? "connected" : "disconnected"}`}>
                {active && <Check size={12} strokeWidth={2.6} aria-hidden="true" />}
                <span>{active ? "Active" : "Select"}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="st-cat-card">
        <label className="st-autonomy-row">
          <span className="st-autonomy-copy">
            <span className="st-cat-title" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={14} aria-hidden="true" />
              <span>Wispr-style AI Text Cleanup</span>
            </span>
            <span className="st-cat-sub">
              Removes filler words (&ldquo;umm&rdquo;, &ldquo;matlab&rdquo;) and fixes punctuation using your same Groq API key (llama-3.1-8b-instant).
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="st-switch"
            checked={status?.aiCleanup ?? true}
            disabled={loading || busy !== ""}
            aria-label="Wispr-style AI Text Cleanup"
            onChange={() => void updatePatch({ aiCleanup: !(status?.aiCleanup ?? true) })}
          />
        </label>

        <label className="st-autonomy-row">
          <span className="st-autonomy-copy">
            <span className="st-cat-title">Smart Silence Trimmer (Silero VAD)</span>
            <span className="st-cat-sub">
              {status?.vadSupported === false
                ? "Built-in RMS silence trimmer active (Silero VAD wrapper is not bundled in lib-sherpa-onnx 8.6.10)."
                : status?.vadDownloaded
                  ? "Silero VAD ready — trims dead silence before transcription."
                  : "Uses lightweight RMS trimmer until an offline model downloads Silero VAD (~0.6 MB)."}
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="st-switch"
            checked={status?.vadSupported === false ? false : (status?.vadEnabled ?? true)}
            disabled={loading || busy !== "" || status?.vadSupported === false}
            aria-label="Smart Silence Trimmer"
            onChange={() => void updatePatch({ vadEnabled: !(status?.vadEnabled ?? true) })}
          />
        </label>
      </div>

      {/* 3. Offline Models Catalog */}
      <div className="st-gemini-card">
        <div className="st-gemini-identity">
          <span className="st-gemini-icon" aria-hidden="true">
            <WifiOff size={17} />
          </span>
          <div>
            <h3 className="st-gemini-title">Offline Voice Models (sherpa-onnx)</h3>
            <p className="st-gemini-sub">
              Optional on-device models for zero-API or offline dictation. Unloads from RAM automatically after 150s idle.
            </p>
          </div>
        </div>
      </div>

      <div className="st-cat-card" aria-busy={loading}>
        {loading && !status?.offlineModels?.length ? (
          <div className="st-skeleton-list" role="status" aria-label="Loading voice models">
            {[0, 1].map((i) => (
              <div key={i} className="st-skeleton-row" />
            ))}
          </div>
        ) : (status?.offlineModels ?? []).map((model) => {
          const isDownloading = status?.downloadingModelId === model.id;
          const anyDownloading = Boolean(status?.downloadingModelId);
          const pct = Math.max(0, Math.min(100, status?.downloadPercent ?? 0));
          const isConfirmingDelete = confirmDeleteModelId === model.id;
          return (
            <div key={model.id} className="st-voice-model-item">
              <div className="st-voice-model-row">
                <span className="st-autonomy-copy" style={{ flex: 1 }}>
                  <span className="st-cat-title" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    <span>{model.name}</span>
                    <span className="st-cat-badge">{model.badge}</span>
                    <span className="st-cat-sub tabular">{model.sizeLabel}</span>
                  </span>
                  <span className="st-cat-sub" style={{ display: "block", marginTop: 2 }}>
                    {model.languages}
                  </span>
                  <span className="st-cat-sub" style={{ display: "block", marginTop: 2 }}>
                    Example: {model.exampleUse}
                  </span>
                  {isDownloading && (
                    <div className="st-dl-progress">
                      <span className="st-cat-sub tabular" style={{ fontWeight: 500 }}>
                        {status?.downloadPhase === "extracting"
                          ? "Extracting model files…"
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
                        onClick={() => setConfirmDeleteModelId(isConfirmingDelete ? null : model.id)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="st-btn st-btn-sm st-btn-secondary"
                      disabled={busy !== "" || anyDownloading}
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
                  <span>Delete {model.name} ({model.sizeLabel})?</span>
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
        })}
      </div>
    </div>
  );
}
