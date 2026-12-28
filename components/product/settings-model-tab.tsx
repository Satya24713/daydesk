"use client";
import { useState } from "react";
import { Check, ChevronDown, Cpu, ExternalLink, Eye, EyeOff, SlidersHorizontal } from "lucide-react";
import { api, type AiModelOption } from "@/lib/client";
import { MAX_CUSTOM_INSTRUCTIONS_LEN, validateCustomInstructions } from "@/lib/attachments";
import type { AppData } from "@/lib/types";
import { SheetSelect } from "@/components/ui/native-pickers";

const OPENAI_BASE_URL_PLACEHOLDER = "https://api.example.com/v1";

type ModelCardId = "gemini" | "openai" | "advanced" | "instructions";

function GoogleProviderIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.24-.93 2.29-1.98 3v2.49h3.2c1.87-1.72 2.95-4.26 2.95-7.28 0-.4-.04-.78-.11-1.13h-.15z" />
      <path d="M12.17 22c2.68 0 4.93-.89 6.57-2.41l-3.2-2.49c-.89.6-2.02.95-3.37.95-2.59 0-4.78-1.75-5.57-4.1H3.29v2.57A9.93 9.93 0 0 0 12.17 22z" />
      <path d="M6.6 13.95a5.98 5.98 0 0 1 0-3.9V7.48H3.29a9.95 9.95 0 0 0 0 9.04l3.31-2.57z" />
      <path d="M12.17 5.95c1.46 0 2.77.5 3.8 1.49l2.85-2.85C17.09 2.98 14.84 2 12.17 2A9.93 9.93 0 0 0 3.29 7.48l3.31 2.57c.79-2.35 2.98-4.1 5.57-4.1z" />
    </svg>
  );
}

function OpenAiProviderIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.07zM13.26 22.43a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5zm-9.66-4.13a4.47 4.47 0 0 1-.54-3.01l.14.09 4.78 2.76a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06l-4.84 2.79a4.5 4.5 0 0 1-6.13-1.65zM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0L4 14.01A4.5 4.5 0 0 1 2.34 7.9zm16.6 3.86-5.83-3.39 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.67a.79.79 0 0 0-.41-.67zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66zM8.31 12.86 6.29 11.7a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08L8.7 5.46a.8.8 0 0 0-.39.68zm1.1-2.37 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5z" />
    </svg>
  );
}

function ProviderFooterActions({
  connected,
  confirming,
  confirmPrompt,
  busy,
  primaryLabel,
  primaryDisabled,
  onPrimary,
  onStartDisconnect,
  onCancelDisconnect,
  onConfirmDisconnect,
}: {
  connected: boolean;
  confirming: boolean;
  confirmPrompt: string;
  busy: boolean;
  primaryLabel: string;
  primaryDisabled: boolean;
  onPrimary: () => void;
  onStartDisconnect: () => void;
  onCancelDisconnect: () => void;
  onConfirmDisconnect: () => void;
}) {
  return (
    <div className="st-provider-footer">
      <div className="st-provider-footer-left">
        {connected ? (
          !confirming ? (
            <button
              type="button"
              className="st-btn st-btn-sm st-btn-danger-ghost"
              disabled={busy}
              onClick={onStartDisconnect}
            >
              Disconnect
            </button>
          ) : (
            <>
              <span className="st-key-mask">{confirmPrompt}</span>
              <div className="st-confirm-actions">
                <button
                  type="button"
                  className="st-btn st-btn-sm st-btn-secondary"
                  disabled={busy}
                  onClick={onCancelDisconnect}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="st-btn st-btn-sm st-btn-danger"
                  disabled={busy}
                  onClick={onConfirmDisconnect}
                >
                  Confirm
                </button>
              </div>
            </>
          )
        ) : (
          <span className="st-key-mask">Stored locally on device</span>
        )}
      </div>

      {!confirming && (
        <button
          type="button"
          className="st-btn st-btn-primary"
          disabled={primaryDisabled}
          onClick={onPrimary}
        >
          {primaryLabel}
        </button>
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
          <span className="st-gemini-heading">
            <span className="st-gemini-icon" aria-hidden="true">
              <GoogleProviderIcon />
            </span>
            <h3 className="st-gemini-title">Gemini</h3>
          </span>
          <p className="st-gemini-sub">Google Gemini &amp; Gemma models</p>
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
          <p className="st-gemini-privacy">Encrypted locally on this device.</p>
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

          <ProviderFooterActions
            connected={connected}
            confirming={confirmDisconnect}
            confirmPrompt="Disconnect Gemini?"
            busy={!!busy}
            primaryLabel={busy === "gemini" ? "Saving…" : connected ? "Replace key" : "Connect"}
            primaryDisabled={!geminiKey.trim() || !!busy || !keyStorageReady}
            onPrimary={connectGemini}
            onStartDisconnect={() => setConfirmDisconnect(true)}
            onCancelDisconnect={() => setConfirmDisconnect(false)}
            onConfirmDisconnect={disconnectGemini}
          />

          <p className="st-guide-hint">
            Need a free Gemini API key?
            <button
              type="button"
              className="st-guide-link"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((prev) => !prev)}
            >
              {guideOpen ? "Hide" : "Learn more"}
            </button>
          </p>
          {guideOpen && (
            <div className="st-guide-panel">
              <ol>
                <li>Sign in with Google</li>
                <li>Click &ldquo;Create API key&rdquo;</li>
                <li>Copy &amp; paste above</li>
              </ol>
              <div className="st-guide-links">
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="st-external-link"
                >
                  Get API Key
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
                <a
                  href="https://aistudio.google.com/docs/api-key"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="st-external-link"
                >
                  Official Docs
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              </div>
            </div>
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
          <span className="st-gemini-heading">
            <span className="st-gemini-icon" aria-hidden="true">
              <OpenAiProviderIcon />
            </span>
            <h3 className="st-gemini-title">OpenAI-compatible</h3>
          </span>
          <p className="st-gemini-sub">OpenRouter, Groq, or any custom /v1 URL</p>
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
          <p className="st-gemini-privacy">Encrypted locally on this device.</p>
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

          <ProviderFooterActions
            connected={connected}
            confirming={confirmDisconnect}
            confirmPrompt="Disconnect endpoint?"
            busy={!!busy}
            primaryLabel={busy === "key" ? "Saving…" : connected ? "Save & test" : "Connect"}
            primaryDisabled={!baseUrl.trim() || (!key.trim() && !connected) || !!busy || !keyStorageReady}
            onPrimary={connect}
            onStartDisconnect={() => setConfirmDisconnect(true)}
            onCancelDisconnect={() => setConfirmDisconnect(false)}
            onConfirmDisconnect={disconnect}
          />

          <p className="st-guide-hint">
            How to connect an OpenAI-compatible API?
            <button
              type="button"
              className="st-guide-link"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((prev) => !prev)}
            >
              {guideOpen ? "Hide" : "Learn more"}
            </button>
          </p>
          {guideOpen && (
            <div className="st-guide-panel">
              <ol>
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

  const activeModelObj = models.find((m) => m.id === selectedModel);
  const modelOptions = [
    ...(selectedModel && !models.some((m) => m.id === selectedModel)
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
      <div className="st-cat-group">
        <p className="st-section-kicker">Connections</p>
        <div className="st-group-card">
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
        </div>
      </div>

      <div className="st-cat-group" style={{ marginTop: 18 }}>
        <p className="st-section-kicker">Model &amp; reply style</p>
        <div className="st-group-card">
          <div className="st-gemini-card">
            <button
              type="button"
              className="st-accordion-head"
              aria-expanded={expandedModelCard.advanced}
              onClick={() => toggleModelCard("advanced")}
            >
              <div className="st-gemini-identity">
                <span className="st-gemini-heading">
                  <span className="st-gemini-icon" aria-hidden="true">
                    <Cpu size={15} strokeWidth={2.1} />
                  </span>
                  <h3 className="st-gemini-title">Default Model</h3>
                </span>
                <p className="st-gemini-sub">Model used for chat and actions</p>
              </div>
              <div className="st-accordion-right">
                <span className="st-status-pill connected">
                  {activeModelObj ? activeModelObj.name : selectedModel}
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

      <div className="st-gemini-card">
        <button
          type="button"
          className="st-accordion-head"
          aria-expanded={expandedModelCard.instructions}
          onClick={() => toggleModelCard("instructions")}
        >
          <div className="st-gemini-identity">
            <span className="st-gemini-heading">
              <span className="st-gemini-icon" aria-hidden="true">
                <SlidersHorizontal size={15} strokeWidth={2.1} />
              </span>
              <h3 className="st-gemini-title">Custom Instructions</h3>
            </span>
            <p className="st-gemini-sub">Tone, focus, and reply style</p>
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
            <label className="st-label tabular" htmlFor="stCustomInstructions">
              Instructions ({currentInstructions.length.toLocaleString()} / {MAX_CUSTOM_INSTRUCTIONS_LEN.toLocaleString()})
            </label>
            <textarea
              id="stCustomInstructions"
              className="st-textarea"
              rows={4}
              maxLength={MAX_CUSTOM_INSTRUCTIONS_LEN}
              placeholder="e.g. Keep replies concise in 3 bullets max. Prioritize deep work before noon."
              value={currentInstructions}
              onChange={(e) => setDraftInstructions(e.target.value)}
            />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
              <span className="st-cat-sub" style={{ margin: 0 }}>
                Applies to new replies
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
        </div>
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


    </div>
  );
}
