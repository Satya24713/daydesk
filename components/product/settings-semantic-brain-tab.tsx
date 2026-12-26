import { useEffect, useState } from "react";
import { Brain, Download, RefreshCw, Trash2, X } from "lucide-react";
import {
  cancelBrainEmbeddingsDownloadApi,
  deleteBrainEmbeddingsApi,
  downloadBrainEmbeddingsApi,
  getBrainEmbeddingsStatusApi,
  hasNativeBridge,
  reindexBrainEmbeddingsApi,
  toggleBrainEmbeddingsApi,
  type BrainEmbeddingStatus,
} from "@/lib/client";

export function SettingsSemanticBrainTab() {
  const native = hasNativeBridge();
  const [status, setStatus] = useState<BrainEmbeddingStatus | null>(null);
  const [loading, setLoading] = useState(native);
  const [busy, setBusy] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!native) return;
    let active = true;
    getBrainEmbeddingsStatusApi()
      .then((res) => {
        if (active) setStatus(res);
      })
      .catch((e) => {
        if (active) setError((e as Error).message || "Could not load Semantic Brain status.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [native]);

  useEffect(() => {
    if (!native || (!status?.downloading && !status?.indexing)) return;
    const id = setInterval(() => {
      getBrainEmbeddingsStatusApi()
        .then((res) => setStatus(res))
        .catch(() => {});
    }, 1200);
    return () => clearInterval(id);
  }, [native, status?.downloading, status?.indexing]);

  async function handleToggle() {
    if (!status) return;
    setBusy("toggle");
    setError("");
    try {
      const next = await toggleBrainEmbeddingsApi(!status.enabled);
      setStatus(next);
    } catch (e) {
      setError((e as Error).message || "Could not update Semantic Brain.");
    } finally {
      setBusy("");
    }
  }

  async function handleDownload() {
    setBusy("download");
    setError("");
    try {
      const next = await downloadBrainEmbeddingsApi();
      setStatus(next);
    } catch (e) {
      setError((e as Error).message || "Could not start model download.");
    } finally {
      setBusy("");
    }
  }

  async function handleCancel() {
    setBusy("cancel");
    try {
      const next = await cancelBrainEmbeddingsDownloadApi();
      setStatus(next);
    } catch {
      // ignore
    } finally {
      setBusy("");
    }
  }

  async function handleReindex() {
    setBusy("reindex");
    setError("");
    try {
      const next = await reindexBrainEmbeddingsApi();
      setStatus(next);
    } catch (e) {
      setError((e as Error).message || "Could not start re-indexing.");
    } finally {
      setBusy("");
    }
  }

  async function handleDelete() {
    setBusy("delete");
    setError("");
    try {
      const next = await deleteBrainEmbeddingsApi();
      setStatus(next);
      setConfirmDelete(false);
    } catch (e) {
      setError((e as Error).message || "Could not delete Semantic Brain model.");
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
              <Brain size={17} />
            </span>
            <div>
              <h3 className="st-gemini-title">Local Semantic Brain (Android)</h3>
              <p className="st-gemini-sub">
                On-device EmbeddingGemma 2 vector search is available in the Daydesk Android app.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const downloadedMb = Math.round((status?.downloadedBytes ?? 0) / (1024 * 1024));
  const totalMb = status && (status.totalBytes ?? 0) > 0
    ? Math.round(status.totalBytes / (1024 * 1024))
    : status?.modelSizeMb ?? 165;
  const indexedMemories = status?.indexedMemories ?? 0;
  const indexedJournal = status?.indexedJournal ?? 0;
  const indexedChunks = status?.indexedChunks ?? 0;
  const downloadPercent = status?.downloadPercent ?? 0;

  return (
    <div role="tabpanel" className="st-pref-stack st-tabpanel-enter">
      <div className="st-gemini-card">
        <div className="st-gemini-identity">
          <span className="st-gemini-icon" aria-hidden="true">
            <Brain size={17} />
          </span>
          <div>
            <h3 className="st-gemini-title">EmbeddingGemma 2 (On-Device)</h3>
            <p className="st-gemini-sub">
              Hybrid FTS5 + 256-dim int8 vector search across your Brain pages and Journal entries.
              Runs 100% locally and unloads from RAM after 150s idle.
            </p>
          </div>
        </div>

        <div className="st-autonomy-quick-actions" style={{ marginTop: 14, flexWrap: "wrap", gap: 8 }}>
          {status?.downloading ? (
            <div className="st-dl-progress" style={{ width: "100%" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span className="st-cat-sub tabular">
                  Downloading… {downloadPercent}% ({downloadedMb} / {totalMb} MB)
                </span>
                <button
                  type="button"
                  className="st-btn st-btn-sm st-btn-secondary"
                  disabled={busy !== ""}
                  onClick={() => void handleCancel()}
                >
                  <X size={14} aria-hidden="true" />
                  <span>Cancel</span>
                </button>
              </div>
              <div
                className="st-progress-track"
                role="progressbar"
                aria-label="Downloading EmbeddingGemma 2"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={downloadPercent}
              >
                <div className="st-progress-fill" style={{ width: `${Math.max(0, Math.min(100, downloadPercent))}%` }} />
              </div>
            </div>
          ) : status?.downloaded ? (
            confirmDelete ? (
              <div className="st-confirm-bar" style={{ width: "100%", borderRadius: "var(--radius-md)", border: "1px solid #fecaca" }}>
                <span>Delete local model (~{totalMb} MB)?</span>
                <div className="st-confirm-actions">
                  <button
                    type="button"
                    className="st-btn st-btn-sm st-btn-secondary"
                    disabled={busy !== ""}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="st-btn st-btn-sm st-btn-danger"
                    disabled={busy !== ""}
                    onClick={() => void handleDelete()}
                  >
                    {busy === "delete" ? "Deleting…" : "Delete"}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="st-btn st-btn-sm st-btn-secondary"
                  disabled={busy !== "" || status.indexing}
                  onClick={() => void handleReindex()}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  <span>{status.indexing ? "Indexing…" : "Re-index Brain & Journal"}</span>
                </button>
                <button
                  type="button"
                  className="st-btn st-btn-sm st-btn-secondary"
                  disabled={busy !== ""}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Delete model</span>
                </button>
              </>
            )
          ) : (
            <button
              type="button"
              className="st-btn st-btn-sm st-btn-primary"
              disabled={loading || busy !== ""}
              onClick={() => void handleDownload()}
            >
              <Download size={14} aria-hidden="true" />
              <span>Download Model (~{totalMb} MB)</span>
            </button>
          )}
        </div>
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

      <div className="st-cat-card">
        <label className="st-autonomy-row">
          <span className="st-autonomy-copy">
            <span className="st-cat-title">Enable Semantic Hybrid Search</span>
            <span className="st-cat-sub">
              Powers Auto-Recall, Brain Health near-duplicate detection, and AI workspace search. Falls back to FTS5 automatically when off.
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="st-switch"
            checked={Boolean(status?.enabled)}
            disabled={loading || busy !== "" || !status?.downloaded}
            aria-label="Enable Semantic Hybrid Search"
            onChange={() => void handleToggle()}
          />
        </label>

        <div className="st-autonomy-row">
          <span className="st-autonomy-copy">
            <span className="st-cat-title">Local Vector Index</span>
            <span className="st-cat-sub tabular">
              {status
                ? `${indexedMemories} Brain pages · ${indexedJournal} Journal entries · ${indexedChunks} chunks${status.downloaded ? ` · ${totalMb} MB downloaded` : ""}`
                : "Loading index stats…"}
            </span>
          </span>
          <span className={`st-status-pill ${status?.downloaded ? "connected" : "disconnected"}`}>
            {status?.indexing ? "Indexing" : status?.downloading ? "Downloading" : status?.downloaded ? "Ready" : "FTS5 only"}
          </span>
        </div>
      </div>
    </div>
  );
}
