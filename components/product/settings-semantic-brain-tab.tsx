import { useEffect, useState } from "react";
import { Brain, ChevronDown, Download, RefreshCw, Trash2, X } from "lucide-react";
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
  const [detailsOpen, setDetailsOpen] = useState(false);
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
        if (active) setError((e as Error).message || "Could not load Smarter Search status.");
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
      setError((e as Error).message || "Could not update Smarter Search.");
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
      setError((e as Error).message || "Could not start download.");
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
      setError((e as Error).message || "Could not delete local model.");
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
                <Brain size={15} strokeWidth={2.1} />
              </span>
              <h3 className="st-pref-title">Smarter Search</h3>
            </span>
            <p className="st-pref-sub">
              Private on-device meaning-based search is available in the Daydesk Android app.
            </p>
          </div>
        </section>
      </div>
    );
  }

  const downloadedMb = Math.round((status?.downloadedBytes ?? 0) / (1024 * 1024));
  const totalMb =
    status && (status.totalBytes ?? 0) > 0
      ? Math.round(status.totalBytes / (1024 * 1024))
      : status?.modelSizeMb ?? 165;
  const indexedMemories = status?.indexedMemories ?? 0;
  const indexedJournal = status?.indexedJournal ?? 0;
  const indexedChunks = status?.indexedChunks ?? 0;
  const downloadPercent = status?.downloadPercent ?? 0;

  return (
    <div role="tabpanel" className="st-pref-stack st-tabpanel-enter">
      {/* 1. Primary intent: enable or download */}
      <section className="st-pref-card">
        <div className="st-pref-head">
          <span className="st-pref-heading">
            <span className="st-pref-icon" aria-hidden="true">
              <Brain size={15} strokeWidth={2.1} />
            </span>
            <h3 className="st-pref-title">Smarter Search</h3>
          </span>
          <p className="st-pref-sub">
            Find notes and journal entries by meaning, not just exact words. Runs privately on your phone.
          </p>
        </div>

        {status?.downloading ? (
          <div className="st-dl-progress" style={{ marginTop: 0 }}>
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
              aria-label="Downloading Smarter Search model"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={downloadPercent}
            >
              <div
                className="st-progress-fill"
                style={{ width: `${Math.max(0, Math.min(100, downloadPercent))}%` }}
              />
            </div>
          </div>
        ) : status?.downloaded ? (
          <label className="st-autonomy-row" style={{ padding: "4px 0" }}>
            <span className="st-autonomy-copy">
              <span className="st-cat-title">Use meaning-based search</span>
              <span className="st-cat-sub tabular">
                {status.indexing
                  ? "Indexing your notes and journal…"
                  : `${indexedMemories} notes · ${indexedJournal} journal entries ready`}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="st-switch"
              checked={Boolean(status.enabled)}
              disabled={loading || busy !== ""}
              aria-label="Use meaning-based search"
              onChange={() => void handleToggle()}
            />
          </label>
        ) : (
          <div>
            <button
              type="button"
              className="st-btn st-btn-primary st-pref-pill-btn"
              disabled={loading || busy !== ""}
              onClick={() => void handleDownload()}
            >
              <Download size={15} aria-hidden="true" />
              <span>Set up on-device search (~{totalMb} MB)</span>
            </button>
          </div>
        )}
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

      {/* 2. Progressive disclosure: model management & technical details */}
      {status?.downloaded && (
        <section className="st-pref-card">
          <button
            type="button"
            className="st-disclosure-trigger"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((v) => !v)}
          >
            <div className="st-pref-head">
              <h3 className="st-pref-title">Model &amp; storage</h3>
              <p className="st-pref-sub tabular">
                ~{totalMb} MB on device · {indexedChunks} indexed sections
              </p>
            </div>
            <ChevronDown
              size={16}
              className={`st-accordion-chevron ${detailsOpen ? "is-open" : ""}`}
              aria-hidden="true"
            />
          </button>

          {detailsOpen && (
            <div className="st-disclosure-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <p className="st-pref-sub">
                Powered by on-device EmbeddingGemma 2 hybrid vector search. Automatically unloads from memory when idle.
              </p>

              {confirmDelete ? (
                <div className="st-confirm-bar">
                  <span>Remove local search model (~{totalMb} MB)?</span>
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
                      {busy === "delete" ? "Removing…" : "Remove"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="st-autonomy-quick-actions" style={{ flexWrap: "wrap", gap: 8 }}>
                  <button
                    type="button"
                    className="st-btn st-btn-sm st-btn-secondary"
                    disabled={busy !== "" || status.indexing}
                    onClick={() => void handleReindex()}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    <span>{status.indexing ? "Indexing…" : "Re-index now"}</span>
                  </button>
                  <button
                    type="button"
                    className="st-btn st-btn-sm st-btn-secondary"
                    disabled={busy !== ""}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    <span>Remove model</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
