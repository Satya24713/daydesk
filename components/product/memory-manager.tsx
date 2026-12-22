"use client";
import { useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  FileText,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "@/lib/client";
import type { Memory } from "@/lib/types";

export function MemoryManager({
  memories,
  onChange,
}: {
  memories: Memory[];
  onChange: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<Memory | null | undefined>();
  const [filename, setFilename] = useState("memory.md");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function populateEditor(memory: Memory | null) {
    setEditing(memory);
    setFilename(memory?.filename || "memory.md");
    setTitle(memory?.title || "");
    setSummary(memory?.summary || "");
    setContent(memory?.content || "");
    setError("");
    setDeleting(null);
  }

  async function edit(memory: Memory | null) {
    if (!memory || memory.content !== undefined) {
      populateEditor(memory);
      return;
    }
    setBusy(true);
    setError("");
    setDeleting(null);
    try {
      const full = await api<Memory>(`memories/${memory.id}`);
      populateEditor(full);
    } catch (e) {
      setError((e as Error).message || "Could not load memory file.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!title.trim() || !content.trim()) {
      setError("Add a title and some memory content.");
      return;
    }
    if (content.length > 20000) {
      setError("Memory content must be at most 20,000 characters.");
      return;
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.md$/.test(filename)) {
      setError("Use a simple filename ending in .md, such as memory.md.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api(
        editing ? `memories/${editing.id}` : "memories",
        editing ? "PATCH" : "POST",
        { filename, title, summary, content },
      );
      await onChange();
      setEditing(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(`memories/${id}`, "DELETE");
      await onChange();
      setDeleting(null);
      if (editing?.id === id) setEditing(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function download(memory: Memory) {
    let target = memory;
    if (target.content === undefined) {
      setBusy(true);
      setError("");
      try {
        target = await api<Memory>(`memories/${memory.id}`);
      } catch (e) {
        setError((e as Error).message || "Could not export memory file.");
        return;
      } finally {
        setBusy(false);
      }
    }
    const body = target.content ?? "";
    if (window.AndroidBridge?.exportMemoryFile) {
      window.AndroidBridge.exportMemoryFile(target.filename, body);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([body], { type: "text/markdown;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = target.filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section aria-label="Memory files">
      <input
        ref={fileRef}
        type="file"
        accept=".md,.txt,text/markdown,text/plain"
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          if (file.size > 24000) {
            setError("Choose a memory file under 24 KB.");
            return;
          }
          try {
            const text = await file.text();
            if (text.length > 20000) {
              setError("Memory content must be at most 20,000 characters.");
              return;
            }
            const stem =
              file.name
                .replace(/[^a-zA-Z0-9._-]/g, "_")
                .replace(/\.(txt|md)$/i, "")
                .replace(/^[^a-zA-Z0-9]+/, "")
                .slice(0, 117) || "memory";
            populateEditor(null);
            setFilename(`${stem}.md`);
            setTitle(file.name.replace(/\.(txt|md)$/i, "").slice(0, 240));
            setContent(text);
          } catch {
            setError("Could not read that file.");
          }
        }}
      />

      {editing !== undefined ? (
        <div>
          <div className="st-editor-header">
            <button
              type="button"
              className="st-back-link"
              disabled={busy}
              onClick={() => setEditing(undefined)}
            >
              <ArrowLeft size={15} /> Back to memories
            </button>
            <span className="st-editor-badge">{filename}</span>
          </div>

          <div className="st-form-stack">
            <div className="st-field">
              <label className="st-label" htmlFor="stMemTitle">
                Title
              </label>
              <input
                id="stMemTitle"
                className="st-input"
                value={title}
                maxLength={240}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Things to remember"
              />
            </div>

            <div className="st-field">
              <label className="st-label" htmlFor="stMemFile">
                Filename
              </label>
              <input
                id="stMemFile"
                className="st-input st-input-mono"
                value={filename}
                maxLength={120}
                onChange={(e) => setFilename(e.target.value)}
                placeholder="memory.md"
              />
            </div>

            <div className="st-field">
              <label className="st-label" htmlFor="stMemSummary">
                Short description
              </label>
              <input
                id="stMemSummary"
                className="st-input"
                value={summary}
                maxLength={500}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Helps the assistant decide when to recall this"
              />
            </div>

            <div className="st-field">
              <label className="st-label" htmlFor="stMemBody">
                Markdown content
              </label>
              <textarea
                id="stMemBody"
                className="st-textarea st-textarea-mono"
                rows={7}
                value={content}
                maxLength={20000}
                onChange={(e) => setContent(e.target.value)}
                placeholder="# About me&#10;Preferences, context and facts to remember…"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="st-feedback error" style={{ marginTop: 10 }}>
              {error}
            </p>
          )}

          <div className="st-editor-footer">
            <button
              type="button"
              className="st-btn st-btn-secondary"
              disabled={busy}
              onClick={() => setEditing(undefined)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="st-btn st-btn-primary"
              disabled={busy}
              onClick={() => void save()}
            >
              <Save size={15} /> {busy ? "Saving…" : "Save memory"}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <p className="st-mem-helper">
            Markdown notes the assistant can recall. Attach a file with{" "}
            <kbd>+</kbd> in chat to include it in your next message.
          </p>

          <div className="st-mem-actions">
            <button
              type="button"
              className="st-btn st-btn-primary"
              onClick={() => void edit(null)}
              disabled={busy}
            >
              <Plus size={15} /> New memory
            </button>
            <button
              type="button"
              className="st-btn st-btn-secondary"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              <Download size={15} /> Import .md
            </button>
          </div>

          {error && (
            <p role="alert" className="st-feedback error" style={{ marginBottom: 12 }}>
              {error}
            </p>
          )}

          {memories.length === 0 ? (
            <div className="st-empty-card">
              <p className="st-empty-title">No memory files yet</p>
              <p className="st-empty-desc">
                Add one above, or ask the assistant to remember something.
              </p>
            </div>
          ) : (
            <div className="st-mem-list">
              {memories.map((memory) => (
                <article key={memory.id} className="st-mem-card">
                  <div className="st-mem-main">
                    <button
                      type="button"
                      className="st-mem-open"
                      disabled={busy}
                      onClick={() => void edit(memory)}
                    >
                      <span className="st-mem-icon" aria-hidden="true">
                        <FileText size={16} />
                      </span>
                      <span className="st-mem-text">
                        <span className="st-mem-title-line">
                          <span className="st-mem-title">{memory.title}</span>
                          <span className="st-mem-file">{memory.filename}</span>
                        </span>
                        {memory.summary && (
                          <span className="st-mem-preview">{memory.summary}</span>
                        )}
                      </span>
                    </button>
                    <div className="st-mem-row-actions">
                      <button
                        type="button"
                        className="st-icon-action"
                        title="Export markdown"
                        aria-label={`Export ${memory.filename}`}
                        disabled={busy}
                        onClick={() => void download(memory)}
                      >
                        <Upload size={15} />
                      </button>
                      <button
                        type="button"
                        className="st-icon-action delete"
                        title="Delete memory"
                        aria-label={`Delete ${memory.filename}`}
                        disabled={busy}
                        onClick={() => setDeleting(memory.id)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                  {deleting === memory.id && (
                    <div className="st-confirm-bar">
                      <span>Delete this memory file?</span>
                      <div className="st-confirm-actions">
                        <button
                          type="button"
                          className="st-btn st-btn-sm st-btn-secondary"
                          onClick={() => setDeleting(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="st-btn st-btn-sm st-btn-danger"
                          disabled={busy}
                          onClick={() => void remove(memory.id)}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
