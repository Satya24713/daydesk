"use client";
import { useState } from "react";
import { Check, ChevronDown, ExternalLink, Eye, EyeOff, Sparkles } from "lucide-react";
import { api, type AiModelOption } from "@/lib/client";
import { MAX_CUSTOM_INSTRUCTIONS_LEN, validateCustomInstructions } from "@/lib/attachments";
import type { AppData } from "@/lib/types";
import { SheetSelect } from "@/components/ui/native-pickers";

const OPENAI_BASE_URL_PLACEHOLDER = "https://api.example.com/v1";

type ModelCardId = "gemini" | "openai" | "advanced" | "instructions";

function DisconnectRow({
  prompt,
  confirming,
  busy,
  onStart,
  onCancel,
  onConfirm,
}: {
  prompt: string;
  confirming: boolean;
  busy: boolean;
  onStart: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="st-disconnect-row">
      {!confirming ? (
        <>
          <span className="st-key-mask">Key stored on device</span>
          <button
            type="button"
            className="st-btn st-btn-sm st-btn-danger-ghost"
            disabled={busy}
            onClick={onStart}
          >
            Disconnect
          </button>
        </>
      ) : (
        <>
          <span className="st-key-mask">{prompt}</span>
          <div className="st-confirm-actions">
            <button
              type="button"
              className="st-btn st-btn-sm st-btn-secondary"
              disabled={busy}
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className="st-btn st-btn-sm st-btn-danger"
              disabled={busy}
              onClick={onConfirm}
            >
              Confirm
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function GeminiProviderCard({
  expanded,
  connected,
  keyStorageReady,
  busy,
  onToggle,
  setBusy,
  setError,
  onConnectedChange,
  onSaved,
}: {
  expanded: boolean;
  connected: boolean;
  keyStorageReady: boolean;
  busy: string;
  onToggle: () => void;
  setBusy: (b: string) => void;
  setError: (e: string) => void;
  onConnectedChange: (value: boolean) => void;
  onSaved: (m: string) => Promise<void>;
}) {
  const [geminiKey, setGeminiKey] = useState("");
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  async function connectGemini() {
    setBusy("gemini");
    setError("");
    try {
      await api("settings/gemini", "PUT", { key: geminiKey.trim() });
      setGeminiKey("");
      setShowGeminiKey(false);
      onConnectedChange(true);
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
      setConfirmDisconnect(false);
      onConnectedChange(false);
      await onSaved("Gemini disconnected");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="st-gemini-card">
      <button
        type="button"
        className="st-accordion-head"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <div className="st-gemini-identity">
          <span className="st-gemini-icon" aria-hidden="true">
            <Sparkles size={18} />
          </span>
          <div>
            <h3 className="st-gemini-title">Gemini</h3>
            <p className="st-gemini-sub">Google Gemini &amp; Gemma models</p>
          </div>
        </div>
        <div className="st-accordion-right">
          <span className={`st-status-pill ${connected ? "connected" : "disconnected"}`}>
            {connected && <Check size={12} strokeWidth={2.6} />}
            {connected ? "Configured" : "Off"}
          </span>
          <ChevronDown
            size={16}
            className={`st-accordion-chevron ${expanded ? "is-open" : ""}`}
            aria-hidden="true"
          />
        </div>
      </button>

      {expanded && (
        <>
          <p className="st-gemini-privacy">Your key is encrypted locally and safe.</p>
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
                  connected ? "Enter a new key to replace it" : "Paste your Gemini API key"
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
              disabled={!geminiKey.trim() || !!busy || !keyStorageReady}
              onClick={connectGemini}
            >
              {busy === "gemini" ? "Saving…" : connected ? "Replace key" : "Connect"}
            </button>
          </div>

          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--muted)]/60">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium text-[var(--foreground)]"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((prev) => !prev)}
            >
              <span>How to get a free Gemini API key</span>
              <ChevronDown
                size={14}
                className={`shrink-0 text-[var(--muted-foreground)] transition-transform ${guideOpen ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </button>
            {guideOpen && (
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

          {connected && (
            <DisconnectRow
              prompt="Disconnect Gemini?"
              confirming={confirmDisconnect}
              busy={!!busy}
              onStart={() => setConfirmDisconnect(true)}
              onCancel={() => setConfirmDisconnect(false)}
              onConfirm={disconnectGemini}
            />
          )}
        </>
      )}
    </div>
  );
}

function OpenAiProviderCard({
  expanded,
  connected,
  aiBaseUrl,
  keyStorageReady,
  busy,
  onToggle,
  setBusy,
  setError,
  onConnectedChange,
  onSaved,
}: {
  expanded: boolean;
  connected: boolean;
  aiBaseUrl: string;
  keyStorageReady: boolean;
  busy: string;
  onToggle: () => void;
  setBusy: (b: string) => void;
  setError: (e: string) => void;
  onConnectedChange: (value: boolean) => void;
  onSaved: (m: string) => Promise<void>;
}) {
  const [draftBaseUrl, setDraftBaseUrl] = useState<string | null>(null);
  const baseUrl = draftBaseUrl ?? aiBaseUrl;
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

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
      onConnectedChange(true);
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
      onConnectedChange(false);
      await onSaved("OpenAI-compatible disconnected");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="st-gemini-card">
      <button
        type="button"
        className="st-accordion-head"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <div className="st-gemini-identity">
          <span className="st-gemini-icon" aria-hidden="true">
            <Sparkles size={18} />
          </span>
          <div>
            <h3 className="st-gemini-title">OpenAI-compatible</h3>
            <p className="st-gemini-sub">OpenRouter, Groq, or any custom /v1 URL</p>
          </div>
        </div>
        <div className="st-accordion-right">
          <span className={`st-status-pill ${connected ? "connected" : "disconnected"}`}>
            {connected && <Check size={12} strokeWidth={2.6} />}
            {connected ? "Configured" : "Off"}
          </span>
          <ChevronDown
            size={16}
            className={`st-accordion-chevron ${expanded ? "is-open" : ""}`}
            aria-hidden="true"
          />
        </div>
      </button>

      {expanded && (
        <>
          <p className="st-gemini-privacy">Your key is encrypted locally and safe.</p>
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
                placeholder={connected ? "Leave blank to keep saved key" : "Paste your API key"}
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
              disabled={!baseUrl.trim() || (!key.trim() && !connected) || !!busy || !keyStorageReady}
              onClick={connect}
            >
              {busy === "key" ? "Saving…" : connected ? "Save & test" : "Connect"}
            </button>
          </div>

          <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--muted)]/60">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium text-[var(--foreground)]"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((prev) => !prev)}
            >
              <span>How to connect an OpenAI-compatible API</span>
              <ChevronDown
                size={14}
                className={`shrink-0 text-[var(--muted-foreground)] transition-transform ${guideOpen ? "rotate-180" : ""}`}
                aria-hidden="true"
              />
            </button>
            {guideOpen && (
              <div className="border-t border-[var(--border)] px-3 py-2.5 text-[12px] text-[var(--muted-foreground)]">
                <ol className="list-decimal space-y-1 pl-4">
                  <li>
                    Enter your provider&apos;s base URL ending in <code>/v1</code>
                  </li>
                  <li>Paste your API key from your provider&apos;s dashboard</li>
                  <li>
                    Tap Connect &mdash; Daydesk loads available models automatically from{" "}
                    <code>/models</code>
                  </li>
                </ol>
              </div>
            )}
          </div>

          {connected && (
            <DisconnectRow
              prompt="Disconnect endpoint?"
              confirming={confirmDisconnect}
              busy={!!busy}
              onStart={() => setConfirmDisconnect(true)}
              onCancel={() => setConfirmDisconnect(false)}
              onConfirm={disconnect}
            />
          )}
        </>
      )}
    </div>
  );
}

export function SettingsModelTab({
  data,
  models,
  selectedModel,
  onSelectModel,
  busy,
  error,
  setBusy,
  setError,
  onSaved,
}: {
  data: AppData;
  models: AiModelOption[];
  selectedModel: string;
  onSelectModel?: (modelId: string) => void;
  busy: string;
  error: string;
  setBusy: (b: string) => void;
  setError: (e: string) => void;
  onSaved: (m: string) => Promise<void>;
}) {
  const [geminiConnectedOverride, setGeminiConnectedOverride] = useState<{
    forDataValue: boolean;
    value: boolean;
  } | null>(null);
  const [connectedOverride, setConnectedOverride] = useState<{
    forDataValue: boolean;
    value: boolean;
  } | null>(null);
  const [expandedModelCard, setExpandedModelCard] = useState<Record<ModelCardId, boolean>>(() => {
    const initialGemini = data.geminiConfigured ?? false;
    const initialOpenAi = data.openAiConfigured ?? data.aiConfigured;
    const activeProvider = initialOpenAi && !initialGemini ? "openai" : "gemini";
    return {
      gemini: activeProvider === "gemini",
      openai: activeProvider === "openai",
      advanced: false,
      instructions: Boolean(data.customInstructions?.trim()),
    };
  });
  const [draftInstructions, setDraftInstructions] = useState<string | null>(null);
  const currentInstructions = draftInstructions ?? (data.customInstructions || "");
  const isInstructionsDirty = currentInstructions.trim() !== (data.customInstructions || "").trim();

  function toggleModelCard(id: ModelCardId) {
    setExpandedModelCard((prev) => ({ ...prev, [id]: !prev[id] }));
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

  const modelOptions = [
    {
      value: "auto",
      label: "Auto (Recommended)",
      description: "Best available model + fallback",
    },
    ...(selectedModel !== "auto" && !models.some((m) => m.id === selectedModel)
      ? [{ value: selectedModel, label: selectedModel }]
      : []),
    ...models.map((m) => ({
      value: m.id,
      label: `${m.name} (${m.supportsImages ? "Vision" : "Text"})`,
      description: m.id,
    })),
  ];

  return (
    <div role="tabpanel" key="model" className="st-pref-stack st-tabpanel-enter">
      <GeminiProviderCard
        expanded={expandedModelCard.gemini}
        connected={geminiConnected}
        keyStorageReady={Boolean(data.keyStorageReady)}
        busy={busy}
        onToggle={() => toggleModelCard("gemini")}
        setBusy={setBusy}
        setError={setError}
        onConnectedChange={(value) =>
          setGeminiConnectedOverride({ forDataValue: dataGeminiConnected, value })
        }
        onSaved={onSaved}
      />

      <OpenAiProviderCard
        expanded={expandedModelCard.openai}
        connected={connected}
        aiBaseUrl={data.aiBaseUrl ?? ""}
        keyStorageReady={Boolean(data.keyStorageReady)}
        busy={busy}
        onToggle={() => toggleModelCard("openai")}
        setBusy={setBusy}
        setError={setError}
        onConnectedChange={(value) =>
          setConnectedOverride({ forDataValue: dataOpenAiConnected, value })
        }
        onSaved={onSaved}
      />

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
              <p className="st-gemini-sub">Auto (Recommended) or pick a specific model</p>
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
              options={modelOptions}
            />
          </div>
        )}
      </div>

      <div className="st-card">
        <button
          type="button"
          className="st-accordion-head"
          aria-expanded={expandedModelCard.instructions}
          onClick={() => toggleModelCard("instructions")}
        >
          <div>
            <h3 className="st-card-title">Custom Instructions</h3>
            <p className="st-card-desc">
              Standing tone, focus areas, or formatting preferences for Daydesk AI.
            </p>
          </div>
          <div className="st-accordion-right">
            <span
              className={`st-status-pill ${
                (data.customInstructions || "").trim() ? "connected" : "disconnected"
              }`}
            >
              {(data.customInstructions || "").trim() ? "Active" : "Default"}
            </span>
            <ChevronDown
              size={16}
              className={`st-accordion-chevron ${expandedModelCard.instructions ? "is-open" : ""}`}
              aria-hidden="true"
            />
          </div>
        </button>
        {expandedModelCard.instructions && (
          <div className="st-field">
            <label className="st-label" htmlFor="stCustomInstructions">
              Instructions ({currentInstructions.length.toLocaleString()} / {MAX_CUSTOM_INSTRUCTIONS_LEN.toLocaleString()})
            </label>
            <textarea
              id="stCustomInstructions"
              className="st-textarea"
              rows={4}
              maxLength={MAX_CUSTOM_INSTRUCTIONS_LEN}
              placeholder="e.g. Keep replies concise in 3 bullets max. Prioritize deep work before noon. Always flag overdue tasks first."
              value={currentInstructions}
              onChange={(e) => setDraftInstructions(e.target.value)}
            />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
              <span className="st-card-desc" style={{ margin: 0 }}>
                Safety rules and action schemas always take precedence.
              </span>
              <button
                type="button"
                className="st-btn st-btn-primary st-btn-sm"
                disabled={Boolean(busy) || !isInstructionsDirty}
                onClick={async () => {
                  const check = validateCustomInstructions(currentInstructions);
                  if (!check.ok) {
                    setError(check.error);
                    return;
                  }
                  setBusy("instructions");
                  setError("");
                  try {
                    const savedRes = await api<{ ok?: boolean; customInstructions?: string }>(
                      "settings/custom-instructions",
                      "PUT",
                      {
                        customInstructions: check.value,
                      },
                    );
                    const persistedValue =
                      typeof savedRes?.customInstructions === "string"
                        ? savedRes.customInstructions
                        : check.value;
                    setDraftInstructions(persistedValue);
                    await onSaved(persistedValue ? "Custom instructions saved." : "Custom instructions cleared.");
                    setDraftInstructions(null);
                  } catch (e) {
                    setError((e as Error).message || "Could not save custom instructions.");
                  } finally {
                    setBusy("");
                  }
                }}
              >
                {busy === "instructions" ? "Saving…" : "Save"}
              </button>
            </div>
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
        Gentle reminders appear while this app is open. Your dated tasks stay in Today and Upcoming
        when you return.
      </div>

      <p className="st-version-footer">
        {typeof window !== "undefined" && window.AndroidBridge
          ? "Daydesk for Android · Offline Ready"
          : "Daydesk · Local Preview"}
      </p>
    </div>
  );
}
