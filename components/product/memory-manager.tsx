"use client";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import {
  Activity,
  ChevronDown,
  Download,
  Eye,
  FileText,
  Lightbulb,
  Link2,
  MoreVertical,
  Pencil,
  Pin,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { api } from "@/lib/client";
import {
  findMemoryByWikiTarget,
  resolveWikiLinksForRender,
  type BrainHealthReport,
} from "@/lib/brain-links";
import type { Memory, MemoryArea } from "@/lib/types";
import { AssistantMarkdown } from "./assistant-markdown";

const VALID_FILENAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.md$/;

type BrainFilter = "all" | "note" | "solution" | "pinned";

export function deriveMemoryFilename(rawTitle: string, existingFilename?: string): string {
  if (existingFilename && VALID_FILENAME_RE.test(existingFilename)) {
    return existingFilename;
  }
  const stem = rawTitle
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[^a-zA-Z0-9]+/, "")
    .replace(/[-._]+$/, "")
    .toLowerCase()
    .slice(0, 80);
  return `${stem || "memory"}.md`;
}

export function MemoryManager({
  memories,
  onChange,
  closeEditorRef,
  onEditingChange,
  initialMemoryId,
  onConsumeInitialMemory,
}: {
  memories: Memory[];
  onChange: () => Promise<void>;
  closeEditorRef?: MutableRefObject<(() => boolean) | null>;
  onEditingChange?: (mode: "none" | "new" | "edit") => void;
  initialMemoryId?: string | null;
  onConsumeInitialMemory?: () => void;
}) {
  const [editing, setEditing] = useState<Memory | null | undefined>();
  const [viewMode, setViewMode] = useState<"read" | "edit">("read");
  const [filter, setFilter] = useState<BrainFilter>("all");
  const [search, setSearch] = useState("");
  const [importedFilename, setImportedFilename] = useState<string | undefined>(undefined);
  const [title, setTitle] = useState("");
  const [area, setArea] = useState<MemoryArea>("note");
  const [pinned, setPinned] = useState(false);
  const [summary, setSummary] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [health, setHealth] = useState<BrainHealthReport | null>(null);
  const [healthOpen, setHealthOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const consumedInitialRef = useRef<string | null>(null);

  useEffect(() => {
    if (!initialMemoryId || consumedInitialRef.current === initialMemoryId) return;
    const match = memories.find((m) => m.id === initialMemoryId);
    if (!match) return;
    consumedInitialRef.current = initialMemoryId;
    void openMemory(match, "read");
    onConsumeInitialMemory?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMemoryId, memories]);

  useEffect(() => {
    if (memories.length === 0) return;
    let active = true;
    api<BrainHealthReport>("brain/health")
      .then((report) => {
        if (active && report && typeof report.healthScore === "number") {
          setHealth(report);
        }
      })
      .catch(() => {
        // Non-fatal in web preview or older bridges
      });
    return () => {
      active = false;
    };
  }, [memories]);

  useEffect(() => {
    onEditingChange?.(editing === undefined ? "none" : editing === null ? "new" : "edit");
  }, [editing, onEditingChange]);

  useEffect(() => {
    if (!openMenuId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest(".st-mem-menu-wrap")) setOpenMenuId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!closeEditorRef) return;
    closeEditorRef.current = () => {
      if (editing !== undefined && !busy) {
        setEditing(undefined);
        setImportedFilename(undefined);
        setError("");
        return true;
      }
      return false;
    };
    return () => {
      closeEditorRef.current = null;
    };
  }, [closeEditorRef, editing, busy]);

  const counts = useMemo(() => {
    let notes = 0;
    let solutions = 0;
    let pinnedCount = 0;
    for (const m of memories) {
      if (m.area === "solution") solutions++;
      else notes++;
      if (m.pinned) pinnedCount++;
    }
    return { all: memories.length, note: notes, solution: solutions, pinned: pinnedCount };
  }, [memories]);

  const visibleMemories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return memories.filter((m) => {
      const mArea: MemoryArea = m.area === "solution" ? "solution" : "note";
      if (filter === "note" && mArea !== "note") return false;
      if (filter === "solution" && mArea !== "solution") return false;
      if (filter === "pinned" && !m.pinned) return false;
      if (q) {
        const hay = `${m.title} ${m.summary} ${m.filename}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [memories, filter, search]);

  function populateEditor(
    memory: Memory | null,
    initialMode: "read" | "edit",
    customFilename?: string,
  ) {
    setEditing(memory);
    setViewMode(initialMode);
    setImportedFilename(customFilename);
    setTitle(memory?.title || "");
    setArea(memory?.area === "solution" ? "solution" : "note");
    setPinned(Boolean(memory?.pinned));
    setSummary(memory?.summary || "");
    setContent(memory?.content || "");
    setError("");
    setDeleting(null);
  }

  async function openMemory(memory: Memory | null, mode: "read" | "edit" = memory ? "read" : "edit") {
    if (!memory || memory.content !== undefined) {
      populateEditor(memory, mode);
      return;
    }
    setBusy(true);
    setError("");
    setDeleting(null);
    try {
      const full = await api<Memory>(`memories/${memory.id}`);
      populateEditor(full, mode);
    } catch (e) {
      setError((e as Error).message || "Could not load Brain page.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!title.trim() || !content.trim()) {
      setError("Add a title and some content.");
      return;
    }
    if (content.length > 20000) {
      setError("Content must be at most 20,000 characters.");
      return;
    }
    const resolvedFilename = deriveMemoryFilename(
      title.trim(),
      editing?.filename || importedFilename,
    );
    setBusy(true);
    setError("");
    try {
      await api(
        editing ? `memories/${editing.id}` : "memories",
        editing ? "PATCH" : "POST",
        {
          filename: resolvedFilename,
          title: title.trim(),
          area,
          pinned,
          summary,
          content,
        },
      );
      await onChange();
      setEditing(undefined);
      setImportedFilename(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function togglePin(memory: Memory) {
    setBusy(true);
    setError("");
    try {
      await api(`memories/${memory.id}`, "PATCH", { pinned: !memory.pinned });
      await onChange();
    } catch (e) {
      setError((e as Error).message || "Could not update pin state.");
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
        setError((e as Error).message || "Could not export Brain page.");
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
    <section aria-label="Brain pages">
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
            setError("Choose a Markdown file under 24 KB.");
            return;
          }
          try {
            const text = await file.text();
            if (text.length > 20000) {
              setError("Content must be at most 20,000 characters.");
              return;
            }
            const stem =
              file.name
                .replace(/[^a-zA-Z0-9._-]/g, "_")
                .replace(/\.(txt|md)$/i, "")
                .replace(/^[^a-zA-Z0-9]+/, "")
                .slice(0, 117) || "memory";
            populateEditor(null, "edit", `${stem}.md`);
            setTitle(file.name.replace(/\.(txt|md)$/i, "").slice(0, 240));
            setContent(text);
          } catch {
            setError("Could not read that file.");
          }
        }}
      />

      {editing !== undefined ? (
        <div className="st-mem-editor">
          {error && (
            <p role="alert" className="st-feedback error" style={{ marginBottom: 6 }}>
              {error}
            </p>
          )}

          <div className="st-brain-editor-bar">
            <div className="st-brain-mode-toggle" role="tablist" aria-label="View mode">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "read"}
                className={`st-brain-mode-btn ${viewMode === "read" ? "is-active" : ""}`}
                onClick={() => setViewMode("read")}
              >
                <Eye size={13} aria-hidden="true" /> Read
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "edit"}
                className={`st-brain-mode-btn ${viewMode === "edit" ? "is-active" : ""}`}
                onClick={() => setViewMode("edit")}
              >
                <Pencil size={13} aria-hidden="true" /> Edit
              </button>
            </div>

            <div className="st-brain-meta-pills">
              <button
                type="button"
                className={`st-brain-pill ${area === "note" ? "is-active" : ""}`}
                onClick={() => setArea("note")}
              >
                <FileText size={12} aria-hidden="true" /> Note
              </button>
              <button
                type="button"
                className={`st-brain-pill ${area === "solution" ? "is-active is-solution" : ""}`}
                onClick={() => setArea("solution")}
              >
                <Lightbulb size={12} aria-hidden="true" /> Solution
              </button>
              <button
                type="button"
                className={`st-brain-pill ${pinned ? "is-active is-pinned" : ""}`}
                aria-pressed={pinned}
                onClick={() => setPinned((v) => !v)}
              >
                <Pin size={12} aria-hidden="true" /> {pinned ? "Pinned" : "Pin"}
              </button>
            </div>
          </div>

          {viewMode === "read" ? (
            <article className="st-mem-editor-card st-brain-reader-card">
              <header className="st-brain-reader-head">
                <h3 className="st-brain-reader-title">{title || "Untitled page"}</h3>
                {summary && <p className="st-brain-reader-summary">{summary}</p>}
              </header>
              <div className="st-brain-reader-body">
                {content.trim() ? (
                  <AssistantMarkdown
                    content={resolveWikiLinksForRender(content)}
                    onWikiLinkClick={(target) => {
                      const match = findMemoryByWikiTarget(memories, target);
                      if (match) {
                        void openMemory(match, "read");
                      } else {
                        setError(`No Brain page found for [[${target}]].`);
                      }
                    }}
                  />
                ) : (
                  <p className="st-mem-preview">No content yet. Switch to Edit to write Markdown.</p>
                )}
              </div>
              {editing?.id && (health?.backlinks?.[editing.id]?.length ?? 0) > 0 && (
                <div className="st-brain-backlinks">
                  <p className="st-brain-backlinks-label">Linked from</p>
                  <div className="st-brain-backlinks-list">
                    {health!.backlinks[editing.id].map((ref) => (
                      <button
                        key={ref.id}
                        type="button"
                        className="st-brain-pill"
                        onClick={() => {
                          const targetMem = memories.find((m) => m.id === ref.id);
                          if (targetMem) void openMemory(targetMem, "read");
                        }}
                      >
                        <Link2 size={11} aria-hidden="true" />
                        <span>{ref.title}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </article>
          ) : (
            <div className="st-mem-editor-card">
              <input
                id="stMemTitle"
                aria-label="Page title"
                className="st-mem-title-input"
                value={title}
                maxLength={240}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Page title"
              />
              <input
                id="stMemSummary"
                aria-label="Short recall note"
                className="st-mem-meta-input"
                value={summary}
                maxLength={500}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Short recall summary (optional)"
              />
              <textarea
                id="stMemBody"
                aria-label="Markdown content"
                className="st-mem-body-textarea"
                value={content}
                maxLength={20000}
                onChange={(e) => setContent(e.target.value)}
                placeholder="# Heading&#10;Write Markdown notes, lists, tables, or reusable solutions…"
              />
            </div>
          )}

          <div className="st-mem-editor-footer">
            <span className="st-mem-char-count tabular">
              {content.length.toLocaleString()} / 20,000
            </span>
            <button
              type="button"
              className="st-btn st-btn-primary"
              disabled={busy}
              onClick={() => void save()}
            >
              <Save size={14} /> {busy ? "Saving…" : "Save page"}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <p className="st-mem-helper">
            Notes and reusable <strong>Solutions</strong> the assistant remembers for you. Pin key
            pages to keep them always in context.
          </p>

          <div className="st-mem-actions">
            <button
              type="button"
              className="st-btn st-btn-primary"
              onClick={() => void openMemory(null, "edit")}
              disabled={busy}
            >
              <Plus size={15} /> New page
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

          {memories.length > 0 && health && health.totalPages > 0 && (
            <>
              <button
                type="button"
                className="st-brain-health-bar"
                aria-expanded={healthOpen}
                onClick={() => setHealthOpen((v) => !v)}
              >
                <span className="st-brain-health-left">
                  <Activity size={15} aria-hidden="true" />
                  <span>Brain Health</span>
                  <span
                    className={`st-brain-health-score ${health.healthScore < 85 ? "is-warn" : ""}`}
                  >
                    {health.healthScore}%
                  </span>
                </span>
                <span className="st-accordion-right">
                  <span className="st-mem-file">
                    {health.brokenLinks.length +
                      health.duplicates.length +
                      health.missingSummaries.length}{" "}
                    issues · {health.linkCount} links
                  </span>
                  <ChevronDown
                    size={15}
                    className={`st-accordion-chevron ${healthOpen ? "is-open" : ""}`}
                    aria-hidden="true"
                  />
                </span>
              </button>

              {healthOpen && (
                <div className="st-brain-health-panel">
                  {health.brokenLinks.length === 0 &&
                  health.duplicates.length === 0 &&
                  health.missingSummaries.length === 0 &&
                  health.orphanPages.length === 0 ? (
                    <p className="st-mem-preview" style={{ margin: 0 }}>
                      Your Brain looks clean — no broken [[wikilinks]], duplicates, or missing
                      summaries found.
                    </p>
                  ) : (
                    <>
                      {health.brokenLinks.length > 0 && (
                        <div>
                          <p className="st-brain-health-group-title">
                            Broken [[wikilinks]] ({health.brokenLinks.length})
                          </p>
                          <div className="st-brain-health-items">
                            {health.brokenLinks.map((item, idx) => (
                              <button
                                key={`${item.sourceId}-${item.target}-${idx}`}
                                type="button"
                                className="st-brain-health-item"
                                onClick={() => {
                                  const m = memories.find((x) => x.id === item.sourceId);
                                  if (m) void openMemory(m, "edit");
                                }}
                              >
                                <span>
                                  {item.sourceTitle} → <strong>[[{item.target}]]</strong>
                                </span>
                                <span className="st-mem-file">Fix</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {health.duplicates.length > 0 && (
                        <div>
                          <p className="st-brain-health-group-title">
                            Possible duplicates ({health.duplicates.length})
                          </p>
                          <div className="st-brain-health-items">
                            {health.duplicates.map((dup, idx) => (
                              <button
                                key={`${dup.firstId}-${dup.secondId}-${idx}`}
                                type="button"
                                className="st-brain-health-item"
                                onClick={() => {
                                  const m = memories.find((x) => x.id === dup.firstId);
                                  if (m) void openMemory(m, "read");
                                }}
                              >
                                <span>
                                  {dup.firstTitle} ↔ {dup.secondTitle}
                                </span>
                                <span className="st-mem-file">
                                  {Math.round(dup.similarity * 100)}%
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {health.missingSummaries.length > 0 && (
                        <div>
                          <p className="st-brain-health-group-title">
                            Missing recall summaries ({health.missingSummaries.length})
                          </p>
                          <div className="st-brain-health-items">
                            {health.missingSummaries.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className="st-brain-health-item"
                                onClick={() => {
                                  const m = memories.find((x) => x.id === item.id);
                                  if (m) void openMemory(m, "edit");
                                }}
                              >
                                <span>{item.title}</span>
                                <span className="st-mem-file">Add summary</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {health.orphanPages.length > 0 && (
                        <div>
                          <p className="st-brain-health-group-title">
                            Unlinked pages ({health.orphanPages.length})
                          </p>
                          <div className="st-brain-health-items">
                            {health.orphanPages.slice(0, 6).map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                className="st-brain-health-item"
                                onClick={() => {
                                  const m = memories.find((x) => x.id === item.id);
                                  if (m) void openMemory(m, "read");
                                }}
                              >
                                <span>{item.title}</span>
                                <span className="st-mem-file">Open</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}

          <div className="st-brain-controls">
            <div className="st-brain-filters" role="tablist" aria-label="Brain area filter">
              {(
                [
                  ["all", "All", counts.all],
                  ["note", "Notes", counts.note],
                  ["solution", "Solutions", counts.solution],
                  ["pinned", "Pinned", counts.pinned],
                ] as const
              ).map(([id, label, count]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={filter === id}
                  className={`rem-chip ${filter === id ? "is-active" : ""}`}
                  onClick={() => setFilter(id)}
                >
                  <span>{label}</span>
                  <span className="rem-chip-count">{count}</span>
                </button>
              ))}
            </div>

            {memories.length > 0 && (
              <div className="st-brain-search-wrap">
                <Search size={14} className="st-brain-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="st-input st-brain-search-input"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter Brain pages…"
                  aria-label="Filter Brain pages"
                />
              </div>
            )}
          </div>

          {error && (
            <p role="alert" className="st-feedback error" style={{ marginBottom: 12 }}>
              {error}
            </p>
          )}

          {visibleMemories.length === 0 ? (
            <div className="st-empty-card">
              <p className="st-empty-title">
                {memories.length === 0 ? "Your Brain is empty" : "No matching Brain pages"}
              </p>
              <p className="st-empty-desc">
                {memories.length === 0
                  ? "Add a Note or Solution above, or ask the assistant to save one."
                  : "Try another filter or clear your search."}
              </p>
            </div>
          ) : (
            <div className="st-mem-list">
              {visibleMemories.map((memory) => {
                const isSolution = memory.area === "solution";
                const menuOpen = openMenuId === memory.id;
                return (
                  <article
                    key={memory.id}
                    className={`st-mem-card ${menuOpen ? "is-menu-open" : ""}`}
                  >
                    <div className="st-mem-main">
                      <button
                        type="button"
                        className="st-mem-open"
                        disabled={busy}
                        onClick={() => {
                          setOpenMenuId(null);
                          void openMemory(memory, "read");
                        }}
                      >
                        <span className="st-mem-title-line">
                          <span
                            className={`st-mem-icon ${isSolution ? "is-solution" : ""}`}
                            aria-hidden="true"
                          >
                            {isSolution ? (
                              <Lightbulb size={15} strokeWidth={2.1} />
                            ) : (
                              <FileText size={15} strokeWidth={2.1} />
                            )}
                          </span>
                          <span className="st-mem-title">{memory.title}</span>
                          {memory.pinned && (
                            <Pin
                              size={12}
                              className="st-mem-pin-indicator"
                              aria-label="Pinned"
                            />
                          )}
                        </span>
                      </button>
                      <div className="st-mem-menu-wrap">
                        <button
                          type="button"
                          className="st-icon-action"
                          aria-label={`More actions for ${memory.title}`}
                          aria-haspopup="menu"
                          aria-expanded={menuOpen}
                          disabled={busy}
                          onClick={() => setOpenMenuId(menuOpen ? null : memory.id)}
                        >
                          <MoreVertical size={16} aria-hidden="true" />
                        </button>
                        {menuOpen && (
                          <div className="st-mem-menu" role="menu">
                            <button
                              type="button"
                              role="menuitem"
                              className="st-mem-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void togglePin(memory);
                              }}
                            >
                              <Pin size={14} aria-hidden="true" />
                              <span>{memory.pinned ? "Unpin" : "Pin to context"}</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="st-mem-menu-item"
                              onClick={() => {
                                setOpenMenuId(null);
                                void download(memory);
                              }}
                            >
                              <Upload size={14} aria-hidden="true" />
                              <span>Export .md</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="st-mem-menu-item is-danger"
                              onClick={() => {
                                setOpenMenuId(null);
                                setDeleting(memory.id);
                              }}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {deleting === memory.id && (
                      <div className="st-confirm-bar">
                        <span>Delete this Brain page?</span>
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
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
